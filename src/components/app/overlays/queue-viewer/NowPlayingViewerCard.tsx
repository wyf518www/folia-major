import React from 'react';
import { motion, useTransform, type MotionValue } from 'framer-motion';
import { Disc3, Music2, UserRound } from 'lucide-react';
import type { SongResult } from '../../../../types';
import { getProviderSongMetadata } from '../../../../services/onlineMusic/songMetadata';
import { formatViewerTime } from './queueViewerModel';
import { useQueueViewerClock } from './useQueueViewerClock';
import type { QueueViewerPalette } from './QueueViewerList';

// src/components/app/overlays/queue-viewer/NowPlayingViewerCard.tsx

type NowPlayingViewerCardProps = {
    currentSong: SongResult | null;
    currentTime: MotionValue<number>;
    duration: number;
    requester: string;
    palette: QueueViewerPalette;
    nowPlayingText: string;
    noTrackText: string;
};

const NowPlayingViewerCard: React.FC<NowPlayingViewerCardProps> = ({
    currentSong,
    currentTime,
    duration,
    requester,
    palette,
    nowPlayingText,
    noTrackText,
}) => {
    const currentSecond = useQueueViewerClock(currentTime);
    const progress = useTransform(currentTime, [0, Math.max(duration, 1)], [0, 1], { clamp: true });
    const metadata = getProviderSongMetadata(currentSong);
    const artist = metadata.artists.map(item => item.name).filter(Boolean).join(', ');
    const album = metadata.album?.name || '';
    const coverUrl = metadata.coverUrl;

    return (
        <section
            className="relative h-full overflow-hidden rounded-[30px] border p-3 backdrop-blur-2xl"
            style={{
                background: palette.surfaceStrong,
                borderColor: palette.border,
                boxShadow: palette.shadow,
            }}
        >
            {coverUrl && (
                <div
                    className="absolute inset-0 scale-110 bg-cover bg-center opacity-[0.12] blur-2xl"
                    style={{ backgroundImage: `url("${coverUrl}")` }}
                />
            )}
            <div className="relative flex items-center gap-4">
                <div className="grid h-24 w-24 shrink-0 place-items-center overflow-hidden rounded-[22px] border" style={{ borderColor: palette.border, background: palette.accentSoft }}>
                    {coverUrl ? (
                        <img src={coverUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                        <Music2 size={32} style={{ color: palette.accent }} />
                    )}
                </div>

                <div className="min-w-0 flex-1 py-1">
                    <div className="mb-2 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.18em]" style={{ color: palette.accent }}>
                        <Disc3 size={15} className={currentSong ? 'animate-spin' : ''} style={{ animationDuration: '5s' }} />
                        {nowPlayingText}
                    </div>
                    <h2 className="truncate text-2xl font-semibold" style={{ color: palette.text }}>{currentSong?.name || noTrackText}</h2>
                    <p className="mt-1 truncate text-base" style={{ color: palette.mutedText }}>{[artist, album].filter(Boolean).join(' · ') || noTrackText}</p>
                    {currentSong && (
                        <div className="mt-3 flex items-center gap-1.5 text-sm" style={{ color: palette.text }}>
                            <UserRound size={15} />
                            <span className="truncate">{requester}</span>
                        </div>
                    )}
                </div>
            </div>

            <div className="relative mt-4 flex items-center gap-3 text-[13px] tabular-nums" style={{ color: palette.mutedText }}>
                <span className="w-9 text-right">{formatViewerTime(currentSecond)}</span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full" style={{ background: palette.accentSoft }}>
                    <motion.div className="h-full origin-left rounded-full" style={{ background: palette.accent, scaleX: progress }} />
                </div>
                <span className="w-9">{formatViewerTime(duration)}</span>
            </div>
        </section>
    );
};

export default NowPlayingViewerCard;
