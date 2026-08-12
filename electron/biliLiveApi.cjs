// electron/biliLiveApi.cjs
//
// Bilibili live danmaku integration for the Electron main process.
//
// WHY THIS LIVES IN THE MAIN PROCESS
//   1. CORS — Bilibili HTTP endpoints send no CORS headers; the renderer can't
//      fetch them. The main process (Node) can.
//   2. Brotli — Bilibili compresses danmaku frames with brotli, which the
//      browser's DecompressionStream cannot decode. Node's zlib can.
//   3. Risk control (-352) — getDanmuInfo requires a WBI-signed request and a
//      server-issued buvid3 (see resolve flow below), handled here.
//
// The renderer only handles the "music" side (command parsing, provider search,
// queue). This module owns the network: it resolves the connection, opens the
// WebSocket, authenticates, heartbeats, parses frames (brotli-aware), and pushes
// each chat message to the renderer via `bili-live:danmu`.

'use strict';

const WebSocket = require('ws');
const zlib = require('zlib');
const crypto = require('crypto');
const { decodeBiliDmV2 } = require('./biliDmV2.cjs');

const BILI_USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const BILI_ORIGIN = 'https://live.bilibili.com';
const BILI_HOME = 'https://www.bilibili.com/';

// Shared browser-like headers for api.live.bilibili.com requests.
const FULL_HEADERS = {
    'User-Agent': BILI_USER_AGENT,
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    'Origin': BILI_ORIGIN,
    'Referer': BILI_ORIGIN + '/',
    'sec-fetch-site': 'same-site',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
};

const HEADER_SIZE = 16;
const OP_HEARTBEAT = 2;
const OP_MESSAGE = 5;
const OP_AUTH = 7;
const OP_AUTH_REPLY = 8;
const PROTO_ZLIB = 2;
const PROTO_BROTLI = 3;
const HEARTBEAT_INTERVAL_MS = 30_000;
const RECONNECT_BASE_MS = 3_000;
const RECONNECT_MAX_MS = 30_000;

// WBI signature (https://github.com/SocialSisterYi/bilibili-API-collect)
const MIXIN_KEY_ENC_TAB = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
    27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
    37, 36, 25, 24, 11, 44, 26, 4, 20, 48, 40, 30, 6, 51, 16, 55,
    7, 52, 1, 22, 21, 34, 17, 57, 59, 0, 56, 54, 60, 61, 63, 62,
];

const md5 = (value) => crypto.createHash('md5').update(value, 'utf8').digest('hex');

const getMixinKey = (orig) => {
    let out = '';
    for (let i = 0; i < 32; i += 1) {
        out += orig.charAt(MIXIN_KEY_ENC_TAB[i]);
    }
    return out;
};

