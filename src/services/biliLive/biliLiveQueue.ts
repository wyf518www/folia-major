import type { SongResult } from '../../types';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import type { BiliLiveRequestQueueItem } from './biliLiveConfig';

// src/services/biliLive/biliLiveQueue.ts

export const BILI_LIVE_MAX_REQUESTS = 20;
export const BILI_LIVE_MAX_REQUESTS_PER_USER = 2;

export type BiliLiveRequestRejection = 'queueFull' | 'userLimit' | 'permissionDenied' | 'cooldown' | null;

export type BiliLiveRequesterIdentity = {
    uid?: number;
    uname: string;
};

export type BiliLiveRequesterAccess = {
    isAdmin: boolean;
    isAnchor: boolean;
    guardLevel: number;
    medalName: string;
    medalLevel: number;
};

export type BiliLiveRequestPermissionConfig = {
    allowRegularUsers: boolean;
    allowGuards: boolean;
    allowAdmins: boolean;
    requiredMedalName: string;
    requiredMedalLevel: number;
};

const isSameRequester = (
    item: Pick<BiliLiveRequestQueueItem, 'requesterUid' | 'uname'>,
    requester: BiliLiveRequesterIdentity,
): boolean => {
    if (requester.uid && item.requesterUid) {
        return requester.uid === item.requesterUid;
    }
    return item.uname === requester.uname;
};

export const getBiliLiveRequestRejection = (
    requestQueue: BiliLiveRequestQueueItem[],
    uname: string,
    pendingTotal = 0,
    pendingForUser = 0,
    requesterUid?: number,
    maxQueueSize = BILI_LIVE_MAX_REQUESTS,
    maxRequestsPerUser = BILI_LIVE_MAX_REQUESTS_PER_USER,
): BiliLiveRequestRejection => {
    if (requestQueue.length + pendingTotal >= maxQueueSize) {
        return 'queueFull';
    }

    const userRequestCount = requestQueue.filter(item => isSameRequester(item, { uid: requesterUid, uname })).length + pendingForUser;
    return userRequestCount >= maxRequestsPerUser ? 'userLimit' : null;
};

/** Applies role permissions, with a matching fan medal acting as an additional allow path. */
export const canBiliLiveRequesterRequest = (
    requester: BiliLiveRequesterAccess,
    config: BiliLiveRequestPermissionConfig,
): boolean => {
    if (requester.isAnchor) return true;

    const roleAllowed = requester.isAdmin
        ? config.allowAdmins
        : requester.guardLevel > 0
            ? config.allowGuards
            : config.allowRegularUsers;
    if (roleAllowed) return true;

    const requiredName = config.requiredMedalName.trim();
    if (!requiredName) return false;
    return requester.medalName.trim() === requiredName
        && requester.medalLevel >= config.requiredMedalLevel;
};

export const getBiliLiveCooldownRemaining = (
    lastRequestAt: number | undefined,
    now: number,
    cooldownSeconds: number,
): number => {
    if (cooldownSeconds < 0 || lastRequestAt === undefined) return 0;
    return Math.max(0, Math.ceil((lastRequestAt + cooldownSeconds * 1000 - now) / 1000));
};

/** Decides whether a request should interrupt playback, without confusing viewer songs with idle-playlist songs. */
export const shouldPlayBiliLiveRequestNow = ({
    playMode,
    hasCurrentSong,
    playerIdle,
    skipIdlePlaylist,
    currentSongIsViewerRequest,
    activeRequestCount,
}: {
    playMode: 'queue' | 'play';
    hasCurrentSong: boolean;
    playerIdle: boolean;
    skipIdlePlaylist: boolean;
    currentSongIsViewerRequest: boolean;
    activeRequestCount: number;
}): boolean => (
    playMode === 'play'
    || !hasCurrentSong
    || playerIdle
    || (skipIdlePlaylist && !currentSongIsViewerRequest && activeRequestCount === 0)
);

export const createBiliLiveRequestQueueItem = ({
    song,
    uname,
    requesterUid,
    keyword,
    status,
}: {
    song: SongResult;
    uname: string;
    requesterUid?: number;
    keyword: string;
    status: BiliLiveRequestQueueItem['status'];
}): BiliLiveRequestQueueItem => {
    const ts = Date.now();
    const songKey = getPlaybackSongKey(song);
    return {
        id: `${songKey}:${uname}:${ts}`,
        songKey,
        song,
        uname,
        requesterUid,
        keyword,
        status,
        ts,
    };
};

export const findLatestCancellableBiliLiveRequest = (
    requestQueue: BiliLiveRequestQueueItem[],
    requester: BiliLiveRequesterIdentity,
): BiliLiveRequestQueueItem | null => {
    for (let index = requestQueue.length - 1; index >= 0; index -= 1) {
        const item = requestQueue[index];
        if (item.status === 'queued' && isSameRequester(item, requester)) {
            return item;
        }
    }
    return null;
};

