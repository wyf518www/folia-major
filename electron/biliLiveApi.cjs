// electron/biliLiveApi.cjs
//
// Bilibili live danmaku integration for the Electron main process.
//
// WHY THIS LIVES IN THE MAIN PROCESS
//   1. CORS — the Bilibili HTTP endpoints (room/getInfo, getDanmuInfo,
//      finger/spi, nav) send no CORS headers, so the renderer cannot fetch
//      them. The main process (Node) can.
//   2. Brotli — Bilibili compresses danmaku frames with brotli, which the
//      browser's DecompressionStream does NOT support. Node's zlib does.
//   3. The renderer therefore only handles the "music" side (command parsing,
//      provider search, queue). The main process owns the network: it resolves
//      the connection, opens the WebSocket, authenticates, heartbeats, parses
//      frames (brotli-aware), and pushes each chat message to the renderer via
//      `bili-live:danmu`. Connection state is pushed via `bili-live:status`.

'use strict';

const WebSocket = require('ws');
const zlib = require('zlib');

const BILI_USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const BILI_ORIGIN = 'https://live.bilibili.com';

const HEADER_SIZE = 16;
const OP_HEARTBEAT = 2;
const OP_MESSAGE = 5;
const OP_AUTH = 7;
const OP_AUTH_REPLY = 8;
const PROTO_BROTLI = 3;
const HEARTBEAT_INTERVAL_MS = 30_000;
const RECONNECT_BASE_MS = 3_000;
const RECONNECT_MAX_MS = 30_000;

let cachedBuvid = null;
let controller = null;

const fetchJson = async (url, { headers = {} } = {}) => {
    const res = await fetch(url, { headers: { 'User-Agent': BILI_USER_AGENT, ...headers } });
    if (!res.ok) {
        throw new Error(`Bilibili request failed (${res.status}) for ${url}`);
    }
    return res.json();
};

const ensureBuvid = async () => {
    if (cachedBuvid) return cachedBuvid;
    try {
        const data = await fetchJson('https://api.bilibili.com/x/frontend/finger/spi');
        if (data && data.data && data.data.b_3) {
            cachedBuvid = { b3: data.data.b_3, b4: data.data.b_4 || '' };
            return cachedBuvid;
        }
    } catch (_err) {
        // finger/spi is optional; a visitor connection can still work for many rooms.
    }
    cachedBuvid = { b3: '', b4: '' };
    return cachedBuvid;
};

const buildCookie = (sessdata, buvid) => {
    const parts = [];
    if (sessdata) parts.push(`SESSDATA=${sessdata}`);
    if (buvid && buvid.b3) parts.push(`buvid3=${buvid.b3}`);
    if (buvid && buvid.b4) parts.push(`buvid4=${buvid.b4}`);
    return parts.join('; ');
};

const resolveRealRoomId = async (roomId, cookie) => {
    const data = await fetchJson(
        `https://api.live.bilibili.com/room/v1/Room/getInfo?room_id=${encodeURIComponent(roomId)}`,
        { headers: cookie ? { Cookie: cookie } : {} },
    );
    if (!data || data.code !== 0 || !data.data) {
        throw new Error((data && data.message) || 'Failed to resolve Bilibili room id.');
    }
    return { realRoomId: data.data.room_id, title: data.data.title, liveStatus: data.data.live_status };
};

const resolveUid = async (cookie) => {
    if (!cookie) return 0;
    try {
        const data = await fetchJson('https://api.bilibili.com/x/web-interface/nav', { headers: { Cookie: cookie } });
        if (data && data.code === 0 && data.data && data.data.isLogin) {
            return data.data.mid || 0;
        }
    } catch (_err) {
        // not logged in — fall back to anonymous (uid 0)
    }
    return 0;
};

