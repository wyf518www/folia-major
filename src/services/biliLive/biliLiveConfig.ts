import type { SongResult } from '../../types';
import type { QueueViewerLayoutConfig, QueueViewerScrollMode } from '../../types/queueViewer';

// src/services/biliLive/biliLiveConfig.ts
//
// Configuration + persistence for the Bilibili live 点歌 (song request) feature.
// Backed by localStorage (same trust boundary as Folia's other local settings)
// with a tiny pub/sub so the live hook reacts instantly when the settings UI
// changes a field.

export type BiliLiveProvider = 'netease' | 'kugou';
export type BiliLivePlayMode = 'queue' | 'play';

export type BiliLiveProviderSetting = {
    id: BiliLiveProvider;
    enabled: boolean;
    priority: number;
};

export type QueueViewerDimensionKey = 'queueListWidth' | 'queueListHeight' | 'nowPlayingCardWidth' | 'nowPlayingCardHeight';

export const normalizeQueueViewerDimension = (key: QueueViewerDimensionKey, value: number): number => {
    const ranges: Record<QueueViewerDimensionKey, [number, number]> = {
        queueListWidth: [280, 900],
        queueListHeight: [220, 900],
        nowPlayingCardWidth: [320, 1000],
        nowPlayingCardHeight: [132, 400],
    };
    const [min, max] = ranges[key];
    return Math.min(max, Math.max(min, Math.floor(value)));
};

export const normalizeQueueViewerPosition = (value: number): number => (
    Math.min(100, Math.max(0, Math.floor(value)))
);

export const normalizeQueueViewerScrollSpeed = (value: number): number => (
    Math.min(120, Math.max(5, Math.floor(value)))
);

export const normalizeQueueViewerScrollMode = (value: unknown): QueueViewerScrollMode => (
    value === 'ping-pong' ? 'ping-pong' : 'loop'
);

export interface BiliLiveConfig extends QueueViewerLayoutConfig {
    enabled: boolean;
    roomId: string;
    sessdata: string;
    /** Comma-separated command prefixes, e.g. "点歌,song,点一首". */
    keywords: string;
    provider: BiliLiveProvider;
    providerSettings: BiliLiveProviderSetting[];
    playMode: BiliLivePlayMode;
    /** How many search results to request (the first playable one is used). */
    limit: number;
    /** Ignore an identical song keyword repeated within this window. */
    dedupeWindowMs: number;
    allowRegularUsers: boolean;
    allowGuards: boolean;
    allowAdmins: boolean;
    requiredMedalName: string;
    requiredMedalLevel: number;
    maxQueueSize: number;
    maxRequestsPerUser: number;
    /** Per-user request cooldown in seconds. -1 disables cooldown. */
    cooldownSeconds: number;
    /** Immediately replace an idle-playlist song with the first viewer request. */
    skipIdlePlaylist: boolean;
}

export const DEFAULT_BILI_LIVE_CONFIG: BiliLiveConfig = {
    enabled: false,
    roomId: '',
    sessdata: '',
    keywords: '点歌',
    provider: 'netease',
    providerSettings: [
        { id: 'netease', enabled: true, priority: 1 },
        { id: 'kugou', enabled: false, priority: 2 },
    ],
    playMode: 'play',
    limit: 5,
    dedupeWindowMs: 8000,
    allowRegularUsers: true,
    allowGuards: true,
    allowAdmins: true,
    requiredMedalName: '',
    requiredMedalLevel: 0,
    maxQueueSize: 20,
    maxRequestsPerUser: 2,
    cooldownSeconds: -1,
    skipIdlePlaylist: true,
    showQueueList: true,
    showQueueListHeader: true,
    queueListMirrored: false,
    queueListScrollMode: 'loop',
    queueListScrollSpeed: 18,
    queueListWidth: 432,
    queueListHeight: 560,
    queueListPositionX: 2,
    queueListPositionY: 12,
    showNowPlayingCard: true,
    nowPlayingCardWidth: 608,
    nowPlayingCardHeight: 168,
    nowPlayingCardPositionX: 98,
    nowPlayingCardPositionY: 97,
};

