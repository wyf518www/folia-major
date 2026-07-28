import React from 'react';
import { ListMusic, Radio, UserRound } from 'lucide-react';
import type { QueueViewerEntry } from './queueViewerModel';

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
};

const QueueViewerList: React.FC<QueueViewerListProps> = ({
    entries,
    palette,
    title,
    countLabel,
    emptyText,
    playingBadge,
}) => (
    <section
        className="flex h-full flex-col overflow-hidden rounded-[28px] border p-3 backdrop-blur-2xl"
        style={{
            background: palette.surface,
            borderColor: palette.border,
            boxShadow: palette.shadow,
        }}
    >
        <header className="flex items-center justify-between gap-3 px-2 pb-3 pt-1">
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
            <div className="grid min-h-28 flex-1 place-items-center rounded-[20px] border border-dashed px-5 text-center text-sm" style={{ borderColor: palette.border, color: palette.mutedText }}>
                {emptyText}
            </div>
        ) : (
            <ol className="min-h-0 flex-1 space-y-2 overflow-hidden">
                {entries.map((entry, index) => {
                    const emphasized = index === 0 || entry.isPlaying;
                    return (
                        <li
                            key={`${entry.key}:${entry.requester}`}
                            className="flex items-center gap-3 rounded-[20px] border px-3 py-2.5 transition-colors"
                            style={{
                                background: emphasized ? palette.surfaceStrong : palette.surface,
                                borderColor: emphasized ? palette.accent : palette.border,
                                boxShadow: emphasized ? `0 12px 30px ${palette.accentSoft}` : undefined,
                            }}
                        >
                            <span
                                className="grid h-8 w-8 shrink-0 place-items-center rounded-xl text-xs font-semibold tabular-nums"
                                style={{ background: palette.accentSoft, color: palette.accent }}
                            >
                                {index + 1}
                            </span>
                            <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                    <p className="truncate text-sm font-semibold" style={{ color: palette.text }}>{entry.title}</p>
                                    {entry.isPlaying && (
                                        <span className="shrink-0 rounded-full px-2 py-0.5 text-[9px] font-semibold tracking-wide" style={{ background: palette.accentSoft, color: palette.accent }}>
                                            {playingBadge}
                                        </span>
                                    )}
                                </div>
                                <div className="mt-1 flex items-center justify-between gap-2 text-[11px]" style={{ color: palette.mutedText }}>
                                    <span className="truncate">{entry.artist || entry.album}</span>
                                    <span className="flex max-w-[46%] shrink-0 items-center gap-1 truncate rounded-full px-2 py-0.5" style={{ background: palette.accentSoft, color: palette.accent }}>
                                        <UserRound size={10} />
                                        <span className="truncate">{entry.requester}</span>
                                    </span>
                                </div>
                            </div>
                        </li>
                    );
                })}
            </ol>
        )}
    </section>
);

export default QueueViewerList;
