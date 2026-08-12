import { describe, expect, it } from 'vitest';
import type { SongResult } from '../../../src/types';
import { createBiliLiveRequestQueueItem } from '../../../src/services/biliLive/biliLiveQueue';
import {
    buildQueueViewerEntries,
    formatViewerTime,
    getQueueViewerPendingRequestCount,
} from '../../../src/components/app/overlays/queue-viewer/queueViewerModel';
import {
    getQueueViewerAutoScrollDuration,
    getQueueViewerScrollAnimation,
} from '../../../src/components/app/overlays/queue-viewer/useQueueViewerAutoScroll';

// test/unit/queue-viewer/queueViewerModel.test.ts

const createSong = (id: number): SongResult => ({
    id,
    name: `Song ${id}`,
    artists: [{ id, name: `Artist ${id}` }],
    album: { id, name: `Album ${id}` },
    durationMs: 180_000,
});

describe('queue viewer model', () => {
    it('shows only the next idle-playlist song when nobody has requested a song', () => {
        const previous = createSong(1);
        const current = createSong(2);
        const next = createSong(3);
        const entries = buildQueueViewerEntries({
            currentSong: current,
            playQueue: [previous, current, next],
            requestQueue: [],
            requesterFallback: '空闲歌单',
        });

        expect(entries.map(entry => entry.song.id)).toEqual([3]);
        expect(entries[0].isPlaying).toBe(false);
        expect(entries.map(entry => entry.requester)).toEqual(['空闲歌单']);
    });

    it('prefers Bilibili requests and orders them by playback position', () => {
        const current = createSong(1);
        const next = createSong(2);
        const later = createSong(3);
        const entries = buildQueueViewerEntries({
            currentSong: current,
            playQueue: [current, next, later],
            requestQueue: [
                createBiliLiveRequestQueueItem({ song: later, uname: '早先点歌', keyword: 'later', status: 'queued' }),
                createBiliLiveRequestQueueItem({ song: next, uname: '刚刚点歌', keyword: 'next', status: 'queued' }),
            ],
            requesterFallback: 'Folia',
        });

        expect(entries.map(entry => [entry.song.id, entry.requester])).toEqual([
            [2, '刚刚点歌'],
            [3, '早先点歌'],
        ]);
    });

    it('excludes the currently playing request and starts with the next queued request', () => {
        const current = createSong(1);
        const next = createSong(2);
        const later = createSong(3);
        const requestQueue = [
            createBiliLiveRequestQueueItem({ song: current, uname: '正在播放点歌人', keyword: 'current', status: 'playing' }),
            createBiliLiveRequestQueueItem({ song: later, uname: '后续点歌人', keyword: 'later', status: 'queued' }),
            createBiliLiveRequestQueueItem({ song: next, uname: '下一首点歌人', keyword: 'next', status: 'queued' }),
        ];
        const entries = buildQueueViewerEntries({
            currentSong: current,
            playQueue: [current, next, later],
            requestQueue,
            requesterFallback: '空闲歌单',
        });

        expect(entries.map(entry => [entry.song.id, entry.requester])).toEqual([
            [2, '下一首点歌人'],
            [3, '后续点歌人'],
        ]);
        expect(entries.every(entry => !entry.isPlaying)).toBe(true);
        expect(getQueueViewerPendingRequestCount(current, requestQueue)).toBe(2);
    });

    it('falls back to the next idle song when only the current request remains', () => {
        const current = createSong(1);
        const nextIdle = createSong(2);
        const requestQueue = [
            createBiliLiveRequestQueueItem({ song: current, uname: '当前点歌人', keyword: 'current', status: 'playing' }),
        ];
        const entries = buildQueueViewerEntries({
            currentSong: current,
            playQueue: [current, nextIdle],
            requestQueue,
            requesterFallback: '空闲歌单',
        });

        expect(entries.map(entry => [entry.song.id, entry.requester])).toEqual([[2, '空闲歌单']]);
        expect(getQueueViewerPendingRequestCount(current, requestQueue)).toBe(0);
    });

    it('formats non-finite and normal playback time safely', () => {
        expect(formatViewerTime(Number.NaN)).toBe('0:00');
        expect(formatViewerTime(125.9)).toBe('2:05');
    });

    it('derives automatic queue scrolling duration from the configured speed', () => {
        expect(getQueueViewerAutoScrollDuration(90, 18)).toBe(5);
        expect(getQueueViewerAutoScrollDuration(360, 36)).toBe(10);
        expect(getQueueViewerAutoScrollDuration(0, 18)).toBe(0);
    });

    it('builds normal and mirrored ping-pong scroll paths', () => {
        const input = { mode: 'ping-pong' as const, overflowDistance: 100, loopDistance: 308, speed: 20 };
        expect(getQueueViewerScrollAnimation({ ...input, mirrored: false })).toEqual({
            keyframes: [0, -100, 0],
            duration: 10,
            duplicateContent: false,
        });
        expect(getQueueViewerScrollAnimation({ ...input, mirrored: true })).toEqual({
            keyframes: [-100, 0, -100],
            duration: 10,
            duplicateContent: false,
        });
    });

    it('builds seamless normal and mirrored loop paths', () => {
        const input = { mode: 'loop' as const, overflowDistance: 100, loopDistance: 308, speed: 20 };
        expect(getQueueViewerScrollAnimation({ ...input, mirrored: false })).toEqual({
            keyframes: [0, -308],
            duration: 15.4,
            duplicateContent: true,
        });
        expect(getQueueViewerScrollAnimation({ ...input, mirrored: true })).toEqual({
            keyframes: [-408, -100],
            duration: 15.4,
            duplicateContent: true,
        });
    });
});