export const canSkipBiliLiveSong = ({
    currentRequest,
    requester,
    isAdmin,
    isAnchor,
}: {
    currentRequest: BiliLiveRequestQueueItem | null;
    requester: BiliLiveRequesterIdentity;
    isAdmin: boolean;
    isAnchor: boolean;
}): boolean => (
    isAdmin || isAnchor || Boolean(currentRequest && isSameRequester(currentRequest, requester))
);

/** Same ownership rule as skipping, applied to the request targeted by 删除 N. */
export const canDeleteBiliLiveSong = canSkipBiliLiveSong;

/**
 * Resolves the Nth row of the queue viewer ("删除 N"): pending requests in
 * upcoming playback order, with arrival time as the tiebreak — the same
 * ordering buildQueueViewerEntries renders, minus the currently playing song
 * (it has no list number; viewers use 切歌 for it).
 */
export const findBiliLiveRequestByViewerPosition = (
    requestQueue: BiliLiveRequestQueueItem[],
    currentSong: SongResult | null,
    playQueue: SongResult[],
    position: number,
): BiliLiveRequestQueueItem | null => {
    if (!Number.isInteger(position) || position < 1) return null;
    const currentSongKey = currentSong ? getPlaybackSongKey(currentSong) : null;
    const currentIndex = currentSongKey
        ? playQueue.findIndex(song => getPlaybackSongKey(song) === currentSongKey)
        : -1;
    const upcomingSongs = currentIndex >= 0 ? playQueue.slice(currentIndex + 1) : playQueue;
    const playbackOrder = new Map(upcomingSongs.map((song, index) => [getPlaybackSongKey(song), index]));
    const pending = requestQueue
        .filter(item => item.songKey !== currentSongKey && item.status !== 'playing')
        .sort((left, right) => (
            (playbackOrder.get(left.songKey) ?? Number.MAX_SAFE_INTEGER)
                - (playbackOrder.get(right.songKey) ?? Number.MAX_SAFE_INTEGER)
            || left.ts - right.ts
        ));
    return pending[position - 1] ?? null;
};

export const isBiliLiveSongAlreadyActive = (
    requestQueue: BiliLiveRequestQueueItem[],
    currentSong: SongResult | null,
    song: SongResult,
): boolean => {
    const songKey = getPlaybackSongKey(song);
    return Boolean(
        (currentSong && getPlaybackSongKey(currentSong) === songKey)
        || requestQueue.some(item => item.songKey === songKey)
    );
};

// Keeps viewer requests ahead of the remaining idle playlist while preserving
// already-played queue history before the current song.
export const buildBiliLivePlaybackQueue = (
    playQueue: SongResult[],
    currentSong: SongResult | null,
    requestSongs: SongResult[],
    playNowSong?: SongResult,
): SongResult[] => {
    const currentSongKey = currentSong ? getPlaybackSongKey(currentSong) : null;
    const currentIndex = currentSongKey
        ? playQueue.findIndex(song => getPlaybackSongKey(song) === currentSongKey)
        : -1;
    const prefix = currentIndex >= 0
        ? playQueue.slice(0, currentIndex + 1)
        : (currentSong ? [currentSong] : []);
    const suffix = currentIndex >= 0 ? playQueue.slice(currentIndex + 1) : playQueue;
    const prefixKeys = new Set(prefix.map(getPlaybackSongKey));
    const orderedRequests = playNowSong ? [playNowSong, ...requestSongs] : requestSongs;
    const requestKeys = new Set(orderedRequests.map(getPlaybackSongKey));
    const seen = new Set<string>();
    const queueableRequests = orderedRequests.filter(song => {
        const key = getPlaybackSongKey(song);
        if (prefixKeys.has(key) || seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    const idleSuffix = suffix.filter(song => !requestKeys.has(getPlaybackSongKey(song)));
    return [...prefix, ...queueableRequests, ...idleSuffix];
};

// Drops completed requests and marks the active song without polling or duplicating player state.
export const reconcileBiliLiveRequestQueue = (
    requestQueue: BiliLiveRequestQueueItem[],
    currentSong: SongResult | null,
    playQueue: SongResult[],
): BiliLiveRequestQueueItem[] => {
    const currentSongKey = currentSong ? getPlaybackSongKey(currentSong) : null;
    const currentSongIndex = currentSongKey
        ? playQueue.findIndex(song => getPlaybackSongKey(song) === currentSongKey)
        : -1;
    const remainingQueue = currentSongIndex >= 0 ? playQueue.slice(currentSongIndex) : playQueue;
    const activeSongKeys = new Set(remainingQueue.map(getPlaybackSongKey));
    if (currentSongKey) {
        activeSongKeys.add(currentSongKey);
    }

    return requestQueue
        .filter(item => activeSongKeys.has(item.songKey))
        .map(item => ({
            ...item,
            status: item.songKey === currentSongKey ? 'playing' : 'queued',
        }));
};