const encodeWbi = (params, imgKey, subKey) => {
    const mixinKey = getMixinKey(imgKey + subKey);
    const wts = Math.floor(Date.now() / 1000);
    const all = { ...params, wts };
    const filterValue = (v) => String(v).replace(/[!'()*]/g, '');
    const query = Object.keys(all)
        .sort()
        .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(filterValue(all[k]))}`)
        .join('&');
    return `${query}&w_rid=${md5(query + mixinKey)}`;
};

let cachedBuvid3 = '';
let wbiKeys = null; // { imgKey, subKey }
let controller = null;
const biliUserNameCache = new Map();
const biliUserNameRequests = new Map();
const biliAnonymousUserCache = new Map();
const biliAnonymousUserRequests = new Map();

const log = (...args) => {
    try {
        console.log('[BiliLive]', ...args);
    } catch (_err) {
        // ignore
    }
};

const fetchText = async (url, { headers = {} } = {}) => {
    const res = await fetch(url, { headers: { ...FULL_HEADERS, ...headers } });
    if (!res.ok) {
        throw new Error(`Bilibili request failed (${res.status})`);
    }
    return res;
};

const fetchJson = async (url, { headers = {} } = {}) => {
    const res = await fetchText(url, { headers });
    return res.json();
};

const CRC32_TABLE = Array.from({ length: 256 }, (_, value) => {
    let crc = value;
    for (let bit = 0; bit < 8; bit += 1) {
        crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
    }
    return crc >>> 0;
});
const CRC32_INDEX_BY_TOP_BYTE = new Uint16Array(256);
CRC32_TABLE.forEach((value, index) => {
    CRC32_INDEX_BY_TOP_BYTE[value >>> 24] = index;
});

const updateCrc32State = (state, charCode) => (
    ((state >>> 8) ^ CRC32_TABLE[(state ^ charCode) & 0xff]) >>> 0
);

const reverseCrc32Digit = (nextState, charCode) => {
    const tableIndex = CRC32_INDEX_BY_TOP_BYTE[nextState >>> 24];
    const shiftedState = (nextState ^ CRC32_TABLE[tableIndex]) >>> 0;
    if ((shiftedState >>> 24) !== 0) return null;
    const previousState = ((shiftedState << 8) | (tableIndex ^ charCode)) >>> 0;
    return updateCrc32State(previousState, charCode) === nextState ? previousState : null;
};

// Reverses Bilibili's CRC32 hash of a decimal UID with a meet-in-the-middle search.
// Multiple UIDs can share one CRC32, so callers must validate every candidate.
const crackBiliUidHashCandidates = (hash) => {
    if (!/^[0-9a-f]{8}$/i.test(hash)) return [];
    const targetState = (Number.parseInt(hash, 16) ^ 0xffffffff) >>> 0;
    const candidates = [];

    for (let length = 1; length <= 10; length += 1) {
        const prefixLength = Math.ceil(length / 2);
        const suffixLength = length - prefixLength;
        const prefixesByState = new Map();
        const prefixStart = prefixLength === 1 ? 1 : 10 ** (prefixLength - 1);
        const prefixEnd = 10 ** prefixLength;

        for (let value = prefixStart; value < prefixEnd; value += 1) {
            const prefix = String(value);
            let state = 0xffffffff;
            for (const char of prefix) {
                state = updateCrc32State(state, char.charCodeAt(0));
            }
            const prefixes = prefixesByState.get(state);
            if (prefixes) prefixes.push(prefix);
            else prefixesByState.set(state, [prefix]);
        }

        const suffixEnd = 10 ** suffixLength;
        for (let value = 0; value < suffixEnd; value += 1) {
            const suffix = suffixLength ? String(value).padStart(suffixLength, '0') : '';
            let state = targetState;
            for (let index = suffix.length - 1; index >= 0 && state !== null; index -= 1) {
                state = reverseCrc32Digit(state, suffix.charCodeAt(index));
            }
            if (state === null) continue;
            const prefixes = prefixesByState.get(state) || [];
            prefixes.forEach((prefix) => candidates.push(prefix + suffix));
        }
    }
    return candidates;
};

const matchesMaskedBiliName = (name, maskedName) => {
    if (!maskedName.includes('*')) return name === maskedName;
    const escapedParts = maskedName
        .split(/\*+/)
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return new RegExp(`^${escapedParts.join('.*')}$`, 'u').test(name);
};

const resolveBiliUserCardName = async (uid) => {
    const cached = biliUserNameCache.get(uid);
    if (cached) return cached;

    let request = biliUserNameRequests.get(uid);
    if (!request) {
        request = fetchJson(`https://api.bilibili.com/x/web-interface/card?mid=${uid}`, {
            headers: { Referer: `${BILI_ORIGIN}/` },
        }).then((data) => {
            const name = data?.code === 0 && typeof data.data?.card?.name === 'string'
                ? data.data.card.name.trim()
                : '';
            if (name) biliUserNameCache.set(uid, name);
            return name;
        }).catch((error) => {
            log('user card lookup failed for uid', uid, error.message);
            return '';
        }).finally(() => {
            biliUserNameRequests.delete(uid);
        });
        biliUserNameRequests.set(uid, request);
    }
    return request;
};

