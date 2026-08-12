import { getSongReplacement, isSongUnavailable } from '../../../services/onlineMusic/songAvailability';
import type { SongResult } from '../../../types';
import { getPlaybackSongKey, isLocalPlaybackSong, isNavidromePlaybackSong } from '../../../utils/appPlaybackGuards';

// src/components/app/playback/unavailableReplacement.ts

export type ResolvedUnavailableReplacement = {
    song: SongResult;
    queue: SongResult[];
};

// Replaces the unavailable queue entry and drops other unavailable online entries.
export const buildUnavailableReplacementQueue = (
    queue: SongResult[],
    originalSong: SongResult,
    replacementSong: SongResult
): SongResult[] => {
    const normalizedQueue = queue.length > 0 ? queue : [originalSong];
    const replacedQueue = normalizedQueue.flatMap((queuedSong) => {
        if (isLocalPlaybackSong(queuedSong) || isNavidromePlaybackSong(queuedSong)) {
            return [queuedSong];
        }

        if (getPlaybackSongKey(queuedSong) === getPlaybackSongKey(originalSong)) {
            return [replacementSong];
        }

        if (isSongUnavailable(queuedSong)) {
            return [];
        }

        return [queuedSong];
    });

    if (replacedQueue.length === 0) {
        return [replacementSong];
    }

    if (!replacedQueue.some(queuedSong => (
        getPlaybackSongKey(queuedSong) === getPlaybackSongKey(replacementSong)
    ))) {
        replacedQueue.push(replacementSong);
    }

    return replacedQueue;
};

// Resolves a provider replacement so the playback controller can continue without a dialog.
export const resolveUnavailablePlaybackReplacement = async (
    song: SongResult,
    queue: SongResult[]
): Promise<ResolvedUnavailableReplacement | null> => {
    const replacement = await getSongReplacement(song);
    if (!replacement?.song || isSongUnavailable(replacement.song)) {
        return null;
    }

    return {
        song: replacement.song,
        queue: buildUnavailableReplacementQueue(queue, song, replacement.song),
    };
};
