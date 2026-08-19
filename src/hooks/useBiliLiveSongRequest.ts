// src/hooks/useBiliLiveSongRequest.ts
//
// Connects the Bilibili live danmaku stream to Folia's own playback:
//   viewer types "点歌 晴天" in the live room
//     -> the Electron main process receives the danmaku and forwards it here
//     -> we search Folia's configured music provider (NetEase / Kugou)
//     -> the top result is played now or appended to the queue.
//
// Architecture: the main process owns the WebSocket (no CORS, brotli via zlib).
// This hook only owns the "music" side — command parsing, provider search, and
// queueing — reusing the same search + queue controllers as the rest of the app,
// so lyrics, themes, and availability handling behave identically to a manual
// search.

import { useCallback, useEffect, useRef, useState } from 'react';
import { PlayerState, type SongResult, type StatusMessage } from '../types';
import { omni } from '../services/onlineMusic/omni';
import { isSongUnavailable } from '../services/onlineMusic/songAvailability';
import { getPlaybackSongKey } from '../utils/appPlaybackGuards';
import {
    getBiliLiveConfig,
    getEnabledBiliLiveProviders,
    getBiliLiveStatusSnapshot,
    parseBiliLiveDanmuCommand,
    setBiliLiveStatus,
    subscribeBiliLiveConfig,
    type BiliLiveConfig,
    type BiliLiveLastRequest,
    type BiliLiveRequestQueueItem,
    type BiliLiveStatus,
} from '../services/biliLive/biliLiveConfig';
import {
    canBiliLiveRequesterRequest,
    canDeleteBiliLiveSong,
    canSkipBiliLiveSong,
    createBiliLiveRequestQueueItem,
    findLatestCancellableBiliLiveRequest,
    findBiliLiveRequestByViewerPosition,
    getBiliLiveRequestRejection,
    getBiliLiveCooldownRemaining,
    isBiliLiveSongAlreadyActive,
    reconcileBiliLiveRequestQueue,
    shouldPlayBiliLiveRequestNow,
} from '../services/biliLive/biliLiveQueue';

// src/hooks/useBiliLiveSongRequest.ts

type Translate = (key: string, options?: Record<string, unknown>) => string;

type UseBiliLiveSongRequestParams = {
    isElectron: boolean;
    applyBiliLiveRequestSongs: (requestSongs: SongResult[], playNowSong?: SongResult) => boolean;
    removeBiliLiveSongsFromQueue: (songs: SongResult[]) => void;
    skipBiliLiveCurrentSong: () => void;
    setStatusMessage: (message: StatusMessage | null) => void;
    t: Translate;
    currentSong: SongResult | null;
    playQueue: SongResult[];
    playerState: PlayerState;
};

type BiliLiveDanmu = {
    text: string;
    uname: string;
    uid: number;
    isAdmin: boolean;
    isAnchor: boolean;
    guardLevel: number;
    medalName: string;
    medalLevel: number;
    ts: number;
};

type UseBiliLiveSongRequestResult = {
    status: BiliLiveStatus;
    detail: string | undefined;
    lastRequest: BiliLiveLastRequest | null;
};