// Anonymous DANMU_MSG packets expose uid=0 but retain CRC32(real uid) in info[0][7].
// Resolve all collision candidates and select the card name matching the masked name.
const resolveBiliDanmuUser = async (uid, userHash, fallbackName) => {
    if (Number.isSafeInteger(uid) && uid > 0) {
        const resolvedName = /\*{2,}/.test(fallbackName)
            ? await resolveBiliUserCardName(uid)
            : fallbackName;
        return { uid, name: resolvedName || fallbackName };
    }
    if (!/^[0-9a-f]{8}$/i.test(userHash) || !/\*{2,}/.test(fallbackName)) {
        return { uid: 0, name: fallbackName };
    }

    const normalizedHash = userHash.toLowerCase();
    const cached = biliAnonymousUserCache.get(normalizedHash);
    if (cached) return cached;

    let request = biliAnonymousUserRequests.get(normalizedHash);
    if (!request) {
        request = (async () => {
            const candidates = crackBiliUidHashCandidates(normalizedHash);
            for (const candidate of candidates) {
                const candidateUid = Number(candidate);
                if (!Number.isSafeInteger(candidateUid) || candidateUid <= 0) continue;
                const name = await resolveBiliUserCardName(candidateUid);
                if (name && matchesMaskedBiliName(name, fallbackName)) {
                    const identity = { uid: candidateUid, name };
                    biliAnonymousUserCache.set(normalizedHash, identity);
                    return identity;
                }
            }
            return { uid: 0, name: fallbackName };
        })().finally(() => {
            biliAnonymousUserRequests.delete(normalizedHash);
        });
        biliAnonymousUserRequests.set(normalizedHash, request);
    }
    return request;
};

// A server-issued buvid3 (set when visiting the homepage) is accepted by the
// danmaku risk control far better than the value from finger/spi.
const ensureBuvid3 = async () => {
    if (cachedBuvid3) {
        return cachedBuvid3;
    }
    try {
        const res = await fetch(BILI_HOME, { headers: { 'User-Agent': BILI_USER_AGENT } });
        const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
        for (const cookie of setCookies) {
            const match = cookie.match(/buvid3=([^;]+)/);
            if (match) {
                cachedBuvid3 = match[1];
                log('obtained server buvid3:', cachedBuvid3.slice(0, 12) + '...');
                return cachedBuvid3;
            }
        }
    } catch (error) {
        log('failed to obtain server buvid3:', error.message);
    }
    // Fallback to finger/spi (less reliable but still worth trying).
    try {
        const data = await fetchJson('https://api.bilibili.com/x/frontend/finger/spi', { headers: {} });
        if (data && data.data && data.data.b_3) {
            cachedBuvid3 = data.data.b_3;
            return cachedBuvid3;
        }
    } catch (_err) {
        // ignore
    }
    return '';
};

const ensureWbiKeys = async (cookie) => {
    if (wbiKeys) {
        return wbiKeys;
    }
    const data = await fetchJson('https://api.bilibili.com/x/web-interface/nav', {
        headers: cookie ? { Cookie: cookie } : {},
    });
    const wbiImg = data && data.data && data.data.wbi_img;
    if (!wbiImg || !wbiImg.img_url || !wbiImg.sub_url) {
        throw new Error('Failed to fetch Bilibili WBI keys.');
    }
    const imgKey = wbiImg.img_url.slice(wbiImg.img_url.lastIndexOf('/') + 1).split('.')[0];
    const subKey = wbiImg.sub_url.slice(wbiImg.sub_url.lastIndexOf('/') + 1).split('.')[0];
    wbiKeys = { imgKey, subKey };
    return wbiKeys;
};

