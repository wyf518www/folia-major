import { createRequire } from 'node:module';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';

// test/unit/electron/biliLiveApi.test.ts

const require = createRequire(import.meta.url);
const { BiliLiveDanmuController, crackBiliUidHashCandidates, resolveRealRoomId } = require('../../../electron/biliLiveApi.cjs') as {
    BiliLiveDanmuController: new (sender: {
        isDestroyed: () => boolean;
        send: (channel: string, payload: unknown) => void;
    }) => {
        parseFrames: (buffer: Buffer) => void;
        realRoomId: number;
        anchorUid: number;
        sendAuth: (token: string, uid: number, buvid: string) => void;
        ws: { readyState: number; send: (packet: Buffer) => void } | null;
    };
    crackBiliUidHashCandidates: (hash: string) => string[];
    resolveRealRoomId: (roomId: string) => Promise<number | string>;
};
const { decodeBiliDmV2 } = require('../../../electron/biliDmV2.cjs') as {
    decodeBiliDmV2: (payload: string) => {
        content: string;
        uid: number;
        uname: string;
        guardLevel: number;
        medalName: string;
        medalLevel: number;
    } | null;
};

const HEADER_SIZE = 16;

const buildPacket = (operation: number, protoVersion: number, body: Buffer | string): Buffer => {
    const bodyBuffer = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
    const header = Buffer.alloc(HEADER_SIZE);
    header.writeUInt32BE(HEADER_SIZE + bodyBuffer.length, 0);
    header.writeUInt16BE(HEADER_SIZE, 4);
    header.writeUInt16BE(protoVersion, 6);
    header.writeUInt32BE(operation, 8);
    header.writeUInt32BE(1, 12);
    return Buffer.concat([header, bodyBuffer]);
};

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('Bilibili live room resolution', () => {
    it('resolves a short room id through room_init before opening danmaku', async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: vi.fn().mockResolvedValue({
                code: 0,
                data: { room_id: 21144080, short_id: 55 },
            }),
        });
        vi.stubGlobal('fetch', fetchMock);

        await expect(resolveRealRoomId('55')).resolves.toBe(21144080);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][0]).toContain('/room/v1/Room/room_init?id=55');
    });
});