const getDanmuInfo = async (realRoomId, cookie) => {
    const data = await fetchJson(
        `https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo?id=${realRoomId}&type=0`,
        { headers: { Cookie: cookie } },
    );
    if (!data || data.code !== 0 || !data.data) {
        throw new Error((data && data.message) || 'Failed to fetch Bilibili danmu info.');
    }
    const host = data.data.host_list && data.data.host_list[0];
    if (!host) {
        throw new Error('No Bilibili danmu host available.');
    }
    const port = host.wss_port || 443;
    const wssUrl = port === 443 ? `wss://${host.host}/sub` : `wss://${host.host}:${port}/sub`;
    return { token: data.data.token || '', wssUrl };
};

const resolveDanmu = async (roomId, sessdata) => {
    const trimmedRoom = String(roomId || '').trim();
    const trimmedSessdata = (sessdata && String(sessdata).trim()) || '';
    if (!trimmedRoom) {
        throw new Error('Room id is required.');
    }
    const buvid = await ensureBuvid();
    const cookie = buildCookie(trimmedSessdata, buvid);
    const { realRoomId } = await resolveRealRoomId(trimmedRoom, cookie);
    const uid = await resolveUid(cookie);
    const { token, wssUrl } = await getDanmuInfo(realRoomId, cookie);
    return { wssUrl, token, uid, realRoomId };
};

const buildPacket = (op, bodyStr) => {
    const body = Buffer.from(bodyStr || '', 'utf8');
    const header = Buffer.alloc(HEADER_SIZE);
    header.writeUInt32BE(HEADER_SIZE + body.length, 0);
    header.writeUInt16BE(HEADER_SIZE, 4);
    header.writeUInt16BE(1, 6); // client -> server protocol version
    header.writeUInt32BE(op, 8);
    header.writeUInt32BE(1, 12); // sequence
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
        this.attempt = 0;
    }

    send(channel, payload) {
        try {
            if (this.sender && !this.sender.isDestroyed()) {
                this.sender.send(channel, payload);
            }
        } catch (_err) {
            // ignore send failures (renderer may have navigated away)
        }
    }

    emitStatus(status, detail) {
        this.send('bili-live:status', { status, detail });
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
            this.emitStatus('error', message);
            this.scheduleReconnect();
            return;
        }

        if (!this.running) return;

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
            this.sendAuth(connInfo.token, connInfo.uid);
            this.startHeartbeat();
        });

        ws.on('message', (data) => {
            if (this.ws !== ws) return;
            try {
                this.parseFrames(Buffer.isBuffer(data) ? data : Buffer.from(data));
            } catch (error) {
                this.emitStatus('error', error instanceof Error ? error.message : 'frame parse error');
            }
        });

        ws.on('error', () => {
            if (this.ws !== ws) return;
            // close will follow and trigger reconnect
        });

        ws.on('close', () => {
            if (this.ws !== ws) return;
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
            roomid: Number(this.roomId),
            protover: PROTO_BROTLI, // request brotli; we decompress with Node zlib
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
                if (protoVersion === PROTO_BROTLI) {
                    const decompressed = zlib.brotliDecompressSync(body);
                    this.parseFrames(decompressed);
                } else {
                    this.handleCommand(body.toString('utf8'));
                }
            }
            // operation === 3 (viewer count) is ignored

            offset += packetLength;
        }
    }

    handleAuthReply(body) {
        let parsed;
        try {
            parsed = JSON.parse(body.toString('utf8'));
        } catch (_err) {
            this.emitStatus('error', 'Malformed Bilibili auth reply.');
            return;
        }
        if (parsed.code === 0) {
            this.attempt = 0;
            this.emitStatus('connected');
        } else {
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
        if (!cmd.startsWith('DANMU_MSG')) return;
        const info = parsed.info;
        if (!Array.isArray(info)) return;
        const text = typeof info[1] === 'string' ? info[1] : '';
        const uname = Array.isArray(info[2]) && typeof info[2][1] === 'string' ? info[2][1] : '';
        if (!text) return;
        this.send('bili-live:danmu', { text, uname, ts: Date.now() });
    }
}

const registerBiliLiveIpc = (ipcMain) => {
    ipcMain.handle('bili-live:start', async (event, payload) => {
        if (!controller) {
            controller = new BiliLiveDanmuController(event.sender);
        } else {
            // adopt the latest sender (e.g. after a window reload)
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
