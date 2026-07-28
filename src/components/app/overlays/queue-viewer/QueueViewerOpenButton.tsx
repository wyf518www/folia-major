import React, { useMemo } from 'react';
import { ListMusic } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Theme } from '../../../../types';
import { colorWithAlpha } from '../../../visualizer/colorMix';

// src/components/app/overlays/queue-viewer/QueueViewerOpenButton.tsx

type QueueViewerOpenButtonProps = {
    theme: Theme;
    isDaylight: boolean;
    onOpen: () => void;
};

const QueueViewerOpenButton: React.FC<QueueViewerOpenButtonProps> = ({ theme, isDaylight, onOpen }) => {
    const { t } = useTranslation();
    const style = useMemo(() => ({
        background: colorWithAlpha(theme.backgroundColor, isDaylight ? 0.9 : 0.82),
        borderColor: colorWithAlpha(theme.accentColor, isDaylight ? 0.28 : 0.36),
        color: theme.primaryColor,
        boxShadow: `0 24px 80px ${colorWithAlpha(theme.backgroundColor, 0.42)}`,
    }), [isDaylight, theme]);

    return (
        <button
            type="button"
            onClick={onOpen}
            className="fixed right-4 top-[max(4.5rem,8vh)] z-[121] grid h-10 w-10 place-items-center rounded-full border backdrop-blur-xl transition-transform hover:scale-105 active:scale-95 sm:right-6"
            style={style}
            aria-label={t('queueViewer.open')}
            title={t('queueViewer.open')}
            data-testid="queue-viewer-open-button"
        >
            <ListMusic size={18} />
        </button>
    );
};

export default QueueViewerOpenButton;
