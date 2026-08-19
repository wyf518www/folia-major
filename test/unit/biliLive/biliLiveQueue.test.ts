import { describe, expect, it } from 'vitest';
import type { SongResult } from '../../../src/types';
import {
    DEFAULT_BILI_LIVE_CONFIG,
    extractSongKeyword,
    getEnabledBiliLiveProviders,
    normalizeQueueViewerDimension,
    normalizeQueueViewerPosition,
    normalizeQueueViewerScrollMode,
    normalizeQueueViewerScrollSpeed,
    parseBiliLiveDanmuCommand,
    type BiliLiveRequestQueueItem,
} from '../../../src/services/biliLive/biliLiveConfig';
import {
    BILI_LIVE_MAX_REQUESTS,
    buildBiliLivePlaybackQueue,
    canBiliLiveRequesterRequest,
    canDeleteBiliLiveSong,
    canSkipBiliLiveSong,
    createBiliLiveRequestQueueItem,
    findBiliLiveRequestByViewerPosition,
    findLatestCancellableBiliLiveRequest,
    getBiliLiveRequestRejection,
    getBiliLiveCooldownRemaining,
    isBiliLiveSongAlreadyActive,
    reconcileBiliLiveRequestQueue,
    shouldPlayBiliLiveRequestNow,
} from '../../../src/services/biliLive/biliLiveQueue';

// test/unit/biliLive/biliLiveQueue.test.ts

const createSong = (id: number, name = `Song ${id}`): SongResult => ({
    id,
    name,
    artists: [{ id, name: `Artist ${id}` }],
    album: { id, name: `Album ${id}` },
    durationMs: 180_000,
});

const createRequest = (id: number, uname: string): BiliLiveRequestQueueItem => (
    createBiliLiveRequestQueueItem({
        song: createSong(id),
        uname,
        keyword: `song ${id}`,
        status: 'queued',
    })
);

