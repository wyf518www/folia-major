import React from 'react';
import { UserRound } from 'lucide-react';
import type { QueueViewerEntry } from './queueViewerModel';
import type { QueueViewerPalette } from './QueueViewerList';

// src/components/app/overlays/queue-viewer/QueueViewerEntryRow.tsx

type QueueViewerEntryRowProps = {
    entry: QueueViewerEntry;
    position: number;
    palette: QueueViewerPalette;
    playingBadge: string;
    emphasized?: boolean;
};

const QueueViewerEntryRow: React.FC<QueueViewerEntryRowProps> = ({
    entry,
    position,
    palette,
    playingBadge,
    emphasized = false,
}) => (
    <li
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
            {position}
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

export default QueueViewerEntryRow;
