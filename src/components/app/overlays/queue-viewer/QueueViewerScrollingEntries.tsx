import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import type { QueueViewerScrollMode } from '../../../../types/queueViewer';
import type { QueueViewerEntry } from './queueViewerModel';
import type { QueueViewerPalette } from './QueueViewerList';
import QueueViewerEntryRow from './QueueViewerEntryRow';
import {
    getQueueViewerScrollAnimation,
    QUEUE_VIEWER_SCROLL_GAP_PX,
    useQueueViewerAutoScroll,
} from './useQueueViewerAutoScroll';

// src/components/app/overlays/queue-viewer/QueueViewerScrollingEntries.tsx

type QueueViewerScrollingEntriesProps = {
    entries: QueueViewerEntry[];
    palette: QueueViewerPalette;
    playingBadge: string;
    maxHeight: string;
    mirrored: boolean;
    scrollMode: QueueViewerScrollMode;
    scrollSpeed: number;
};

const QueueViewerScrollingEntries: React.FC<QueueViewerScrollingEntriesProps> = ({
    entries,
    palette,
    playingBadge,
    maxHeight,
    mirrored,
    scrollMode,
    scrollSpeed,
}) => {
    const measurementKey = useMemo(
        () => `${maxHeight}:${mirrored}:${entries.map(entry => `${entry.key}:${entry.requester}`).join('|')}`,
        [entries, maxHeight, mirrored],
    );
    const {
        viewportRef,
        contentRef,
        shouldScroll,
        overflowDistance,
        loopDistance,
    } = useQueueViewerAutoScroll(measurementKey);
    const animation = useMemo(() => getQueueViewerScrollAnimation({
        mode: scrollMode,
        mirrored,
        overflowDistance,
        loopDistance,
        speed: scrollSpeed,
    }), [loopDistance, mirrored, overflowDistance, scrollMode, scrollSpeed]);

    const renderEntries = (duplicate = false) => (
        <ol
            ref={duplicate ? undefined : contentRef}
            start={2}
            className={mirrored ? 'flex flex-col-reverse gap-2' : 'space-y-2'}
            aria-hidden={duplicate || undefined}
        >
            {entries.map((entry, index) => (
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
        <div
            ref={viewportRef}
            className="min-h-0 flex-1 overflow-hidden"
            data-auto-scroll={shouldScroll ? 'true' : 'false'}
            data-scroll-mode={scrollMode}
            data-mirrored={mirrored ? 'true' : 'false'}
        >
            <motion.div
                animate={{ y: animation.keyframes }}
                transition={shouldScroll ? {
                    duration: animation.duration,
                    ease: 'linear',
                    repeat: Infinity,
                } : { duration: 0 }}
            >
                {animation.duplicateContent && mirrored && (
                    <div style={{ marginBottom: QUEUE_VIEWER_SCROLL_GAP_PX }}>
                        {renderEntries(true)}
                    </div>
                )}
                {renderEntries()}
                {animation.duplicateContent && !mirrored && (
                    <div style={{ marginTop: QUEUE_VIEWER_SCROLL_GAP_PX }}>
                        {renderEntries(true)}
                    </div>
                )}
            </motion.div>
        </div>
    );
};

export default QueueViewerScrollingEntries;