const buildCookie = (sessdata, buvid3) => {
    const parts = [];
    if (buvid3) parts.push(`buvid3=${buvid3}`);
    if (sessdata) parts.push(`SESSDATA=${sessdata}`);
    return parts.join('; ');
};

// Resolve short room ids before authenticating the danmaku connection. The
// danmaku API may accept a short id and still authenticate successfully, but
// that connection does not receive the real room's messages.
const resolveRoomInfo = async (roomId) => {
    const encodedRoomId = encodeURIComponent(roomId);
    try {
        const data = await fetchJson(`https://api.live.bilibili.com/room/v1/Room/room_init?id=${encodedRoomId}`);
        const resolvedRoomId = Number(data && data.data && data.data.room_id);
        if (data && data.code === 0 && Number.isSafeInteger(resolvedRoomId) && resolvedRoomId > 0) {
            const anchorUid = Number(data.data.uid) || 0;
            return { realRoomId: resolvedRoomId, anchorUid };
        }
    } catch (error) {
        log('room_init resolve failed, falling back to live page:', error.message);
    }

    // Keep the live page fallback for compatibility if room_init is temporarily
    // unavailable. Some live pages do not embed room_id, so the input is only the
    // final fallback rather than the primary resolution path.
    try {
        const res = await fetchText(`${BILI_ORIGIN}/${encodedRoomId}`, {
            headers: { Referer: `${BILI_ORIGIN}/${roomId}`, 'User-Agent': BILI_USER_AGENT },
        });
        const html = await res.text();
        const match = html.match(/"room_id"\s*:\s*(\d+)/);
        if (match) {
            return { realRoomId: Number(match[1]), anchorUid: 0 };
        }
    } catch (error) {
        log('live-page room resolve failed, falling back to input:', error.message);
    }
    const asNumber = Number(roomId);
    return { realRoomId: Number.isFinite(asNumber) ? asNumber : roomId, anchorUid: 0 };
};

const resolveRealRoomId = async (roomId) => (await resolveRoomInfo(roomId)).realRoomId;

const resolveUid = async (cookie) => {
    if (!cookie) return 0;
    try {
        const data = await fetchJson('https://api.bilibili.com/x/web-interface/nav', {
            headers: { Cookie: cookie },
        });
        if (data && data.code === 0 && data.data && data.data.isLogin) {
            return data.data.mid || 0;
        }
    } catch (_err) {
        // not logged in — anonymous (uid 0)
    }
    return 0;
};

const getDanmuInfo = async (realRoomId, cookie) => {
    await ensureWbiKeys(cookie);
    for (let attempt = 0; attempt < 2; attempt += 1) {
        const query = encodeWbi({ id: realRoomId, type: 0 }, wbiKeys.imgKey, wbiKeys.subKey);
        const url = `https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo?${query}`;
        const data = await fetchJson(url, { headers: { Cookie: cookie } });
        if (data && data.code === 0 && data.data) {
            const host = data.data.host_list && data.data.host_list[0];
            if (!host) {
                throw new Error('No Bilibili danmu host available.');
            }
            const port = host.wss_port || 443;
            const wssUrl = port === 443 ? `wss://${host.host}/sub` : `wss://${host.host}:${port}/sub`;
            return { token: data.data.token || '', wssUrl };
        }
        // -352 = risk control / WBI signature error: refresh keys and retry once.
        if (data && data.code === -352) {
            log('getDanmuInfo -352, refreshing WBI keys (attempt', attempt + 1, ')');
            wbiKeys = null;
            try {
                await ensureWbiKeys(cookie);
            } catch (_err) {
                // keep going; next loop will surface the error
            }
            continue;
        }
        throw new Error((data && data.message) || `getDanmuInfo failed (code ${data && data.code})`);
    }
    throw new Error('B站风控校验失败 (-352)。请在设置中填入 SESSDATA（登录 Cookie）后重试。');
};

