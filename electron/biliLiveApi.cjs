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

// The old /room/v1/Room/getInfo endpoint now returns "方法getInfo未找到". Resolve
// the real room id from the live page HTML instead (robust, no risk control).
const resolveRealRoomId = async (roomId) => {
    try {
        const res = await fetchText(`${BILI_ORIGIN}/${encodeURIComponent(roomId)}`, {
            headers: { Referer: `${BILI_ORIGIN}/${roomId}`, 'User-Agent': BILI_USER_AGENT },
        });
        const html = await res.text();
        const match = html.match(/"room_id"\s*:\s*(\d+)/);
        if (match) {
            return Number(match[1]);
        }
    } catch (error) {
        log('live-page room resolve failed, falling back to input:', error.message);
    }
    const asNumber = Number(roomId);
    return Number.isFinite(asNumber) ? asNumber : roomId;
};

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
    const realRoomId = await resolveRealRoomId(trimmedRoom);
    const uid = await resolveUid(cookie);
    log(`resolved room ${trimmedRoom} -> real ${realRoomId}, uid ${uid}`);
    const { token, wssUrl } = await getDanmuInfo(realRoomId, cookie);
    log('getDanmuInfo ok, token length', token.length);
    return { wssUrl, token, uid, realRoomId };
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
        this.attempt = 0;
        this.frameCount = 0;
        this.seenCmds = new Set();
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
            this.sendAuth(connInfo.token, connInfo.uid);
            this.startHeartbeat();
        });

        ws.on('message', (data) => {
            if (this.ws !== ws) return;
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

    sendAuth(token, uid) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        const body = JSON.stringify({
            uid,
            roomid: this.realRoomId,
            protover: PROTO_BROTLI,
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

            const body = buf.subarray(offset + headerLength, offset + packetLength);

            if (operation === OP_AUTH_REPLY) {
                this.handleAuthReply(body);
            } else if (operation === OP_MESSAGE) {
                this.frameCount += 1;
                if (protoVersion === PROTO_BROTLI) {
                    try {
                        const decompressed = zlib.brotliDecompressSync(body);
                        this.parseFrames(decompressed);
                    } catch (error) {
                        this.flog('brotli decompress error:', error.message);
                    }
                } else {
                    this.handleCommand(body.toString('utf8'));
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

    handleCommand(rawJson) {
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
        const info = parsed.info;
        if (!Array.isArray(info)) return;
        const text = typeof info[1] === 'string' ? info[1] : '';
        const uname = Array.isArray(info[2]) && typeof info[2][1] === 'string' ? info[2][1] : '';
        if (!text) return;
        this.flog('DANMU_MSG:', uname + ':', text);
        this.send('bili-live:danmu', { text, uname, ts: Date.now() });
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

module.exports = { registerBiliLiveIpc, resolveDanmu };
