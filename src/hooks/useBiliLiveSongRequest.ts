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
import { getOnlineMusicProvider } from '../services/onlineMusic/providerRegistry';
import { isSongUnavailable } from '../services/onlineMusic/songAvailability';
import {
    extractSongKeyword,
    getBiliLiveConfig,
    setBiliLiveStatus,
    subscribeBiliLiveConfig,
    type BiliLiveConfig,
    type BiliLiveLastRequest,
    type BiliLiveStatus,
} from '../services/biliLive/biliLiveConfig';

// src/hooks/useBiliLiveSongRequest.ts

type Translate = (key: string, options?: Record<string, unknown>) => string;

type UseBiliLiveSongRequestParams = {
    isElectron: boolean;
    addOnlineSongToQueue: (song: SongResult) => void;
    playSongNow: (song: SongResult) => void;
    setStatusMessage: (message: StatusMessage | null) => void;
    t: Translate;
    currentSong: SongResult | null;
    playerState: PlayerState;
};

type UseBiliLiveSongRequestResult = {
    status: BiliLiveStatus;
    detail: string | undefined;
    lastRequest: BiliLiveLastRequest | null;
};

export const useBiliLiveSongRequest = ({
    isElectron,
    addOnlineSongToQueue,
    playSongNow,
    setStatusMessage,
    t,
    currentSong,
    playerState,
}: UseBiliLiveSongRequestParams): UseBiliLiveSongRequestResult => {
    const [config, setConfig] = useState<BiliLiveConfig>(() => getBiliLiveConfig());
    const [status, setStatus] = useState<BiliLiveStatus>('idle');
    const [detail, setDetail] = useState<string | undefined>(undefined);
    const [lastRequest, setLastRequest] = useState<BiliLiveLastRequest | null>(null);

    // Latest callbacks + search config, read inside the danmaku handler without
    // re-subscribing / restarting the connection.
    const addOnlineSongToQueueRef = useRef(addOnlineSongToQueue);
    const playSongNowRef = useRef(playSongNow);
    const setStatusMessageRef = useRef(setStatusMessage);
    const searchConfigRef = useRef<BiliLiveConfig>(config);
    const currentSongRef = useRef<SongResult | null>(currentSong);
    const playerStateRef = useRef<PlayerState>(playerState);
    const dedupeRef = useRef<Map<string, number>>(new Map());
    const inFlightRef = useRef<Set<string>>(new Set());

    addOnlineSongToQueueRef.current = addOnlineSongToQueue;
    playSongNowRef.current = playSongNow;
    setStatusMessageRef.current = setStatusMessage;
    searchConfigRef.current = config;
    currentSongRef.current = currentSong;
    playerStateRef.current = playerState;

    // Subscribe to config changes from the settings UI.
    useEffect(() => subscribeBiliLiveConfig(setConfig), []);

    const flashStatus = useCallback((message: StatusMessage | null) => {
        setStatusMessageRef.current(message);
    }, []);

    const resolveSongRequest = useCallback(async (keyword: string, uname: string) => {
        const cfg = searchConfigRef.current;
        const commitLastRequest = (lr: BiliLiveLastRequest) => {
            setLastRequest(lr);
            setBiliLiveStatus({ lastRequest: lr });
        };

        commitLastRequest({ uname, keyword, status: 'searching', ts: Date.now() });
        // eslint-disable-next-line no-console
        console.log('[BiliLiveHook] request', { uname, keyword, provider: cfg.provider });

        let items: SongResult[] = [];
        try {
            const provider = getOnlineMusicProvider(cfg.provider);
            // Search a few extra so we can skip results that are unavailable
            // (VIP / no-copyright) when not logged in.
            const page = await provider?.search?.searchSongs(keyword, Math.max(cfg.limit, 5), 0);
            items = page?.items ?? [];
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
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

        // "Play now" mode plays immediately. "Queue" mode still plays immediately
        // when nothing is currently playing — otherwise a request would sit
        // silently in the queue while the player is idle.
        const isIdle = !currentSongRef.current || playerStateRef.current === PlayerState.IDLE;
        const wantPlayNow = cfg.playMode === 'play' || isIdle;
        // eslint-disable-next-line no-console
        console.log('[BiliLiveHook] picked', song.name, { playNow: wantPlayNow, idle: isIdle });

        if (wantPlayNow) {
            playSongNowRef.current(song);
            commitLastRequest({ uname, keyword, title: song.name, status: 'played', ts: Date.now() });
            flashStatus({ type: 'success', text: t('biliLive.playing', { title: song.name, uname }) });
        } else {
            addOnlineSongToQueueRef.current(song);
            commitLastRequest({ uname, keyword, title: song.name, status: 'queued', ts: Date.now() });
            flashStatus({ type: 'success', text: t('biliLive.queued', { title: song.name, uname }) });
        }
    }, [flashStatus, t]);

    const handleDanmu = useCallback((danmu: { text: string; uname: string; ts: number }) => {
        const cfg = searchConfigRef.current;
        const keyword = extractSongKeyword(danmu.text, cfg.keywords);
        // Record every received danmaku (matched or not) so the settings panel
        // can show whether chat is flowing and whether the command matched.
        setBiliLiveStatus({ lastDanmu: { text: danmu.text, uname: danmu.uname, matched: Boolean(keyword), ts: danmu.ts } });
        if (!keyword) {
            return;
        }
        // eslint-disable-next-line no-console
        console.log('[BiliLiveHook] matched command', { text: danmu.text, uname: danmu.uname, keyword });

        // Debounce: ignore the exact same keyword repeated within the window,
        // and skip while an identical request is already in flight.
        const now = Date.now();
        const lastSeen = dedupeRef.current.get(keyword) ?? 0;
        if (now - lastSeen < cfg.dedupeWindowMs) {
            return;
        }
        if (inFlightRef.current.has(keyword)) {
            return;
        }

        dedupeRef.current.set(keyword, now);
        inFlightRef.current.add(keyword);
        void resolveSongRequest(keyword, danmu.uname).finally(() => {
            inFlightRef.current.delete(keyword);
        });
    }, [resolveSongRequest]);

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
            setBiliLiveStatus({ status: 'idle', detail: undefined, lastRequest: null });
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