const resolveDanmu = async (roomId, sessdata) => {
    const trimmedRoom = String(roomId || '').trim();
    const trimmedSessdata = (sessdata && String(sessdata).trim()) || '';
    if (!trimmedRoom) {
        throw new Error('Room id is required.');
    }

    const buvid3 = await ensureBuvid3();
    const cookie = buildCookie(trimmedSessdata, buvid3);
    const { realRoomId, anchorUid } = await resolveRoomInfo(trimmedRoom);
    const uid = await resolveUid(cookie);
    log(`resolved room ${trimmedRoom} -> real ${realRoomId}, uid ${uid}`);
    const { token, wssUrl } = await getDanmuInfo(realRoomId, cookie);
    log('getDanmuInfo ok, token length', token.length);
    return { wssUrl, token, uid, realRoomId, anchorUid, buvid: buvid3 };
};

const buildPacket = (op, bodyStr) => {
    const body = Buffer.from(bodyStr || '', 'utf8');
    const header = Buffer.alloc(HEADER_SIZE);
    header.writeUInt32BE(HEADER_SIZE + body.length, 0);
    header.writeUInt16BE(HEADER_SIZE, 4);
    header.writeUInt16BE(1, 6);
    header.writeUInt32BE(op, 8);
    header.writeUInt32BE(1, 12);
    return Buffer.concat([header, body]);
};

const parseDanmuObject = (value) => {
    let payload = value;
    if (typeof payload === 'string') {
        try {
            payload = JSON.parse(payload);
        } catch (_err) {
            return null;
        }
    }
    return payload && typeof payload === 'object' ? payload : null;
};

const readDanmuUserName = (value) => {
    const payload = parseDanmuObject(value);
    if (!payload) return '';

    const candidates = [
        payload.user?.base?.name,
        payload.user?.name,
        payload.base?.name,
        payload.uname,
        payload.user_name,
    ];
    const names = candidates
        .filter((candidate) => typeof candidate === 'string' && candidate.trim())
        .map((candidate) => candidate.trim());
    const nestedName = payload.extra !== undefined ? readDanmuUserName(payload.extra) : '';
    return names.find((name) => !/\*{2,}/.test(name)) || nestedName || names[0] || '';
};

const readDanmuUserId = (value) => {
    const payload = parseDanmuObject(value);
    if (!payload) return 0;
    const candidates = [
        payload.user?.base?.uid,
        payload.user?.uid,
        payload.base?.uid,
        payload.uid,
        payload.mid,
    ];
    const uid = candidates
        .map((candidate) => Number(candidate))
        .find((candidate) => Number.isSafeInteger(candidate) && candidate > 0);
    return uid || (payload.extra !== undefined ? readDanmuUserId(payload.extra) : 0);
};

const readDanmuUserHash = (value) => {
    const payload = parseDanmuObject(value);
    if (!payload) return '';
    const candidates = [
        payload.user_hash,
        payload.userHash,
        payload.mid_hash,
        payload.midHash,
        payload.user?.base?.user_hash,
        payload.user?.base?.userHash,
        payload.user?.user_hash,
        payload.user?.userHash,
    ];
    const hash = candidates.find((candidate) => typeof candidate === 'string' && /^[0-9a-f]{8}$/i.test(candidate.trim()));
    return hash?.trim() || (payload.extra !== undefined ? readDanmuUserHash(payload.extra) : '');
};

// Prefer the full nickname from the new DANMU_MSG extension payload. Bilibili's
// legacy info[2][1] field can contain a privacy-masked value such as "用***".
const extractDanmuUserName = (parsed, info) => {
    const infoExtension = Array.isArray(info[0]) ? info[0][15] : undefined;
    const extensionName = readDanmuUserName(infoExtension)
        || readDanmuUserName(parsed.data)
        || readDanmuUserName(parsed);
    if (extensionName) return extensionName;

    return Array.isArray(info[2]) && typeof info[2][1] === 'string'
        ? info[2][1]
        : '';
};

