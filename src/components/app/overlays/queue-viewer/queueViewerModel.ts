import type { SongResult } from '../../../../types';
import { getProviderSongMetadata } from '../../../../services/onlineMusic/songMetadata';
import { getPlaybackSongKey } from '../../../../utils/appPlaybackGuards';

// src/components/app/overlays/queue-viewer/queueViewerModel.ts

export const QUEUE_VIEWER_MAX_SONGS = 10;

export type QueueViewerRequestItem = {
    songKey: string;
    song: SongResult;
    uname: string;
    ts: number;
};

export type QueueViewerEntry = {
    key: string;
    song: SongResult;
    title: string;
    artist: string;
    album: string;
    coverUrl?: string;
    requester: string;
    isPlaying: boolean;
};

const buildEntry = (
    song: SongResult,
    requester: string,
    isPlaying: boolean,
): QueueViewerEntry => {
    const metadata = getProviderSongMetadata(song);
    return {
        key: getPlaybackSongKey(song),
        song,
        title: song.name,
        artist: metadata.artists.map(artist => artist.name).filter(Boolean).join(', '),
        album: metadata.album?.name || '',
        coverUrl: metadata.coverUrl,
        requester,
        isPlaying,
    };
};

const getPendingRequests = (
    requestQueue: QueueViewerRequestItem[],
    currentSongKey: string | null,
): QueueViewerRequestItem[] => requestQueue.filter(item => item.songKey !== currentSongKey);

export const getQueueViewerPendingRequestCount = (
    currentSong: SongResult | null,
    requestQueue: QueueViewerRequestItem[],
): number => getPendingRequests(
    requestQueue,
    currentSong ? getPlaybackSongKey(currentSong) : null,
).length;

// Orders the viewer from the next song forward while keeping Bilibili requester metadata.
export const buildQueueViewerEntries = ({
    currentSong,
    playQueue,
    requestQueue,
    requesterFallback,
    limit = QUEUE_VIEWER_MAX_SONGS,
}: {
    currentSong: SongResult | null;
    playQueue: SongResult[];
    requestQueue: QueueViewerRequestItem[];
    requesterFallback: string;
    limit?: number;
}): QueueViewerEntry[] => {
    const currentSongKey = currentSong ? getPlaybackSongKey(currentSong) : null;
    const currentIndex = currentSongKey
        ? playQueue.findIndex(song => getPlaybackSongKey(song) === currentSongKey)
        : -1;
    const upcomingSongs = currentIndex >= 0
        ? playQueue.slice(currentIndex + 1)
        : playQueue.filter(song => getPlaybackSongKey(song) !== currentSongKey);
    const pendingRequests = getPendingRequests(requestQueue, currentSongKey);

    if (pendingRequests.length === 0) {
        return upcomingSongs
            .slice(0, 1)
            .map(song => buildEntry(song, requesterFallback, false));
    }

    const playbackOrder = new Map(upcomingSongs.map((song, index) => [getPlaybackSongKey(song), index]));
    return pendingRequests
        .sort((left, right) => (
            (playbackOrder.get(left.songKey) ?? Number.MAX_SAFE_INTEGER)
            - (playbackOrder.get(right.songKey) ?? Number.MAX_SAFE_INTEGER)
            || left.ts - right.ts
        ))
        .slice(0, limit)
        .map(item => buildEntry(item.song, item.uname || requesterFallback, false));
};

export const getQueueViewerRequester = (
    currentSong: SongResult | null,
    requestQueue: QueueViewerRequestItem[],
    requesterFallback: string,
): string => {
    if (!currentSong) return requesterFallback;
    const currentSongKey = getPlaybackSongKey(currentSong);
    return requestQueue.find(item => item.songKey === currentSongKey)?.uname || requesterFallback;
};

export const formatViewerTime = (seconds: number): string => {
    const safeSeconds = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
    const minutes = Math.floor(safeSeconds / 60);
    return `${minutes}:${String(safeSeconds % 60).padStart(2, '0')}`;
};
