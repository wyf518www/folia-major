import { describe, expect, it } from 'vitest';
import type { SongResult } from '../../../src/types';
import { createBiliLiveRequestQueueItem } from '../../../src/services/biliLive/biliLiveQueue';
import { buildQueueViewerEntries, formatViewerTime } from '../../../src/components/app/overlays/queue-viewer/queueViewerModel';
import { getQueueViewerAutoScrollDuration } from '../../../src/components/app/overlays/queue-viewer/useQueueViewerAutoScroll';

// test/unit/queue-viewer/queueViewerModel.test.ts

const createSong = (id: number): SongResult => ({
    id,
    name: `Song ${id}`,
    artists: [{ id, name: `Artist ${id}` }],
    album: { id, name: `Album ${id}` },
    durationMs: 180_000,
});

describe('queue viewer model', () => {
    it('shows only the current idle-playlist song when nobody has requested a song', () => {
        const previous = createSong(1);
        const current = createSong(2);
        const next = createSong(3);
        const entries = buildQueueViewerEntries({
            currentSong: current,
            playQueue: [previous, current, next],
            requestQueue: [],
            requesterFallback: '空闲歌单',
        });

        expect(entries.map(entry => entry.song.id)).toEqual([2]);
        expect(entries[0].isPlaying).toBe(true);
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

    it('formats non-finite and normal playback time safely', () => {
        expect(formatViewerTime(Number.NaN)).toBe('0:00');
        expect(formatViewerTime(125.9)).toBe('2:05');
    });

    it('keeps automatic queue scrolling readable at short and long distances', () => {
        expect(getQueueViewerAutoScrollDuration(90)).toBe(10);
        expect(getQueueViewerAutoScrollDuration(360)).toBe(20);
    });
});