// Newer anonymous packets move the recoverable user hash (and sometimes UID)
// from the legacy array into info[0][15].extra.
const extractDanmuExtendedIdentity = (parsed, info) => {
    const infoExtension = Array.isArray(info[0]) ? info[0][15] : undefined;
    const sources = [infoExtension, parsed.data, parsed];
    return {
        uid: sources.map(readDanmuUserId).find((uid) => uid > 0) || 0,
        userHash: sources.map(readDanmuUserHash).find(Boolean) || '',
    };
};

// Reads role and fan-medal metadata from both legacy info arrays and newer payloads.
const extractDanmuPrivileges = (parsed, info, dmV2) => {
    const legacyMedal = Array.isArray(info[3]) ? info[3] : [];
    const data = parsed && typeof parsed.data === 'object' ? parsed.data : {};
    const user = data && typeof data.user === 'object' ? data.user : {};
    const medal = user.medal || user.fans_medal || data.fans_medal || data.medal || {};
    const guardLevel = Number(
        dmV2?.guardLevel
        ?? user.guard_level
        ?? user.guard?.level
        ?? data.guard_level
        ?? legacyMedal[10]
        ?? 0,
    ) || 0;
    const medalName = String(dmV2?.medalName ?? medal.name ?? medal.medal_name ?? legacyMedal[1] ?? '').trim();
    const medalLevel = Number(dmV2?.medalLevel ?? medal.level ?? medal.medal_level ?? legacyMedal[0] ?? 0) || 0;
    return { guardLevel, medalName, medalLevel };
};

class BiliLiveDanmuController {
    constructor(sender) {
        this.sender = sender;
        this.ws = null;
        this.heartbeatTimer = null;
        this.reconnectTimer = null;
        this.running = false;
        this.roomId = '';
        this.sessdata = '';
        this.realRoomId = '';
        this.anchorUid = 0;
        this.attempt = 0;
        this.frameCount = 0;
        this.msgCount = 0;
        this.seenCmds = new Set();
        this.seenOps = new Set();
    }

    send(channel, payload) {
        try {
            if (this.sender && !this.sender.isDestroyed()) {
                this.sender.send(channel, payload);
            }
        } catch (_err) {
            // ignore
        }
    }

    emitStatus(status, detail) {
        this.send('bili-live:status', { status, detail });
    }

    // Forward a log line to the renderer (DevTools console) AND the main terminal,
    // so danmaku reception can be debugged without a separate terminal.
    flog(...args) {
        const message = args
            .map((arg) => (arg && typeof arg === 'object' ? JSON.stringify(arg) : String(arg)))
            .join(' ');
        try {
            console.log('[BiliLive]', message);
        } catch (_err) {
            // ignore
        }
        this.send('bili-live:log', { message });
    }

    async start({ roomId, sessdata } = {}) {
        this.stopInternal();
        this.roomId = roomId;
        this.sessdata = sessdata;
        this.running = true;
        this.attempt = 0;
        await this.connect();
    }

    stop() {
        this.running = false;
        this.stopInternal();
        this.emitStatus('idle');
    }

    stopInternal() {
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        this.clearHeartbeat();
        if (this.ws) {
            try {
                this.ws.removeAllListeners();
                this.ws.close();
            } catch (_err) {
                // ignore
            }
            this.ws = null;
        }
    }