const STORAGE_PREFIX = 'folia_bililive_';
const KEYS: Record<keyof BiliLiveConfig, string> = {
    enabled: STORAGE_PREFIX + 'enabled',
    roomId: STORAGE_PREFIX + 'room_id',
    sessdata: STORAGE_PREFIX + 'sessdata',
    keywords: STORAGE_PREFIX + 'keywords',
    provider: STORAGE_PREFIX + 'provider',
    providerSettings: STORAGE_PREFIX + 'provider_settings',
    playMode: STORAGE_PREFIX + 'play_mode',
    limit: STORAGE_PREFIX + 'limit',
    dedupeWindowMs: STORAGE_PREFIX + 'dedupe_window_ms',
    allowRegularUsers: STORAGE_PREFIX + 'allow_regular_users',
    allowGuards: STORAGE_PREFIX + 'allow_guards',
    allowAdmins: STORAGE_PREFIX + 'allow_admins',
    requiredMedalName: STORAGE_PREFIX + 'required_medal_name',
    requiredMedalLevel: STORAGE_PREFIX + 'required_medal_level',
    maxQueueSize: STORAGE_PREFIX + 'max_queue_size',
    maxRequestsPerUser: STORAGE_PREFIX + 'max_requests_per_user',
    cooldownSeconds: STORAGE_PREFIX + 'cooldown_seconds',
    skipIdlePlaylist: STORAGE_PREFIX + 'skip_idle_playlist',
    showQueueList: STORAGE_PREFIX + 'show_queue_list',
    showQueueListHeader: STORAGE_PREFIX + 'show_queue_list_header',
    queueListMirrored: STORAGE_PREFIX + 'queue_list_mirrored',
    queueListScrollMode: STORAGE_PREFIX + 'queue_list_scroll_mode',
    queueListScrollSpeed: STORAGE_PREFIX + 'queue_list_scroll_speed',
    queueListWidth: STORAGE_PREFIX + 'queue_list_width',
    queueListHeight: STORAGE_PREFIX + 'queue_list_height',
    queueListPositionX: STORAGE_PREFIX + 'queue_list_position_x',
    queueListPositionY: STORAGE_PREFIX + 'queue_list_position_y',
    showNowPlayingCard: STORAGE_PREFIX + 'show_now_playing_card',
    nowPlayingCardWidth: STORAGE_PREFIX + 'now_playing_card_width',
    nowPlayingCardHeight: STORAGE_PREFIX + 'now_playing_card_height',
    nowPlayingCardPositionX: STORAGE_PREFIX + 'now_playing_card_position_x',
    nowPlayingCardPositionY: STORAGE_PREFIX + 'now_playing_card_position_y',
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

const normalizeProviderSettings = (
    value: unknown,
    legacyProvider: BiliLiveProvider,
): BiliLiveProviderSetting[] => {
    const source = Array.isArray(value) ? value : [];
    return (['netease', 'kugou'] as BiliLiveProvider[]).map((id, index) => {
        const entry = source.find((candidate): candidate is Partial<BiliLiveProviderSetting> => (
            Boolean(candidate) && typeof candidate === 'object' && (candidate as { id?: unknown }).id === id
        ));
        return {
            id,
            enabled: typeof entry?.enabled === 'boolean' ? entry.enabled : id === legacyProvider,
            priority: Number.isFinite(Number(entry?.priority))
                ? Math.max(1, Math.floor(Number(entry?.priority)))
                : index + 1,
        };
    });
};

const readProviderSettings = (legacyProvider: BiliLiveProvider): BiliLiveProviderSetting[] => {
    if (!isBrowser) return DEFAULT_BILI_LIVE_CONFIG.providerSettings;
    const raw = localStorage.getItem(KEYS.providerSettings);
    if (!raw) return normalizeProviderSettings(undefined, legacyProvider);
    try {
        return normalizeProviderSettings(JSON.parse(raw), legacyProvider);
    } catch {
        return normalizeProviderSettings(undefined, legacyProvider);
    }
};

export const getBiliLiveConfig = (): BiliLiveConfig => {
    const provider = (readString(KEYS.provider, DEFAULT_BILI_LIVE_CONFIG.provider) as BiliLiveProvider)
        || DEFAULT_BILI_LIVE_CONFIG.provider;
    return {
        enabled: readBoolean(KEYS.enabled, DEFAULT_BILI_LIVE_CONFIG.enabled),
        roomId: readString(KEYS.roomId, DEFAULT_BILI_LIVE_CONFIG.roomId),
        sessdata: readString(KEYS.sessdata, DEFAULT_BILI_LIVE_CONFIG.sessdata),
        keywords: readString(KEYS.keywords, DEFAULT_BILI_LIVE_CONFIG.keywords),
        provider,
        providerSettings: readProviderSettings(provider),
        playMode: (readString(KEYS.playMode, DEFAULT_BILI_LIVE_CONFIG.playMode) as BiliLivePlayMode) || DEFAULT_BILI_LIVE_CONFIG.playMode,
        limit: Math.max(1, readNumber(KEYS.limit, DEFAULT_BILI_LIVE_CONFIG.limit)),
        dedupeWindowMs: Math.max(0, readNumber(KEYS.dedupeWindowMs, DEFAULT_BILI_LIVE_CONFIG.dedupeWindowMs)),
        allowRegularUsers: readBoolean(KEYS.allowRegularUsers, DEFAULT_BILI_LIVE_CONFIG.allowRegularUsers),
        allowGuards: readBoolean(KEYS.allowGuards, DEFAULT_BILI_LIVE_CONFIG.allowGuards),
        allowAdmins: readBoolean(KEYS.allowAdmins, DEFAULT_BILI_LIVE_CONFIG.allowAdmins),
        requiredMedalName: readString(KEYS.requiredMedalName, DEFAULT_BILI_LIVE_CONFIG.requiredMedalName),
        requiredMedalLevel: Math.max(0, Math.floor(readNumber(KEYS.requiredMedalLevel, DEFAULT_BILI_LIVE_CONFIG.requiredMedalLevel))),
        maxQueueSize: Math.max(1, Math.floor(readNumber(KEYS.maxQueueSize, DEFAULT_BILI_LIVE_CONFIG.maxQueueSize))),
        maxRequestsPerUser: Math.max(1, Math.floor(readNumber(KEYS.maxRequestsPerUser, DEFAULT_BILI_LIVE_CONFIG.maxRequestsPerUser))),
        cooldownSeconds: Math.max(-1, Math.floor(readNumber(KEYS.cooldownSeconds, DEFAULT_BILI_LIVE_CONFIG.cooldownSeconds))),
        skipIdlePlaylist: readBoolean(KEYS.skipIdlePlaylist, DEFAULT_BILI_LIVE_CONFIG.skipIdlePlaylist),
        showQueueList: readBoolean(KEYS.showQueueList, DEFAULT_BILI_LIVE_CONFIG.showQueueList),
        showQueueListHeader: readBoolean(KEYS.showQueueListHeader, DEFAULT_BILI_LIVE_CONFIG.showQueueListHeader),
        queueListMirrored: readBoolean(KEYS.queueListMirrored, DEFAULT_BILI_LIVE_CONFIG.queueListMirrored),
        queueListScrollMode: normalizeQueueViewerScrollMode(readString(KEYS.queueListScrollMode, DEFAULT_BILI_LIVE_CONFIG.queueListScrollMode)),
        queueListScrollSpeed: normalizeQueueViewerScrollSpeed(readNumber(KEYS.queueListScrollSpeed, DEFAULT_BILI_LIVE_CONFIG.queueListScrollSpeed)),
        queueListWidth: normalizeQueueViewerDimension('queueListWidth', readNumber(KEYS.queueListWidth, DEFAULT_BILI_LIVE_CONFIG.queueListWidth)),
        queueListHeight: normalizeQueueViewerDimension('queueListHeight', readNumber(KEYS.queueListHeight, DEFAULT_BILI_LIVE_CONFIG.queueListHeight)),
        queueListPositionX: normalizeQueueViewerPosition(readNumber(KEYS.queueListPositionX, DEFAULT_BILI_LIVE_CONFIG.queueListPositionX)),
        queueListPositionY: normalizeQueueViewerPosition(readNumber(KEYS.queueListPositionY, DEFAULT_BILI_LIVE_CONFIG.queueListPositionY)),
        showNowPlayingCard: readBoolean(KEYS.showNowPlayingCard, DEFAULT_BILI_LIVE_CONFIG.showNowPlayingCard),
        nowPlayingCardWidth: normalizeQueueViewerDimension('nowPlayingCardWidth', readNumber(KEYS.nowPlayingCardWidth, DEFAULT_BILI_LIVE_CONFIG.nowPlayingCardWidth)),
        nowPlayingCardHeight: normalizeQueueViewerDimension('nowPlayingCardHeight', readNumber(KEYS.nowPlayingCardHeight, DEFAULT_BILI_LIVE_CONFIG.nowPlayingCardHeight)),
        nowPlayingCardPositionX: normalizeQueueViewerPosition(readNumber(KEYS.nowPlayingCardPositionX, DEFAULT_BILI_LIVE_CONFIG.nowPlayingCardPositionX)),
        nowPlayingCardPositionY: normalizeQueueViewerPosition(readNumber(KEYS.nowPlayingCardPositionY, DEFAULT_BILI_LIVE_CONFIG.nowPlayingCardPositionY)),
    };
};

let configSnapshot = getBiliLiveConfig();

export const getBiliLiveConfigSnapshot = (): BiliLiveConfig => configSnapshot;

export const getQueueViewerLayoutConfig = (config: BiliLiveConfig): QueueViewerLayoutConfig => ({
    showQueueList: config.showQueueList,
    showQueueListHeader: config.showQueueListHeader,
    queueListMirrored: config.queueListMirrored,
    queueListScrollMode: config.queueListScrollMode,
    queueListScrollSpeed: config.queueListScrollSpeed,
    queueListWidth: config.queueListWidth,
    queueListHeight: config.queueListHeight,
    queueListPositionX: config.queueListPositionX,
    queueListPositionY: config.queueListPositionY,
    showNowPlayingCard: config.showNowPlayingCard,
    nowPlayingCardWidth: config.nowPlayingCardWidth,
    nowPlayingCardHeight: config.nowPlayingCardHeight,
    nowPlayingCardPositionX: config.nowPlayingCardPositionX,
    nowPlayingCardPositionY: config.nowPlayingCardPositionY,
});

/** Returns enabled providers in stable numeric-priority order. */
export const getEnabledBiliLiveProviders = (config: BiliLiveConfig): BiliLiveProvider[] => (
    config.providerSettings
        .filter(setting => setting.enabled)
        .sort((a, b) => a.priority - b.priority)
        .map(setting => setting.id)
);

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
    if (partial.providerSettings !== undefined && isBrowser) {
        localStorage.setItem(KEYS.providerSettings, JSON.stringify(normalizeProviderSettings(partial.providerSettings, partial.provider ?? getBiliLiveConfig().provider)));
    }
    if (partial.playMode !== undefined) writeField(KEYS.playMode, partial.playMode);
    if (partial.limit !== undefined) writeField(KEYS.limit, Math.max(1, Math.floor(partial.limit)));
    if (partial.dedupeWindowMs !== undefined) writeField(KEYS.dedupeWindowMs, Math.max(0, Math.floor(partial.dedupeWindowMs)));
    if (partial.allowRegularUsers !== undefined) writeField(KEYS.allowRegularUsers, partial.allowRegularUsers);
    if (partial.allowGuards !== undefined) writeField(KEYS.allowGuards, partial.allowGuards);
    if (partial.allowAdmins !== undefined) writeField(KEYS.allowAdmins, partial.allowAdmins);
    if (partial.requiredMedalName !== undefined) writeField(KEYS.requiredMedalName, partial.requiredMedalName);
    if (partial.requiredMedalLevel !== undefined) writeField(KEYS.requiredMedalLevel, Math.max(0, Math.floor(partial.requiredMedalLevel)));
    if (partial.maxQueueSize !== undefined) writeField(KEYS.maxQueueSize, Math.max(1, Math.floor(partial.maxQueueSize)));
    if (partial.maxRequestsPerUser !== undefined) writeField(KEYS.maxRequestsPerUser, Math.max(1, Math.floor(partial.maxRequestsPerUser)));
    if (partial.cooldownSeconds !== undefined) writeField(KEYS.cooldownSeconds, Math.max(-1, Math.floor(partial.cooldownSeconds)));
    if (partial.skipIdlePlaylist !== undefined) writeField(KEYS.skipIdlePlaylist, partial.skipIdlePlaylist);
    if (partial.showQueueList !== undefined) writeField(KEYS.showQueueList, partial.showQueueList);
    if (partial.showQueueListHeader !== undefined) writeField(KEYS.showQueueListHeader, partial.showQueueListHeader);
    if (partial.queueListMirrored !== undefined) writeField(KEYS.queueListMirrored, partial.queueListMirrored);
    if (partial.queueListScrollMode !== undefined) writeField(KEYS.queueListScrollMode, normalizeQueueViewerScrollMode(partial.queueListScrollMode));
    if (partial.queueListScrollSpeed !== undefined) writeField(KEYS.queueListScrollSpeed, normalizeQueueViewerScrollSpeed(partial.queueListScrollSpeed));
    if (partial.queueListWidth !== undefined) writeField(KEYS.queueListWidth, normalizeQueueViewerDimension('queueListWidth', partial.queueListWidth));
    if (partial.queueListHeight !== undefined) writeField(KEYS.queueListHeight, normalizeQueueViewerDimension('queueListHeight', partial.queueListHeight));
    if (partial.queueListPositionX !== undefined) writeField(KEYS.queueListPositionX, normalizeQueueViewerPosition(partial.queueListPositionX));
    if (partial.queueListPositionY !== undefined) writeField(KEYS.queueListPositionY, normalizeQueueViewerPosition(partial.queueListPositionY));
    if (partial.showNowPlayingCard !== undefined) writeField(KEYS.showNowPlayingCard, partial.showNowPlayingCard);
    if (partial.nowPlayingCardWidth !== undefined) writeField(KEYS.nowPlayingCardWidth, normalizeQueueViewerDimension('nowPlayingCardWidth', partial.nowPlayingCardWidth));
    if (partial.nowPlayingCardHeight !== undefined) writeField(KEYS.nowPlayingCardHeight, normalizeQueueViewerDimension('nowPlayingCardHeight', partial.nowPlayingCardHeight));
    if (partial.nowPlayingCardPositionX !== undefined) writeField(KEYS.nowPlayingCardPositionX, normalizeQueueViewerPosition(partial.nowPlayingCardPositionX));
    if (partial.nowPlayingCardPositionY !== undefined) writeField(KEYS.nowPlayingCardPositionY, normalizeQueueViewerPosition(partial.nowPlayingCardPositionY));

    const next = getBiliLiveConfig();
    configSnapshot = next;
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
    const trimmed = text.trim().replace(/^[/／]\s*/, '');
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

export type BiliLiveDanmuCommand =
    | { type: 'request'; keyword: string }
    | { type: 'cancel' }
    | { type: 'skip' }
    | { type: 'delete'; position: number };

/** Parses song requests and the fixed queue-control commands from one danmaku. */
export const parseBiliLiveDanmuCommand = (text: string, keywordsCsv: string): BiliLiveDanmuCommand | null => {
    const normalized = text.trim().replace(/^[/／]\s*/, '').trim();
    if (normalized === '取消点歌') return { type: 'cancel' };
    if (normalized === '切歌') return { type: 'skip' };
    const deleteMatch = /^删除\s*(\d+)$/.exec(normalized);
    if (deleteMatch) return { type: 'delete', position: Number(deleteMatch[1]) };

    const keyword = extractSongKeyword(text, keywordsCsv);
    return keyword ? { type: 'request', keyword } : null;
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
    status: 'searching' | 'queued' | 'played' | 'notFound' | 'queueFull' | 'userLimit' | 'permissionDenied' | 'cooldown' | 'error';
    ts: number;
}

export interface BiliLiveRequestQueueItem {
    id: string;
    songKey: string;
    song: SongResult;
    uname: string;
    requesterUid?: number;
    keyword: string;
    status: 'playing' | 'queued';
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
    requestQueue: BiliLiveRequestQueueItem[];
}

let statusSnapshot: BiliLiveStatusSnapshot = { status: 'idle', lastRequest: null, lastDanmu: null, requestQueue: [] };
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
