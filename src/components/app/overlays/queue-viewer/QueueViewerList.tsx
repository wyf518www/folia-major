import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import { ListMusic, Radio } from 'lucide-react';
import type { QueueViewerEntry } from './queueViewerModel';
import QueueViewerEntryRow from './QueueViewerEntryRow';
import {
    getQueueViewerAutoScrollDuration,
    QUEUE_VIEWER_SCROLL_GAP_PX,
    useQueueViewerAutoScroll,
} from './useQueueViewerAutoScroll';

// src/components/app/overlays/queue-viewer/QueueViewerList.tsx

export type QueueViewerPalette = {
    surface: string;
    surfaceStrong: string;
    border: string;
    text: string;
    mutedText: string;
    accent: string;
    accentSoft: string;
    shadow: string;
};

type QueueViewerListProps = {
    entries: QueueViewerEntry[];
    palette: QueueViewerPalette;
    title: string;
    countLabel: string;
    emptyText: string;
    playingBadge: string;
    maxHeight: string;
};

const QueueViewerList: React.FC<QueueViewerListProps> = ({
    entries,
    palette,
    title,
    countLabel,
    emptyText,
    playingBadge,
    maxHeight,
}) => {
    const firstEntry = entries[0]!;
    const scrollingEntries = useMemo(() => entries.slice(1), [entries]);
    const measurementKey = useMemo(
        () => `${maxHeight}:${scrollingEntries.map(entry => `${entry.key}:${entry.requester}`).join('|')}`,
        [maxHeight, scrollingEntries],
    );
    const { viewportRef, contentRef, shouldScroll, distance } = useQueueViewerAutoScroll(measurementKey);
    const scrollDuration = getQueueViewerAutoScrollDuration(distance);

    const renderScrollingEntries = (duplicate = false) => (
        <ol
            ref={duplicate ? undefined : contentRef}
            start={2}
            className="space-y-2"
            aria-hidden={duplicate || undefined}
        >
            {scrollingEntries.map((entry, index) => (
                <QueueViewerEntryRow
                    key={`${duplicate ? 'duplicate:' : ''}${entry.key}:${entry.requester}`}
                    entry={entry}
                    position={index + 2}
                    palette={palette}
                    playingBadge={playingBadge}
                    emphasized={entry.isPlaying}
                />
            ))}
        </ol>
    );

    return (
        <section
            className="flex flex-col overflow-hidden rounded-[28px] border p-3 backdrop-blur-2xl"
            data-testid="queue-viewer-list"
            style={{
                maxHeight,
                background: palette.surface,
                borderColor: palette.border,
                boxShadow: palette.shadow,
            }}
        >
            <header className="flex shrink-0 items-center justify-between gap-3 px-2 pb-3 pt-1">
                <div className="flex min-w-0 items-center gap-2.5">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-2xl" style={{ background: palette.accentSoft }}>
                        <ListMusic size={18} style={{ color: palette.accent }} />
                    </span>
                    <div className="min-w-0">
                        <h2 className="truncate text-sm font-semibold tracking-[0.08em]" style={{ color: palette.text }}>{title}</h2>
                        <p className="text-[11px]" style={{ color: palette.mutedText }}>{countLabel}</p>
                    </div>
                </div>
                <Radio size={16} className="shrink-0 animate-pulse" style={{ color: palette.accent }} />
            </header>

            {entries.length === 0 ? (
                <div className="grid min-h-28 place-items-center rounded-[20px] border border-dashed px-5 text-center text-sm" style={{ borderColor: palette.border, color: palette.mutedText }}>
                    {emptyText}
                </div>
            ) : (
                <div className="flex min-h-0 flex-1 flex-col gap-2">
                    <ol className="shrink-0">
                        <QueueViewerEntryRow
                            entry={firstEntry}
                            position={1}
                            palette={palette}
                            playingBadge={playingBadge}
                            emphasized
                        />
                    </ol>
                    {scrollingEntries.length > 0 && (
                        <div
                            ref={viewportRef}
                            className="min-h-0 flex-1 overflow-hidden"
                            data-auto-scroll={shouldScroll ? 'true' : 'false'}
                        >
                            <motion.div
                                animate={shouldScroll ? { y: [0, -distance] } : { y: 0 }}
                                transition={shouldScroll ? {
                                    duration: scrollDuration,
                                    ease: 'linear',
                                    repeat: Infinity,
                                } : { duration: 0 }}
                            >
                                {renderScrollingEntries()}
                                {shouldScroll && (
                                    <div style={{ marginTop: QUEUE_VIEWER_SCROLL_GAP_PX }}>
                                        {renderScrollingEntries(true)}
                                    </div>
                                )}
                            </motion.div>
                        </div>
                    )}
                </div>
            )}
        </section>
    );
};

export default QueueViewerList;