    scheduleReconnect() {
        if (!this.running) return;
        this.attempt += 1;
        const delay = Math.min(RECONNECT_BASE_MS * 2 ** (this.attempt - 1), RECONNECT_MAX_MS);
        this.emitStatus('reconnecting', `retry in ${Math.round(delay / 1000)}s`);
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            void this.connect();
        }, delay);
    }

    async connect() {
        if (!this.running) return;

        this.emitStatus(this.attempt === 0 ? 'connecting' : 'reconnecting');

        let connInfo;
        try {
            connInfo = await resolveDanmu(this.roomId, this.sessdata);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.flog('resolve failed:', message);
            this.emitStatus('error', message);
            this.scheduleReconnect();
            return;
        }

        if (!this.running) return;
        this.realRoomId = connInfo.realRoomId;
        this.anchorUid = connInfo.anchorUid;

        let ws;
        try {
            ws = new WebSocket(connInfo.wssUrl, {
                headers: { 'Origin': BILI_ORIGIN, 'User-Agent': BILI_USER_AGENT },
            });
        } catch (error) {
            this.emitStatus('error', error instanceof Error ? error.message : String(error));
            this.scheduleReconnect();
            return;
        }
        this.ws = ws;

        ws.on('open', () => {
            if (!this.running || this.ws !== ws) return;
            this.flog('ws open, sending auth (realRoomId', this.realRoomId + ')');
            this.sendAuth(connInfo.token, connInfo.uid, connInfo.buvid);
            // Send a heartbeat immediately — Bilibili expects one soon after auth,
            // otherwise it can stop pushing chat frames.
            this.ws.send(buildPacket(OP_HEARTBEAT, '[object Object]'));
            this.startHeartbeat();
        });

        ws.on('message', (data) => {
            if (this.ws !== ws) return;
            this.msgCount += 1;
            if (this.msgCount <= 15) {
                this.flog('msg #' + this.msgCount + ': ' + (data && data.length) + ' bytes');
            }
            try {
                this.parseFrames(Buffer.isBuffer(data) ? data : Buffer.from(data));
            } catch (error) {
                this.flog('frame parse error:', error.message);
            }
        });

        ws.on('error', (err) => {
            if (this.ws !== ws) return;
            this.flog('ws error:', err.message);
        });

        ws.on('close', (code, reason) => {
            if (this.ws !== ws) return;
            this.flog('ws close:', code, reason.toString());
            this.clearHeartbeat();
            this.ws = null;
            if (this.running) {
                this.scheduleReconnect();
            }
        });
    }

    sendAuth(token, uid, buvid) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        const body = JSON.stringify({
            uid,
            roomid: this.realRoomId,
            protover: PROTO_BROTLI,
            buvid: buvid || '',
            platform: 'web',
            type: 2,
            key: token,
        });
        this.ws.send(buildPacket(OP_AUTH, body));
    }

    startHeartbeat() {
        this.clearHeartbeat();
        this.heartbeatTimer = setInterval(() => {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                this.ws.send(buildPacket(OP_HEARTBEAT, '[object Object]'));
            }
        }, HEARTBEAT_INTERVAL_MS);
    }

    clearHeartbeat() {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
    }

    parseFrames(buf) {
        let offset = 0;
        while (offset + HEADER_SIZE <= buf.length) {
            const packetLength = buf.readUInt32BE(offset);
            const headerLength = buf.readUInt16BE(offset + 4) || HEADER_SIZE;
            const protoVersion = buf.readUInt16BE(offset + 6);
            const operation = buf.readUInt32BE(offset + 8);
            if (packetLength < HEADER_SIZE || offset + packetLength > buf.length) break;

            const opKey = operation + '/v' + protoVersion;
            if (!this.seenOps.has(opKey)) {
                this.seenOps.add(opKey);
                this.flog('frame op=' + operation + ' protover=' + protoVersion + ' len=' + packetLength);
            }

            const body = buf.subarray(offset + headerLength, offset + packetLength);

            if (operation === OP_AUTH_REPLY) {
                this.handleAuthReply(body);
            } else if (operation === OP_MESSAGE) {
                this.frameCount += 1;
                if (protoVersion === PROTO_BROTLI || protoVersion === PROTO_ZLIB) {
                    try {
                        const decompressed = protoVersion === PROTO_BROTLI
                            ? zlib.brotliDecompressSync(body)
                            : zlib.inflateSync(body);
                        this.parseFrames(decompressed);
                    } catch (error) {
                        const codec = protoVersion === PROTO_BROTLI ? 'brotli' : 'zlib';
                        this.flog(codec + ' decompress error:', error.message);
                    }
                } else {
                    void this.handleCommand(body.toString('utf8'));
                }
            }

            offset += packetLength;
        }
    }

    handleAuthReply(body) {
        let parsed;
        try {
            parsed = JSON.parse(body.toString('utf8'));
        } catch (_err) {
            this.flog('malformed auth reply');
            this.emitStatus('error', 'Malformed Bilibili auth reply.');
            return;
        }
        if (parsed.code === 0) {
            this.flog('auth ok');
            this.attempt = 0;
            this.emitStatus('connected');
        } else {
            this.flog('auth rejected, code', parsed.code);
            this.emitStatus('error', `Bilibili auth rejected (code ${parsed.code}).`);
            this.scheduleReconnect();
        }
    }

    async handleCommand(rawJson) {
        if (!rawJson) return;
        let parsed;
        try {
            parsed = JSON.parse(rawJson);
        } catch (_err) {
            return;
        }
        const cmd = parsed.cmd || '';
        // Log each message type once so we can confirm frames are flowing.
        if (!this.seenCmds.has(cmd)) {
            this.seenCmds.add(cmd);
            this.flog('cmd:', cmd);
        }
        if (!cmd.startsWith('DANMU_MSG')) return;
        const dmV2 = decodeBiliDmV2(parsed.dm_v2);
        const info = Array.isArray(parsed.info) ? parsed.info : [];
        if (info.length === 0 && !dmV2) return;
        const text = dmV2?.content || (typeof info[1] === 'string' ? info[1] : '');
        const parsedUname = dmV2?.uname || extractDanmuUserName(parsed, info);
        const userInfo = Array.isArray(info[2]) ? info[2] : [];
        const extendedIdentity = extractDanmuExtendedIdentity(parsed, info);
        const rawUid = dmV2?.uid || Number(userInfo[0]) || extendedIdentity.uid || 0;
        const userHash = dmV2?.userHash
            || extendedIdentity.userHash
            || (Array.isArray(info[0]) && typeof info[0][7] === 'string' ? info[0][7] : '');
        const isAdmin = Boolean(userInfo[2]);
        const { guardLevel, medalName, medalLevel } = extractDanmuPrivileges(parsed, info, dmV2);
        if (!text) return;
        const resolvedUser = /\*{2,}/.test(parsedUname)
            ? await resolveBiliDanmuUser(rawUid, userHash, parsedUname)
            : { uid: rawUid, name: parsedUname };
        const uid = resolvedUser.uid;
        const uname = resolvedUser.name;
        const isAnchor = uid > 0 && uid === Number(this.anchorUid);
        this.flog('DANMU_MSG:', uname + ':', text, `(uid=${uid}, admin=${isAdmin}, anchor=${isAnchor}, guard=${guardLevel}, medal=${medalName}:${medalLevel}, identity=${dmV2?.uname ? 'dm_v2' : 'legacy'})`);
        this.send('bili-live:danmu', {
            text,
            uname,
            uid,
            isAdmin,
            isAnchor,
            guardLevel,
            medalName,
            medalLevel,
            ts: Date.now(),
        });
    }
}

const registerBiliLiveIpc = (ipcMain) => {
    ipcMain.handle('bili-live:start', async (event, payload) => {
        if (!controller) {
            controller = new BiliLiveDanmuController(event.sender);
        } else {
            controller.sender = event.sender;
        }
        await controller.start({
            roomId: String((payload && payload.roomId) || '').trim(),
            sessdata: (payload && payload.sessdata) || '',
        });
        return true;
    });

    ipcMain.handle('bili-live:stop', () => {
        if (controller) {
            controller.stop();
        }
        return true;
    });
};

module.exports = { BiliLiveDanmuController, crackBiliUidHashCandidates, registerBiliLiveIpc, resolveDanmu, resolveRealRoomId };
