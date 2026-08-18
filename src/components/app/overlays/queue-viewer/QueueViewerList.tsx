import React, { useMemo } from 'react';
import { ListMusic, Radio } from 'lucide-react';
import type { QueueViewerScrollMode } from '../../../../types/queueViewer';
import type { QueueViewerEntry } from './queueViewerModel';
import QueueViewerEntryRow from './QueueViewerEntryRow';
import QueueViewerScrollingEntries from './QueueViewerScrollingEntries';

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
    showHeader: boolean;
    mirrored: boolean;
    scrollMode: QueueViewerScrollMode;
    scrollSpeed: number;
};

const QueueViewerList: React.FC<QueueViewerListProps> = ({
    entries,
    palette,
    title,
    countLabel,
    emptyText,
    playingBadge,
    maxHeight,
    showHeader,
    mirrored,
    scrollMode,
    scrollSpeed,
}) => {
    const firstEntry = entries[0]!;
    const scrollingEntries = useMemo(() => entries.slice(1), [entries]);
    const header = showHeader ? (
        <header className={`flex shrink-0 items-center justify-between gap-3 px-2 ${mirrored ? 'pb-1 pt-3' : 'pb-3 pt-1'}`}>
            <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-2xl" style={{ background: palette.accentSoft }}>
                    <ListMusic size={18} style={{ color: palette.accent }} />
                </span>
                <div className="min-w-0">
                    <h2 className="truncate text-base font-semibold tracking-[0.08em]" style={{ color: palette.text }}>{title}</h2>
                    <p className="text-[13px]" style={{ color: palette.mutedText }}>{countLabel}</p>
                </div>
            </div>
            <Radio size={16} className="shrink-0 animate-pulse" style={{ color: palette.accent }} />
        </header>
    ) : null;

    const scrollingList = scrollingEntries.length > 0 ? (
        <QueueViewerScrollingEntries
            entries={scrollingEntries}
            palette={palette}
            playingBadge={playingBadge}
            maxHeight={maxHeight}
            mirrored={mirrored}
            scrollMode={scrollMode}
            scrollSpeed={scrollSpeed}
        />
    ) : null;

    return (
        <section
            className="flex flex-col overflow-hidden"
            data-testid="queue-viewer-list"
            style={{ maxHeight }}
        >
            {!mirrored && header}

            {entries.length === 0 ? (
                <div
                    className="grid min-h-28 place-items-center rounded-[20px] border px-5 text-center text-base backdrop-blur-2xl"
                    style={{ background: palette.surfaceStrong, borderColor: palette.border, color: palette.mutedText }}
                >
                    {emptyText}
                </div>
            ) : (
                <div className="flex min-h-0 flex-1 flex-col gap-2">
                    {mirrored && scrollingList}
                    <ol className="shrink-0">
                        <QueueViewerEntryRow
                            entry={firstEntry}
                            position={1}
                            palette={palette}
                            playingBadge={playingBadge}
                            emphasized
                        />
                    </ol>
                    {!mirrored && scrollingList}
                </div>
            )}
            {mirrored && header}
        </section>
    );
};

export default QueueViewerList;
