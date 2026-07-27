// src/services/biliLive/biliLiveConfig.ts
//
// Configuration + persistence for the Bilibili live 点歌 (song request) feature.
// Backed by localStorage (same trust boundary as Folia's other local settings)
// with a tiny pub/sub so the live hook reacts instantly when the settings UI
// changes a field.

export type BiliLiveProvider = 'netease' | 'kugou';
export type BiliLivePlayMode = 'queue' | 'play';

export interface BiliLiveConfig {
    enabled: boolean;
    roomId: string;
    sessdata: string;
    /** Comma-separated command prefixes, e.g. "点歌,song,点一首". */
    keywords: string;
    provider: BiliLiveProvider;
    playMode: BiliLivePlayMode;
    /** How many search results to request (the first playable one is used). */
    limit: number;
    /** Ignore an identical song keyword repeated within this window. */
    dedupeWindowMs: number;
}

export const DEFAULT_BILI_LIVE_CONFIG: BiliLiveConfig = {
    enabled: false,
    roomId: '',
    sessdata: '',
    keywords: '点歌,song,点一首',
    provider: 'netease',
    playMode: 'play',
    limit: 5,
    dedupeWindowMs: 8000,
};

const STORAGE_PREFIX = 'folia_bililive_';
const KEYS: Record<keyof BiliLiveConfig, string> = {
    enabled: STORAGE_PREFIX + 'enabled',
    roomId: STORAGE_PREFIX + 'room_id',
    sessdata: STORAGE_PREFIX + 'sessdata',
    keywords: STORAGE_PREFIX + 'keywords',
    provider: STORAGE_PREFIX + 'provider',
    playMode: STORAGE_PREFIX + 'play_mode',
    limit: STORAGE_PREFIX + 'limit',
    dedupeWindowMs: STORAGE_PREFIX + 'dedupe_window_ms',
};

const isBrowser = typeof window !== 'undefined';

const readString = (key: string, fallback: string): string =>
    (isBrowser && localStorage.getItem(key)) || fallback;

const readNumber = (key: string, fallback: number): number => {
    if (!isBrowser) return fallback;
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
};

const readBoolean = (key: string, fallback: boolean): boolean => {
    if (!isBrowser) return fallback;
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : raw === 'true';
};

export const getBiliLiveConfig = (): BiliLiveConfig => ({
    enabled: readBoolean(KEYS.enabled, DEFAULT_BILI_LIVE_CONFIG.enabled),
    roomId: readString(KEYS.roomId, DEFAULT_BILI_LIVE_CONFIG.roomId),
    sessdata: readString(KEYS.sessdata, DEFAULT_BILI_LIVE_CONFIG.sessdata),
    keywords: readString(KEYS.keywords, DEFAULT_BILI_LIVE_CONFIG.keywords),
    provider: (readString(KEYS.provider, DEFAULT_BILI_LIVE_CONFIG.provider) as BiliLiveProvider) || DEFAULT_BILI_LIVE_CONFIG.provider,
    playMode: (readString(KEYS.playMode, DEFAULT_BILI_LIVE_CONFIG.playMode) as BiliLivePlayMode) || DEFAULT_BILI_LIVE_CONFIG.playMode,
    limit: Math.max(1, readNumber(KEYS.limit, DEFAULT_BILI_LIVE_CONFIG.limit)),
    dedupeWindowMs: Math.max(0, readNumber(KEYS.dedupeWindowMs, DEFAULT_BILI_LIVE_CONFIG.dedupeWindowMs)),
});

const writeField = (key: string, value: string | number | boolean): void => {
    if (!isBrowser) return;
    localStorage.setItem(key, String(value));
};

type Listener = (config: BiliLiveConfig) => void;
const listeners = new Set<Listener>();

export const subscribeBiliLiveConfig = (listener: Listener): (() => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

/** Merge partial config into storage and notify subscribers. */
export const setBiliLiveConfig = (partial: Partial<BiliLiveConfig>): BiliLiveConfig => {
    if (partial.enabled !== undefined) writeField(KEYS.enabled, partial.enabled);
    if (partial.roomId !== undefined) writeField(KEYS.roomId, partial.roomId);
    if (partial.sessdata !== undefined) writeField(KEYS.sessdata, partial.sessdata);
    if (partial.keywords !== undefined) writeField(KEYS.keywords, partial.keywords);
    if (partial.provider !== undefined) writeField(KEYS.provider, partial.provider);
    if (partial.playMode !== undefined) writeField(KEYS.playMode, partial.playMode);
    if (partial.limit !== undefined) writeField(KEYS.limit, Math.max(1, Math.floor(partial.limit)));
    if (partial.dedupeWindowMs !== undefined) writeField(KEYS.dedupeWindowMs, Math.max(0, Math.floor(partial.dedupeWindowMs)));

    const next = getBiliLiveConfig();
    listeners.forEach((listener) => {
        try {
            listener(next);
        } catch {
            // ignore listener errors
        }
    });
    return next;
};

/**
 * Extract the song keyword from a danmaku message given the configured command
 * prefixes. Returns null when the message is not a song request.
 */
export const extractSongKeyword = (text: string, keywordsCsv: string): string | null => {
    const trimmed = text.trim();
    if (!trimmed) return null;
    const keywords = keywordsCsv
        .split(',')
        .map((kw) => kw.trim())
        .filter(Boolean);
    for (const keyword of keywords) {
        if (trimmed.startsWith(keyword)) {
            const remainder = trimmed.slice(keyword.length).trim();
            if (remainder) {
                return remainder;
            }
        }
    }
    return null;
};

// ---------------------------------------------------------------------------
// Live status store — a tiny external store (consumed via useSyncExternalStore)
// so the settings panel can show the connection state and the last request
// without prop-drilling from the hook that owns the WebSocket.
// ---------------------------------------------------------------------------

export type BiliLiveStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error' | 'unavailable';

export interface BiliLiveLastRequest {
    uname: string;
    keyword: string;
    title?: string;
    status: 'searching' | 'queued' | 'played' | 'notFound' | 'error';
    ts: number;
}

export interface BiliLiveLastDanmu {
    text: string;
    uname: string;
    matched: boolean;
    ts: number;
}

export interface BiliLiveStatusSnapshot {
    status: BiliLiveStatus;
    detail?: string;
    lastRequest: BiliLiveLastRequest | null;
    lastDanmu: BiliLiveLastDanmu | null;
}

let statusSnapshot: BiliLiveStatusSnapshot = { status: 'idle', lastRequest: null, lastDanmu: null };
const statusListeners = new Set<() => void>();

export const getBiliLiveStatusSnapshot = (): BiliLiveStatusSnapshot => statusSnapshot;

export const subscribeBiliLiveStatus = (listener: () => void): (() => void) => {
    statusListeners.add(listener);
    return () => {
        statusListeners.delete(listener);
    };
};

const notifyStatusListeners = (): void => {
    statusListeners.forEach((listener) => {
        try {
            listener();
        } catch {
            // ignore
        }
    });
};

export const setBiliLiveStatus = (partial: Partial<BiliLiveStatusSnapshot>): void => {
    statusSnapshot = { ...statusSnapshot, ...partial };
    notifyStatusListeners();
};