describe('Bilibili song request queue', () => {
    it('accepts slash-prefixed song commands from the documented flow', () => {
        expect(extractSongKeyword('/song 晴天', '点歌,song')).toBe('晴天');
        expect(extractSongKeyword('／点歌 白鸽', '点歌,song')).toBe('白鸽');
        expect(parseBiliLiveDanmuCommand('/取消点歌', '点歌,song')).toEqual({ type: 'cancel' });
        expect(parseBiliLiveDanmuCommand('切歌', '点歌,song')).toEqual({ type: 'skip' });
    });

    it('puts requests before the remaining idle playlist and keeps FIFO order', () => {
        const idleCurrent = createSong(1, 'Idle current');
        const idleNext = createSong(2, 'Idle next');
        const firstRequest = createSong(3, 'First request');
        const secondRequest = createSong(4, 'Second request');

        expect(buildBiliLivePlaybackQueue(
            [idleCurrent, idleNext],
            idleCurrent,
            [firstRequest, secondRequest],
        ).map(song => song.name)).toEqual([
            'Idle current',
            'First request',
            'Second request',
            'Idle next',
        ]);
    });

    it('moves a play-now request ahead of queued requests, then resumes idle songs', () => {
        const idleCurrent = createSong(1, 'Idle current');
        const idleNext = createSong(2, 'Idle next');
        const queuedRequest = createSong(3, 'Queued request');
        const playNowRequest = createSong(4, 'Play now');

        expect(buildBiliLivePlaybackQueue(
            [idleCurrent, idleNext],
            idleCurrent,
            [queuedRequest, playNowRequest],
            playNowRequest,
        ).map(song => song.name)).toEqual([
            'Idle current',
            'Play now',
            'Queued request',
            'Idle next',
        ]);
    });

    it('enforces the global and per-user request limits', () => {
        expect(getBiliLiveRequestRejection([createRequest(1, '观众'), createRequest(2, '观众')], '观众')).toBe('userLimit');

        const fullQueue = Array.from({ length: BILI_LIVE_MAX_REQUESTS }, (_, index) => createRequest(index, `观众${index}`));
        expect(getBiliLiveRequestRejection(fullQueue, '新观众')).toBe('queueFull');
        expect(getBiliLiveRequestRejection([createRequest(1, '甲'), createRequest(2, '乙')], '丙', 0, 0, undefined, 2, 5)).toBe('queueFull');
        expect(getBiliLiveRequestRejection([createRequest(1, '甲')], '甲', 0, 0, undefined, 20, 1)).toBe('userLimit');
    });

    it('applies role and fan-medal request permissions', () => {
        const permissions = {
            allowRegularUsers: false,
            allowGuards: true,
            allowAdmins: true,
            requiredMedalName: 'Folia',
            requiredMedalLevel: 5,
        };
        expect(canBiliLiveRequesterRequest({ isAdmin: false, isAnchor: false, guardLevel: 0, medalName: '', medalLevel: 0 }, permissions)).toBe(false);
        expect(canBiliLiveRequesterRequest({ isAdmin: false, isAnchor: false, guardLevel: 3, medalName: '', medalLevel: 0 }, permissions)).toBe(true);
        expect(canBiliLiveRequesterRequest({ isAdmin: true, isAnchor: false, guardLevel: 0, medalName: '', medalLevel: 0 }, permissions)).toBe(true);
        expect(canBiliLiveRequesterRequest({ isAdmin: false, isAnchor: false, guardLevel: 0, medalName: 'Folia', medalLevel: 5 }, permissions)).toBe(true);
        expect(canBiliLiveRequesterRequest({ isAdmin: false, isAnchor: false, guardLevel: 0, medalName: 'Folia', medalLevel: 4 }, permissions)).toBe(false);
        expect(canBiliLiveRequesterRequest({ isAdmin: false, isAnchor: true, guardLevel: 0, medalName: '', medalLevel: 0 }, permissions)).toBe(true);
    });

    it('supports disabled and per-user cooldowns', () => {
        expect(getBiliLiveCooldownRemaining(10_000, 11_000, -1)).toBe(0);
        expect(getBiliLiveCooldownRemaining(10_000, 11_000, 5)).toBe(4);
        expect(getBiliLiveCooldownRemaining(10_000, 15_000, 5)).toBe(0);
    });

    it('orders only enabled providers by priority', () => {
        expect(getEnabledBiliLiveProviders({
            ...DEFAULT_BILI_LIVE_CONFIG,
            providerSettings: [
                { id: 'netease', enabled: true, priority: 2 },
                { id: 'kugou', enabled: true, priority: 1 },
            ],
        })).toEqual(['kugou', 'netease']);
        expect(getEnabledBiliLiveProviders({
            ...DEFAULT_BILI_LIVE_CONFIG,
            providerSettings: [
                { id: 'netease', enabled: false, priority: 1 },
                { id: 'kugou', enabled: true, priority: 2 },
            ],
        })).toEqual(['kugou']);
    });

    it('normalizes queue viewer dimensions to safe pixel ranges', () => {
        expect(normalizeQueueViewerDimension('queueListWidth', 100)).toBe(280);
        expect(normalizeQueueViewerDimension('queueListHeight', 640.8)).toBe(640);
        expect(normalizeQueueViewerDimension('nowPlayingCardWidth', 1200)).toBe(1000);
        expect(normalizeQueueViewerDimension('nowPlayingCardHeight', 100)).toBe(132);
    });

    it('normalizes queue viewer positions to viewport percentages', () => {
        expect(normalizeQueueViewerPosition(-1)).toBe(0);
        expect(normalizeQueueViewerPosition(42.9)).toBe(42);
        expect(normalizeQueueViewerPosition(101)).toBe(100);
    });

    it('normalizes queue viewer scrolling settings', () => {
        expect(normalizeQueueViewerScrollMode('ping-pong')).toBe('ping-pong');
        expect(normalizeQueueViewerScrollMode('unsupported')).toBe('loop');
        expect(normalizeQueueViewerScrollSpeed(2)).toBe(5);
        expect(normalizeQueueViewerScrollSpeed(36.8)).toBe(36);
        expect(normalizeQueueViewerScrollSpeed(200)).toBe(120);
    });

    it('skips an idle-playlist song only for the first viewer request', () => {
        expect(shouldPlayBiliLiveRequestNow({
            playMode: 'queue', hasCurrentSong: true, playerIdle: false,
            skipIdlePlaylist: true, currentSongIsViewerRequest: false, activeRequestCount: 0,
        })).toBe(true);
        expect(shouldPlayBiliLiveRequestNow({
            playMode: 'queue', hasCurrentSong: true, playerIdle: false,
            skipIdlePlaylist: true, currentSongIsViewerRequest: true, activeRequestCount: 1,
        })).toBe(false);
        expect(shouldPlayBiliLiveRequestNow({
            playMode: 'queue', hasCurrentSong: true, playerIdle: false,
            skipIdlePlaylist: false, currentSongIsViewerRequest: false, activeRequestCount: 0,
        })).toBe(false);
    });

    it('rejects a song that is current or already owned by another request', () => {
        const current = createSong(1);
        const requested = createSong(2);
        const requestQueue = [createRequest(2, '观众')];

        expect(isBiliLiveSongAlreadyActive(requestQueue, current, createSong(1))).toBe(true);
        expect(isBiliLiveSongAlreadyActive(requestQueue, current, requested)).toBe(true);
        expect(isBiliLiveSongAlreadyActive(requestQueue, current, createSong(3))).toBe(false);
    });

    it('cancels only the requester latest queued song using the stable uid', () => {
        const playing = createBiliLiveRequestQueueItem({
            song: createSong(1), uname: '旧昵称', requesterUid: 100, keyword: 'one', status: 'playing',
        });
        const older = createBiliLiveRequestQueueItem({
            song: createSong(2), uname: '旧昵称', requesterUid: 100, keyword: 'two', status: 'queued',
        });
        const latest = createBiliLiveRequestQueueItem({
            song: createSong(3), uname: '新昵称', requesterUid: 100, keyword: 'three', status: 'queued',
        });

        expect(findLatestCancellableBiliLiveRequest(
            [playing, older, latest],
            { uid: 100, uname: '再次改名' },
        )?.id).toBe(latest.id);
        expect(findLatestCancellableBiliLiveRequest(
            [playing],
            { uid: 100, uname: '再次改名' },
        )).toBeNull();
    });

    it('allows self-skip for the playing request and unrestricted moderator or anchor skips', () => {
        const currentRequest = createBiliLiveRequestQueueItem({
            song: createSong(1), uname: '点歌人', requesterUid: 100, keyword: 'one', status: 'playing',
        });

        expect(canSkipBiliLiveSong({
            currentRequest,
            requester: { uid: 100, uname: '点歌人新昵称' },
            isAdmin: false,
            isAnchor: false,
        })).toBe(true);
        expect(canSkipBiliLiveSong({
            currentRequest,
            requester: { uid: 200, uname: '其他观众' },
            isAdmin: false,
            isAnchor: false,
        })).toBe(false);
        expect(canSkipBiliLiveSong({
            currentRequest: null,
            requester: { uid: 200, uname: '房管' },
            isAdmin: true,
            isAnchor: false,
        })).toBe(true);
        expect(canSkipBiliLiveSong({
            currentRequest: null,
            requester: { uid: 300, uname: '主播' },
            isAdmin: false,
            isAnchor: true,
        })).toBe(true);
    });

    it('parses delete commands with optional spacing and ignores malformed ones', () => {
        expect(parseBiliLiveDanmuCommand('删除 2', '点歌,song')).toEqual({ type: 'delete', position: 2 });
        expect(parseBiliLiveDanmuCommand('/删除1', '点歌,song')).toEqual({ type: 'delete', position: 1 });
        expect(parseBiliLiveDanmuCommand('删除 12', '点歌,song')).toEqual({ type: 'delete', position: 12 });
        expect(parseBiliLiveDanmuCommand('删除', '点歌,song')).toBeNull();
        expect(parseBiliLiveDanmuCommand('删除 abc', '点歌,song')).toBeNull();
    });

    it('resolves 删除 N against the queue viewer ordering and skips the playing song', () => {
        const playing = createBiliLiveRequestQueueItem({
            song: createSong(1), uname: '甲', keyword: 'one', status: 'playing',
        });
        const laterArrival = createRequest(2, '乙');
        const earlierInPlayback = createRequest(3, '丙');
        // Playback continues with song 3 before song 2, so the viewer list starts at 3.
        const playQueue = [createSong(1), createSong(3), createSong(2)];

        expect(findBiliLiveRequestByViewerPosition(
            [playing, laterArrival, earlierInPlayback], createSong(1), playQueue, 1,
        )?.id).toBe(earlierInPlayback.id);
        expect(findBiliLiveRequestByViewerPosition(
            [playing, laterArrival, earlierInPlayback], createSong(1), playQueue, 2,
        )?.id).toBe(laterArrival.id);
        expect(findBiliLiveRequestByViewerPosition(
            [playing, laterArrival, earlierInPlayback], createSong(1), playQueue, 3,
        )).toBeNull();
        expect(findBiliLiveRequestByViewerPosition([playing], createSong(1), playQueue, 1)).toBeNull();
        expect(findBiliLiveRequestByViewerPosition([], null, [], 0)).toBeNull();
    });

    it('allows deleting own requests and moderator or anchor deleting any request', () => {
        const target = createBiliLiveRequestQueueItem({
            song: createSong(1), uname: '点歌人', requesterUid: 100, keyword: 'one', status: 'queued',
        });

        expect(canDeleteBiliLiveSong({
            currentRequest: target,
            requester: { uid: 100, uname: '点歌人新昵称' },
            isAdmin: false,
            isAnchor: false,
        })).toBe(true);
        expect(canDeleteBiliLiveSong({
            currentRequest: target,
            requester: { uid: 200, uname: '其他观众' },
            isAdmin: false,
            isAnchor: false,
        })).toBe(false);
        expect(canDeleteBiliLiveSong({
            currentRequest: target,
            requester: { uid: 200, uname: '房管' },
            isAdmin: true,
            isAnchor: false,
        })).toBe(true);
        expect(canDeleteBiliLiveSong({
            currentRequest: target,
            requester: { uid: 300, uname: '主播' },
            isAdmin: false,
            isAnchor: true,
        })).toBe(true);
    });

    it('removes completed requests and marks the current request as playing', () => {
        const current = createSong(1);
        const queued = createSong(2);
        const completed = createSong(3);
        const reconciled = reconcileBiliLiveRequestQueue([
            createRequest(1, '甲'),
            createRequest(2, '乙'),
            createRequest(3, '丙'),
        ], current, [completed, current, queued]);

        expect(reconciled.map(item => [item.song.id, item.status])).toEqual([
            [1, 'playing'],
            [2, 'queued'],
        ]);
        expect(reconciled.some(item => item.song.id === completed.id)).toBe(false);
    });
});