describe('Bilibili danmaku frame parsing', () => {
    it('decodes the AynaLivePlayer dm_v2 identity and medal schema', () => {
        const decoded = decodeBiliDmV2('KgZhYmMxMjMyEOeCueatjCDmlrDlnLDnkIOiAScI/cyUtgESEum4veWtkOWujOaVtOWQjeensFoLCAwSBUZvbGlhSAM=');

        expect(decoded).toMatchObject({
            content: '点歌 新地球',
            uid: 382019197,
            uname: '鸽子完整名称',
            guardLevel: 3,
            medalName: 'Folia',
            medalLevel: 12,
        });
    });

    it('prefers the full dm_v2 identity over uid=0 and a masked legacy nickname', () => {
        const send = vi.fn();
        const controller = new BiliLiveDanmuController({ isDestroyed: () => false, send });
        const command = buildPacket(5, 0, JSON.stringify({
            cmd: 'DANMU_MSG',
            info: [[], '点歌 新地球', [0, '鸽***', 0]],
            dm_v2: 'KgZhYmMxMjMyEOeCueatjCDmlrDlnLDnkIOiAScI/cyUtgESEum4veWtkOWujOaVtOWQjeensFoLCAwSBUZvbGlhSAM=',
        }));

        controller.parseFrames(command);

        expect(send).toHaveBeenCalledWith('bili-live:danmu', expect.objectContaining({
            text: '点歌 新地球',
            uid: 382019197,
            uname: '鸽子完整名称',
            guardLevel: 3,
            medalName: 'Folia',
            medalLevel: 12,
        }));
    });

    it('reverses the anonymous user hash into every decimal UID collision candidate', () => {
        expect(crackBiliUidHashCandidates('1ee992a8')).toEqual(expect.arrayContaining([
            '28189734',
            '382019197',
        ]));
    });

    it('includes buvid in the WebSocket authentication payload', () => {
        const controller = new BiliLiveDanmuController({ isDestroyed: () => false, send: vi.fn() });
        const send = vi.fn();
        controller.realRoomId = 1026846;
        controller.ws = { readyState: 1, send };

        controller.sendAuth('token', 0, 'TEST-BUVID');

        const packet = send.mock.calls[0][0] as Buffer;
        expect(JSON.parse(packet.subarray(HEADER_SIZE).toString('utf8'))).toMatchObject({
            roomid: 1026846,
            uid: 0,
            buvid: 'TEST-BUVID',
            key: 'token',
        });
    });

    it('decodes zlib message frames and forwards DANMU_MSG', () => {
        const send = vi.fn();
        const controller = new BiliLiveDanmuController({ isDestroyed: () => false, send });
        const command = buildPacket(5, 0, JSON.stringify({
            cmd: 'DANMU_MSG',
            info: [[], '点歌 晴天', [123, '观众']],
        }));
        const compressed = buildPacket(5, 2, zlib.deflateSync(command));

        controller.parseFrames(compressed);

        expect(send).toHaveBeenCalledWith('bili-live:danmu', expect.objectContaining({
            text: '点歌 晴天',
            uname: '观众',
        }));
    });

    it('prefers the full nickname from the new DANMU_MSG extension', () => {
        const send = vi.fn();
        const controller = new BiliLiveDanmuController({ isDestroyed: () => false, send });
        const command = buildPacket(5, 0, JSON.stringify({
            cmd: 'DANMU_MSG',
            info: [
                [0, 1, 25, 0, 0, 0, 0, '', 0, 0, 0, '', 0, '{}', '{}', {
                    user: { base: { name: '完整用户名' } },
                }],
                '点歌 晴天',
                [123, '完***'],
            ],
        }));

        controller.parseFrames(command);

        expect(send).toHaveBeenCalledWith('bili-live:danmu', expect.objectContaining({
            text: '点歌 晴天',
            uname: '完整用户名',
        }));
    });

    it('reads a full nickname from the extension extra JSON', () => {
        const send = vi.fn();
        const controller = new BiliLiveDanmuController({ isDestroyed: () => false, send });
        const command = buildPacket(5, 0, JSON.stringify({
            cmd: 'DANMU_MSG',
            info: [
                [0, 1, 25, 0, 0, 0, 0, '', 0, 0, 0, '', 0, '{}', '{}', {
                    extra: JSON.stringify({ user: { base: { name: '另一位完整用户' } } }),
                }],
                '/song 稻香',
                [456, '另****'],
            ],
        }));

        controller.parseFrames(command);

        expect(send).toHaveBeenCalledWith('bili-live:danmu', expect.objectContaining({
            text: '/song 稻香',
            uname: '另一位完整用户',
        }));
    });

    it('resolves a masked nickname through the public user card API', async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: vi.fn().mockResolvedValue({
                code: 0,
                data: { card: { name: 'Open完整用户名' } },
            }),
        });
        vi.stubGlobal('fetch', fetchMock);
        const send = vi.fn();
        const controller = new BiliLiveDanmuController({ isDestroyed: () => false, send });
        const command = buildPacket(5, 0, JSON.stringify({
            cmd: 'DANMU_MSG',
            info: [[], '切歌', [987654321, 'O***', 0]],
        }));

        controller.parseFrames(command);

        await vi.waitFor(() => {
            expect(send).toHaveBeenCalledWith('bili-live:danmu', expect.objectContaining({
                text: '切歌',
                uname: 'Open完整用户名',
                uid: 987654321,
            }));
        });
        expect(fetchMock.mock.calls[0][0]).toContain('/x/web-interface/card?mid=987654321');
    });

    it('reverses uid=0 user hashes and selects the card matching the masked nickname', async () => {
        const fetchMock = vi.fn().mockImplementation((url: string) => {
            const name = url.includes('mid=28189734')
                ? '月危月危的地瓜'
                : (url.includes('mid=382019197') ? '小城al' : '不匹配用户');
            return Promise.resolve({
                ok: true,
                json: vi.fn().mockResolvedValue({ code: 0, data: { card: { name } } }),
            });
        });
        vi.stubGlobal('fetch', fetchMock);
        const send = vi.fn();
        const controller = new BiliLiveDanmuController({ isDestroyed: () => false, send });
        const command = buildPacket(5, 0, JSON.stringify({
            cmd: 'DANMU_MSG',
            info: [[0, 1, 25, 0, 0, 0, 0, '1ee992a8'], '切歌', [0, '小***', 0]],
        }));

        controller.parseFrames(command);

        await vi.waitFor(() => {
            expect(send).toHaveBeenCalledWith('bili-live:danmu', expect.objectContaining({
                uname: '小城al',
                uid: 382019197,
            }));
        });
    });

    it('resolves a masked uid=0 nickname from the new extension extra user_hash', async () => {
        const fetchMock = vi.fn().mockImplementation((url: string) => {
            const name = url.includes('mid=100025874') ? '雷鸣完整用户名' : '不匹配用户';
            return Promise.resolve({
                ok: true,
                json: vi.fn().mockResolvedValue({ code: 0, data: { card: { name } } }),
            });
        });
        vi.stubGlobal('fetch', fetchMock);
        const send = vi.fn();
        const controller = new BiliLiveDanmuController({ isDestroyed: () => false, send });
        const command = buildPacket(5, 0, JSON.stringify({
            cmd: 'DANMU_MSG',
            info: [
                [0, 1, 25, 0, 0, 0, 0, '', 0, 0, 0, '', 0, '{}', '{}', {
                    extra: JSON.stringify({ user_hash: '71483261' }),
                }],
                '点歌 Never Gonna Give You Up',
                [0, '雷***', 0],
            ],
        }));

        controller.parseFrames(command);

        await vi.waitFor(() => {
            expect(send).toHaveBeenCalledWith('bili-live:danmu', expect.objectContaining({
                text: '点歌 Never Gonna Give You Up',
                uname: '雷鸣完整用户名',
                uid: 100025874,
            }));
        });
    });

    it('forwards uid, moderator, and anchor identities for control commands', () => {
        const send = vi.fn();
        const controller = new BiliLiveDanmuController({ isDestroyed: () => false, send });
        controller.anchorUid = 789;
        const moderatorCommand = buildPacket(5, 0, JSON.stringify({
            cmd: 'DANMU_MSG',
            info: [[], '切歌', [456, '房管', 1]],
        }));
        const anchorCommand = buildPacket(5, 0, JSON.stringify({
            cmd: 'DANMU_MSG',
            info: [[], '切歌', [789, '主播', 0]],
        }));

        controller.parseFrames(moderatorCommand);
        controller.parseFrames(anchorCommand);

        expect(send).toHaveBeenCalledWith('bili-live:danmu', expect.objectContaining({
            uid: 456,
            isAdmin: true,
            isAnchor: false,
        }));
        expect(send).toHaveBeenCalledWith('bili-live:danmu', expect.objectContaining({
            uid: 789,
            isAdmin: false,
            isAnchor: true,
        }));
    });

    it('forwards guard and fan-medal metadata for request permissions', () => {
        const send = vi.fn();
        const controller = new BiliLiveDanmuController({ isDestroyed: () => false, send });
        const command = buildPacket(5, 0, JSON.stringify({
            cmd: 'DANMU_MSG',
            info: [[], '点歌 晴天', [456, '舰长', 0], [12, 'Folia', '主播', 1026846, 0, 0, 0, 0, 0, 0, 3]],
        }));

        controller.parseFrames(command);

        expect(send).toHaveBeenCalledWith('bili-live:danmu', expect.objectContaining({
            guardLevel: 3,
            medalName: 'Folia',
            medalLevel: 12,
        }));
    });
});