export const useBiliLiveSongRequest = ({
    isElectron,
    applyBiliLiveRequestSongs,
    removeBiliLiveSongsFromQueue,
    skipBiliLiveCurrentSong,
    setStatusMessage,
    t,
    currentSong,
    playQueue,
    playerState,
}: UseBiliLiveSongRequestParams): UseBiliLiveSongRequestResult => {
    const [config, setConfig] = useState<BiliLiveConfig>(() => getBiliLiveConfig());
    const [status, setStatus] = useState<BiliLiveStatus>('idle');
    const [detail, setDetail] = useState<string | undefined>(undefined);
    const [lastRequest, setLastRequest] = useState<BiliLiveLastRequest | null>(null);

    // Latest callbacks + search config, read inside the danmaku handler without
    // re-subscribing / restarting the connection.
    const applyBiliLiveRequestSongsRef = useRef(applyBiliLiveRequestSongs);
    const removeBiliLiveSongsFromQueueRef = useRef(removeBiliLiveSongsFromQueue);
    const skipBiliLiveCurrentSongRef = useRef(skipBiliLiveCurrentSong);
    const setStatusMessageRef = useRef(setStatusMessage);
    const searchConfigRef = useRef<BiliLiveConfig>(config);
    const currentSongRef = useRef<SongResult | null>(currentSong);
    const playQueueRef = useRef<SongResult[]>(playQueue);
    const playerStateRef = useRef<PlayerState>(playerState);
    const dedupeRef = useRef<Map<string, number>>(new Map());
    const inFlightRef = useRef<Set<string>>(new Set());
    const requestQueueRef = useRef<BiliLiveRequestQueueItem[]>(getBiliLiveStatusSnapshot().requestQueue);
    const requestOwnersBySongKeyRef = useRef<Map<string, BiliLiveRequestQueueItem>>(new Map(
        requestQueueRef.current.map(item => [item.songKey, item]),
    ));
    const pendingRequestTotalRef = useRef(0);
    const pendingRequestersRef = useRef<Map<string, number>>(new Map());
    const lastAcceptedRequestAtRef = useRef<Map<string, number>>(new Map());

    applyBiliLiveRequestSongsRef.current = applyBiliLiveRequestSongs;
    removeBiliLiveSongsFromQueueRef.current = removeBiliLiveSongsFromQueue;
    skipBiliLiveCurrentSongRef.current = skipBiliLiveCurrentSong;
    setStatusMessageRef.current = setStatusMessage;
    searchConfigRef.current = config;
    currentSongRef.current = currentSong;
    playQueueRef.current = playQueue;
    playerStateRef.current = playerState;

    // Subscribe to config changes from the settings UI.
    useEffect(() => subscribeBiliLiveConfig(setConfig), []);

    const commitRequestQueue = useCallback((requestQueue: BiliLiveRequestQueueItem[]) => {
        requestQueueRef.current = requestQueue;
        setBiliLiveStatus({ requestQueue });
    }, []);

    useEffect(() => {
        const nextQueue = reconcileBiliLiveRequestQueue(requestQueueRef.current, currentSong, playQueue);
        const unchanged = nextQueue.length === requestQueueRef.current.length
            && nextQueue.every((item, index) => (
                item.id === requestQueueRef.current[index]?.id
                && item.status === requestQueueRef.current[index]?.status
            ));
        if (!unchanged) {
            const nextIds = new Set(nextQueue.map(item => item.id));
            const completedSongs = requestQueueRef.current
                .filter(item => !nextIds.has(item.id))
                .map(item => item.song);
            const currentSongKey = currentSong ? getPlaybackSongKey(currentSong) : null;
            requestQueueRef.current
                .filter(item => !nextIds.has(item.id) && item.songKey !== currentSongKey)
                .forEach(item => requestOwnersBySongKeyRef.current.delete(item.songKey));
            commitRequestQueue(nextQueue);
            removeBiliLiveSongsFromQueueRef.current(completedSongs);
        }
    }, [commitRequestQueue, currentSong, playQueue]);

    const flashStatus = useCallback((message: StatusMessage | null) => {
        setStatusMessageRef.current(message);
    }, []);

    const resolveSongRequest = useCallback(async (keyword: string, danmu: BiliLiveDanmu) => {
        const cfg = searchConfigRef.current;
        const uname = danmu.uname || 'Bilibili';
        const commitLastRequest = (lr: BiliLiveLastRequest) => {
            setLastRequest(lr);
            setBiliLiveStatus({ lastRequest: lr });
        };

        commitLastRequest({ uname, keyword, status: 'searching', ts: Date.now() });
        // eslint-disable-next-line no-console
        const providers = getEnabledBiliLiveProviders(cfg);
        console.log('[BiliLiveHook] request', { uname, keyword, providers });

        let items: SongResult[] = [];
        const searchErrors: string[] = [];
        let successfulSearch = false;
        let selectedProvider: string | undefined;

        // "点歌 1460946254" — long purely-numeric keywords are provider song IDs
        // (NetEase IDs are 6+ digits). Searching the digits as text returns
        // unrelated titles (e.g. "2046"), so resolve the ID directly and only
        // fall back to a text search when no provider recognizes it. Short
        // numerics like "2046" are still treated as song titles.
        const songIdKeyword = /^\d{6,}$/.test(keyword) ? keyword : null;
        if (songIdKeyword) {
            for (const provider of providers) {
                try {
                    const detail = await omni.getSongDetail(provider, songIdKeyword);
                    const detailMediaId = detail?.sourceRef?.kind === 'online'
                        ? String(detail.sourceRef.mediaId)
                        : undefined;
                    // The API echoes bare { id } stubs for unknown IDs, so require
                    // a real-looking song whose media id matches the request.
                    if (detail && detailMediaId === songIdKeyword && detail.artists.length > 0 && detail.name !== 'Unknown Song') {
                        items = [detail];
                        selectedProvider = provider;
                        successfulSearch = true;
                        break;
                    }
                } catch {
                    // Not a valid song id on this provider — try the next one.
                }
            }
        }

        if (items.length === 0) {
            for (const provider of providers) {
                try {
                    // Search in priority order and stop at the first source with results.
                    const page = await omni.searchProviderSongs(provider, keyword, {
                        limit: Math.max(cfg.limit, 5),
                        offset: 0,
                    });
                    successfulSearch = true;
                    if (page.items.length > 0) {
                        items = page.items;
                        selectedProvider = provider;
                        break;
                    }
                } catch (error) {
                    searchErrors.push(`${provider}: ${error instanceof Error ? error.message : String(error)}`);
                }
            }
        }
        if (providers.length === 0 || (!successfulSearch && searchErrors.length > 0)) {
            const message = providers.length === 0 ? 'No song request source is enabled.' : searchErrors.join('; ');
            // eslint-disable-next-line no-console
            console.warn('[BiliLiveHook] search failed', message);
            commitLastRequest({ uname, keyword, status: 'error', ts: Date.now() });
            flashStatus({ type: 'error', text: t('biliLive.searchFailed', { keyword, error: message }) });
            return;
        }

        // Prefer the first playable result; fall back to the top result.
        const song: SongResult | null = (items.find((candidate) => !isSongUnavailable(candidate)) ?? items[0]) ?? null;

        if (!song) {
            commitLastRequest({ uname, keyword, status: 'notFound', ts: Date.now() });
            flashStatus({ type: 'info', text: t('biliLive.notFound', { keyword, uname }) });
            return;
        }

        if (isBiliLiveSongAlreadyActive(requestQueueRef.current, currentSongRef.current, song)) {
            commitLastRequest({ uname, keyword, title: song.name, status: 'error', ts: Date.now() });
            flashStatus({ type: 'info', text: t('biliLive.queueAddFailed', { title: song.name, uname }) });
            return;
        }

        // "Play now" mode plays immediately. "Queue" mode still plays immediately
        // when nothing is currently playing — otherwise a request would sit
        // silently in the queue while the player is idle.
        const isIdle = !currentSongRef.current || playerStateRef.current === PlayerState.IDLE;
        const currentSongKey = currentSongRef.current ? getPlaybackSongKey(currentSongRef.current) : null;
        const currentViewerRequest = currentSongKey
            ? requestQueueRef.current.some(item => item.songKey === currentSongKey)
                || requestOwnersBySongKeyRef.current.has(currentSongKey)
            : false;
        const wantPlayNow = shouldPlayBiliLiveRequestNow({
            playMode: cfg.playMode,
            hasCurrentSong: Boolean(currentSongRef.current),
            playerIdle: isIdle,
            skipIdlePlaylist: cfg.skipIdlePlaylist,
            currentSongIsViewerRequest: currentViewerRequest,
            activeRequestCount: requestQueueRef.current.length,
        });
        const shouldSkipIdlePlaylist = wantPlayNow
            && cfg.skipIdlePlaylist
            && Boolean(currentSongRef.current)
            && !isIdle
            && !currentViewerRequest;
        // eslint-disable-next-line no-console
        console.log('[BiliLiveHook] picked', song.name, { provider: selectedProvider, playNow: wantPlayNow, idle: isIdle, skipIdlePlaylist: shouldSkipIdlePlaylist });

        const requestItem = createBiliLiveRequestQueueItem({
            song,
            uname,
            requesterUid: danmu.uid || undefined,
            keyword,
            status: wantPlayNow ? 'playing' : 'queued',
        });

        const requestQueueBeforeAdd = requestQueueRef.current;
        const nextRequestQueue = [...requestQueueBeforeAdd, requestItem];
        if (!applyBiliLiveRequestSongsRef.current(
            nextRequestQueue.map(item => item.song),
            wantPlayNow ? song : undefined,
        )) {
            commitLastRequest({ uname, keyword, title: song.name, status: 'error', ts: Date.now() });
            flashStatus({ type: 'info', text: t('biliLive.queueAddFailed', { title: song.name, uname }) });
            return;
        }
        commitRequestQueue(nextRequestQueue);
        requestOwnersBySongKeyRef.current.set(requestItem.songKey, requestItem);

        if (wantPlayNow) {
            commitLastRequest({ uname, keyword, title: song.name, status: 'played', ts: Date.now() });
            flashStatus({ type: 'success', text: t('biliLive.playing', { title: song.name, uname }) });
        } else {
            commitLastRequest({ uname, keyword, title: song.name, status: 'queued', ts: Date.now() });
            flashStatus({ type: 'success', text: t('biliLive.queued', { title: song.name, uname }) });
        }
    }, [commitRequestQueue, flashStatus, t]);

    const handleDanmu = useCallback((danmu: BiliLiveDanmu) => {
        const cfg = searchConfigRef.current;
        const command = parseBiliLiveDanmuCommand(danmu.text, cfg.keywords);
        // Record every received danmaku (matched or not) so the settings panel
        // can show whether chat is flowing and whether the command matched.
        setBiliLiveStatus({ lastDanmu: { text: danmu.text, uname: danmu.uname, matched: Boolean(command), ts: danmu.ts } });
        if (!command) {
            return;
        }
        const uname = danmu.uname || 'Bilibili';
        const requester = { uid: danmu.uid || undefined, uname };

        if (command.type === 'cancel') {
            const request = findLatestCancellableBiliLiveRequest(requestQueueRef.current, requester);
            if (!request) {
                flashStatus({ type: 'info', text: t('biliLive.cancelNotFound', { uname }) });
                return;
            }
            removeBiliLiveSongsFromQueueRef.current([request.song]);
            requestOwnersBySongKeyRef.current.delete(request.songKey);
            commitRequestQueue(requestQueueRef.current.filter(item => item.id !== request.id));
            dedupeRef.current.delete(request.keyword);
            flashStatus({ type: 'success', text: t('biliLive.cancelled', { title: request.song.name, uname }) });
            return;
        }

        if (command.type === 'skip') {
            if (!currentSongRef.current) {
                flashStatus({ type: 'info', text: t('biliLive.skipNoSong') });
                return;
            }
            const currentSongKey = getPlaybackSongKey(currentSongRef.current);
            const currentRequest = requestQueueRef.current.find(item => item.songKey === currentSongKey)
                ?? requestOwnersBySongKeyRef.current.get(currentSongKey)
                ?? null;
            const canSkip = canSkipBiliLiveSong({
                currentRequest,
                requester,
                isAdmin: danmu.isAdmin,
                isAnchor: danmu.isAnchor,
            });
            // eslint-disable-next-line no-console
            console.log('[BiliLiveHook] skip decision', {
                uid: danmu.uid,
                uname,
                currentSongKey,
                ownerUid: currentRequest?.requesterUid,
                ownerName: currentRequest?.uname,
                isAdmin: danmu.isAdmin,
                isAnchor: danmu.isAnchor,
                allowed: canSkip,
            });
            if (!canSkip) {
                flashStatus({ type: 'info', text: t('biliLive.skipDenied', { uname }) });
                return;
            }
            if (currentRequest) {
                commitRequestQueue(requestQueueRef.current.filter(item => item.id !== currentRequest.id));
                requestOwnersBySongKeyRef.current.delete(currentRequest.songKey);
            }
            skipBiliLiveCurrentSongRef.current();
            flashStatus({ type: 'success', text: t('biliLive.skipped', { uname }) });
            return;
        }

        if (command.type === 'delete') {
            const target = findBiliLiveRequestByViewerPosition(
                requestQueueRef.current,
                currentSongRef.current,
                playQueueRef.current,
                command.position,
            );
            if (!target) {
                flashStatus({ type: 'info', text: t('biliLive.deleteNotFound', { uname, position: command.position }) });
                return;
            }
            const canDelete = canDeleteBiliLiveSong({
                currentRequest: target,
                requester,
                isAdmin: danmu.isAdmin,
                isAnchor: danmu.isAnchor,
            });
            // eslint-disable-next-line no-console
            console.log('[BiliLiveHook] delete decision', {
                uid: danmu.uid,
                uname,
                position: command.position,
                targetTitle: target.song.name,
                ownerUid: target.requesterUid,
                ownerName: target.uname,
                isAdmin: danmu.isAdmin,
                isAnchor: danmu.isAnchor,
                allowed: canDelete,
            });
            if (!canDelete) {
                flashStatus({ type: 'info', text: t('biliLive.deleteDenied', { uname }) });
                return;
            }
            removeBiliLiveSongsFromQueueRef.current([target.song]);
            requestOwnersBySongKeyRef.current.delete(target.songKey);
            commitRequestQueue(requestQueueRef.current.filter(item => item.id !== target.id));
            dedupeRef.current.delete(target.keyword);
            flashStatus({ type: 'success', text: t('biliLive.deleted', { title: target.song.name, uname }) });
            return;
        }

        const keyword = command.keyword;
        // eslint-disable-next-line no-console
        console.log('[BiliLiveHook] matched command', { text: danmu.text, uname: danmu.uname, keyword });

        // Debounce: ignore the exact same keyword repeated within the window,
        // and skip while an identical request is already in flight.
        const now = Date.now();
        if (!canBiliLiveRequesterRequest(danmu, cfg)) {
            const deniedRequest: BiliLiveLastRequest = { uname, keyword, status: 'permissionDenied', ts: now };
            setLastRequest(deniedRequest);
            setBiliLiveStatus({ lastRequest: deniedRequest });
            flashStatus({ type: 'info', text: t('biliLive.permissionDenied', { uname }) });
            return;
        }

        const requesterKey = danmu.uid ? `uid:${danmu.uid}` : `name:${uname}`;
        const cooldownRemaining = getBiliLiveCooldownRemaining(
            lastAcceptedRequestAtRef.current.get(requesterKey),
            now,
            cfg.cooldownSeconds,
        );
        if (cooldownRemaining > 0) {
            const cooldownRequest: BiliLiveLastRequest = { uname, keyword, status: 'cooldown', ts: now };
            setLastRequest(cooldownRequest);
            setBiliLiveStatus({ lastRequest: cooldownRequest });
            flashStatus({ type: 'info', text: t('biliLive.cooldown', { uname, seconds: cooldownRemaining }) });
            return;
        }

        const lastSeen = dedupeRef.current.get(keyword) ?? 0;
        if (now - lastSeen < cfg.dedupeWindowMs) {
            return;
        }
        if (inFlightRef.current.has(keyword)) {
            return;
        }

        const pendingForUser = pendingRequestersRef.current.get(requesterKey) ?? 0;
        const rejection = getBiliLiveRequestRejection(
            requestQueueRef.current,
            uname,
            pendingRequestTotalRef.current,
            pendingForUser,
            danmu.uid || undefined,
            cfg.maxQueueSize,
            cfg.maxRequestsPerUser,
        );
        if (rejection) {
            const lastRequest: BiliLiveLastRequest = { uname, keyword, status: rejection, ts: now };
            setLastRequest(lastRequest);
            setBiliLiveStatus({ lastRequest });
            flashStatus({ type: 'info', text: t(`biliLive.${rejection}`, { uname }) });
            return;
        }

        dedupeRef.current.set(keyword, now);
        lastAcceptedRequestAtRef.current.set(requesterKey, now);
        inFlightRef.current.add(keyword);
        pendingRequestTotalRef.current += 1;
        pendingRequestersRef.current.set(requesterKey, pendingForUser + 1);
        void resolveSongRequest(keyword, danmu).finally(() => {
            inFlightRef.current.delete(keyword);
            pendingRequestTotalRef.current = Math.max(0, pendingRequestTotalRef.current - 1);
            const nextPendingForUser = (pendingRequestersRef.current.get(requesterKey) ?? 1) - 1;
            if (nextPendingForUser > 0) {
                pendingRequestersRef.current.set(requesterKey, nextPendingForUser);
            } else {
                pendingRequestersRef.current.delete(requesterKey);
            }
        });
    }, [flashStatus, resolveSongRequest, t]);

    // Receive parsed danmaku + connection status from the main process.
    useEffect(() => {
        const electronApi = window.electron;
        if (!electronApi?.onBiliLiveDanmu || !electronApi?.onBiliLiveStatus || !electronApi?.onBiliLiveLog) {
            return;
        }
        const unsubscribeDanmu = electronApi.onBiliLiveDanmu(handleDanmu);
        const unsubscribeStatus = electronApi.onBiliLiveStatus(({ status: nextStatus, detail: nextDetail }) => {
            const typedStatus = nextStatus as BiliLiveStatus;
            setStatus(typedStatus);
            setDetail(nextDetail);
            setBiliLiveStatus({ status: typedStatus, detail: nextDetail });
        });
        const unsubscribeLog = electronApi.onBiliLiveLog(({ message }) => {
            // eslint-disable-next-line no-console
            console.log('[BiliLive]', message);
        });
        return () => {
            unsubscribeDanmu();
            unsubscribeStatus();
            unsubscribeLog();
        };
    }, [handleDanmu]);

    // Ensure the main-process controller is stopped when the app unmounts.
    useEffect(() => {
        return () => {
            void window.electron?.biliLiveStop?.();
        };
    }, []);

    // Start / stop the main-process danmaku controller based on config.
    // The start is debounced so editing the room id / SESSDATA fields doesn't
    // tear down and reconnect the WebSocket on every keystroke.
    useEffect(() => {
        const electronApi = window.electron;

        if (!isElectron || !electronApi?.biliLiveStart) {
            if (config.enabled) {
                setStatus('unavailable');
                setBiliLiveStatus({ status: 'unavailable' });
            } else {
                setStatus('idle');
                setBiliLiveStatus({ status: 'idle', lastRequest: null });
            }
            return;
        }

        if (!config.enabled || !config.roomId.trim()) {
            setStatus('idle');
            setDetail(undefined);
            requestQueueRef.current = [];
            requestOwnersBySongKeyRef.current.clear();
            setBiliLiveStatus({ status: 'idle', detail: undefined, lastRequest: null, requestQueue: [] });
            void electronApi.biliLiveStop();
            return;
        }

        setStatus('connecting');
        setBiliLiveStatus({ status: 'connecting' });
        const startTimer = window.setTimeout(() => {
            void electronApi.biliLiveStart({
                roomId: config.roomId.trim(),
                sessdata: config.sessdata.trim() || undefined,
            });
        }, 600);

        return () => {
            window.clearTimeout(startTimer);
        };
    }, [isElectron, config.enabled, config.roomId, config.sessdata]);

    return { status, detail, lastRequest };
};
