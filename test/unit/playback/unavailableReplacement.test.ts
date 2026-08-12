import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnifiedSong } from '@/types';
import { getPlaybackSongKey } from '@/utils/appPlaybackGuards';
import { getSongReplacement } from '@/services/onlineMusic/songAvailability';
import {
    buildUnavailableReplacementQueue,
    resolveUnavailablePlaybackReplacement,
} from '@/components/app/playback/unavailableReplacement';

// test/unit/playback/unavailableReplacement.test.ts

vi.mock('@/services/onlineMusic/songAvailability', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/services/onlineMusic/songAvailability')>();
    return {
        ...actual,
        getSongReplacement: vi.fn(),
    };
});

const createSong = (id: number, unavailable = false): UnifiedSong => ({
    id,
    name: `Song ${id}`,
    artists: [],
    album: { id: 1, name: 'Album' },
    durationMs: 180_000,
    privilege: { st: unavailable ? -200 : 0 },
    sourceRef: { kind: 'online', providerId: 'netease', mediaId: String(id) },
});

describe('automatic unavailable-song replacement', () => {
    beforeEach(() => {
        vi.mocked(getSongReplacement).mockReset();
    });

    it('resolves a playable alternate and replaces the unavailable queue entry', async () => {
        const unavailable = createSong(1, true);
        const replacement = createSong(2);
        const next = createSong(3);
        vi.mocked(getSongReplacement).mockResolvedValue({ song: replacement, label: '其它版本可播' });

        await expect(resolveUnavailablePlaybackReplacement(
            unavailable,
            [unavailable, next]
        )).resolves.toEqual({
            song: replacement,
            queue: [replacement, next],
        });
    });

    it('returns null instead of attempting playback when no playable alternate exists', async () => {
        const unavailable = createSong(1, true);
        vi.mocked(getSongReplacement).mockResolvedValue(null);

        await expect(resolveUnavailablePlaybackReplacement(unavailable, [unavailable])).resolves.toBeNull();
    });

    it('creates a playable one-song queue when no queue context is available', () => {
        const unavailable = createSong(1, true);
        const replacement = createSong(2);

        const result = buildUnavailableReplacementQueue([], unavailable, replacement);

        expect(result.map(getPlaybackSongKey)).toEqual([getPlaybackSongKey(replacement)]);
    });
});
