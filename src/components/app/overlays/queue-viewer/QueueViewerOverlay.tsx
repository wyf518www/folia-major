import React, { useMemo, useSyncExternalStore } from 'react';
import type { MotionValue } from 'framer-motion';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SongResult, Theme } from '../../../../types';
import type { QueueViewerLayoutConfig } from '../../../../types/queueViewer';
import { colorWithAlpha } from '../../../visualizer/colorMix';
import { resolveThemeFontStack } from '../../../../utils/fontStacks';
import {
    getBiliLiveConfigSnapshot,
    getBiliLiveStatusSnapshot,
    getQueueViewerLayoutConfig,
    subscribeBiliLiveConfig,
    subscribeBiliLiveStatus,
} from '../../../../services/biliLive/biliLiveConfig';
import QueueViewerList, { type QueueViewerPalette } from './QueueViewerList';
import NowPlayingViewerCard from './NowPlayingViewerCard';
import { buildQueueViewerEntries, getQueueViewerRequester, type QueueViewerRequestItem } from './queueViewerModel';

// src/components/app/overlays/queue-viewer/QueueViewerOverlay.tsx

export type QueueViewerOverlayProps = {
    currentSong: SongResult | null;
    playQueue: SongResult[];
    currentTime: MotionValue<number>;
    duration: number;
    theme: Theme;
    isDaylight: boolean;
    requestQueue?: QueueViewerRequestItem[];
    layoutConfig?: QueueViewerLayoutConfig;
    onClose?: () => void;
};

const QueueViewerOverlay: React.FC<QueueViewerOverlayProps> = ({
    currentSong,
    playQueue,
    currentTime,
    duration,
    theme,
    isDaylight,
    requestQueue,
    layoutConfig,
    onClose,
}) => {
    const { t } = useTranslation();
    const biliLiveStatus = useSyncExternalStore(
        subscribeBiliLiveStatus,
        getBiliLiveStatusSnapshot,
        getBiliLiveStatusSnapshot,
    );
    const storedBiliLiveConfig = useSyncExternalStore(
        subscribeBiliLiveConfig,
        getBiliLiveConfigSnapshot,
        getBiliLiveConfigSnapshot,
    );
    const effectiveLayout = layoutConfig ?? getQueueViewerLayoutConfig(storedBiliLiveConfig);
    const requesterFallback = t('queueViewer.requesterFallback');
    const effectiveRequestQueue = requestQueue ?? biliLiveStatus.requestQueue;
    const entries = useMemo(() => buildQueueViewerEntries({
        currentSong,
        playQueue,
        requestQueue: effectiveRequestQueue,
        requesterFallback,
    }), [currentSong, effectiveRequestQueue, playQueue, requesterFallback]);
    const requester = getQueueViewerRequester(currentSong, effectiveRequestQueue, requesterFallback);
    const palette = useMemo<QueueViewerPalette>(() => ({
        surface: colorWithAlpha(theme.backgroundColor, isDaylight ? 0.72 : 0.64),
        surfaceStrong: colorWithAlpha(theme.backgroundColor, isDaylight ? 0.9 : 0.82),
        border: colorWithAlpha(theme.accentColor, isDaylight ? 0.28 : 0.36),
        text: theme.primaryColor,
        mutedText: theme.secondaryColor,
        accent: theme.accentColor,
        accentSoft: colorWithAlpha(theme.accentColor, isDaylight ? 0.14 : 0.2),
        shadow: `0 24px 80px ${colorWithAlpha(theme.backgroundColor, 0.42)}`,
    }), [isDaylight, theme]);

    return (
        <div
            className="pointer-events-none fixed inset-0 z-[120]"
            data-testid="queue-viewer-overlay"
            style={{ color: palette.text, fontFamily: resolveThemeFontStack(theme) }}
        >
            {effectiveLayout.showQueueList && (
                <div
                    className="absolute left-4 top-[max(5.5rem,11vh)] sm:left-6"
                    style={{
                        width: `min(${effectiveLayout.queueListWidth}px, calc(100vw - 2rem))`,
                    }}
                >
                    <QueueViewerList
                        entries={entries}
                        palette={palette}
                        title={t('queueViewer.queueTitle')}
                        countLabel={effectiveRequestQueue.length > 0
                            ? t('queueViewer.queueCount', { count: entries.length })
                            : t('queueViewer.noRequests')}
                        emptyText={t('queueViewer.emptyQueue')}
                        playingBadge={t('queueViewer.playingBadge')}
                        maxHeight={`min(${effectiveLayout.queueListHeight}px, calc(100vh - max(7rem, 14vh)))`}
                    />
                </div>
            )}

            {effectiveLayout.showNowPlayingCard && (
                <div
                    className="absolute bottom-6 right-4 sm:right-6"
                    style={{
                        width: `min(${effectiveLayout.nowPlayingCardWidth}px, calc(100vw - 2rem))`,
                        height: `min(${effectiveLayout.nowPlayingCardHeight}px, calc(100vh - 3rem))`,
                    }}
                >
                    <NowPlayingViewerCard
                        currentSong={currentSong}
                        currentTime={currentTime}
                        duration={duration}
                        requester={requester}
                        palette={palette}
                        nowPlayingText={t('queueViewer.nowPlaying')}
                        noTrackText={t('queueViewer.noTrack')}
                    />
                </div>
            )}

            {onClose && (
                <button
                    type="button"
                    onClick={onClose}
                    className="pointer-events-auto absolute right-4 top-[max(4.5rem,8vh)] grid h-10 w-10 place-items-center rounded-full border backdrop-blur-xl transition-transform hover:scale-105 active:scale-95 sm:right-6"
                    style={{ background: palette.surfaceStrong, borderColor: palette.border, color: palette.text, boxShadow: palette.shadow }}
                    aria-label={t('queueViewer.close')}
                    title={t('queueViewer.close')}
                >
                    <X size={18} />
                </button>
            )}
        </div>
    );
};

export default QueueViewerOverlay;
