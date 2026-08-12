import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BiliLiveConfig } from '../../../services/biliLive/biliLiveConfig';
import { BiliLiveToggleField, biliLiveFieldClass } from './BiliLiveSettingsFields';

// src/components/modal/settings/QueueViewerLayoutSettings.tsx

type QueueViewerLayoutSettingsProps = {
    config: BiliLiveConfig;
    onChange: (partial: Partial<BiliLiveConfig>) => void;
    settingsCardClass: string;
};

type LayoutNumberKey =
    | 'queueListWidth'
    | 'queueListHeight'
    | 'queueListPositionX'
    | 'queueListPositionY'
    | 'queueListScrollSpeed'
    | 'nowPlayingCardWidth'
    | 'nowPlayingCardHeight'
    | 'nowPlayingCardPositionX'
    | 'nowPlayingCardPositionY';

type NumberInputProps = {
    label: string;
    min: number;
    max: number;
    value: number;
    onCommit: (value: number) => void;
};

const NumberInput: React.FC<NumberInputProps> = ({ label, min, max, value, onCommit }) => {
    const [draft, setDraft] = useState(String(value));
    useEffect(() => setDraft(String(value)), [value]);
    // Commits only on blur so replacing the whole number does not clamp the first typed digit.
    const commit = () => {
        const parsed = Number(draft);
        if (!Number.isFinite(parsed)) {
            setDraft(String(value));
            return;
        }
        onCommit(Math.min(max, Math.max(min, Math.floor(parsed))));
    };

    return (
        <label className="space-y-1">
            <span className="text-[11px] opacity-60" style={{ color: 'var(--text-secondary)' }}>{label}</span>
            <input
                type="number"
                min={min}
                max={max}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={commit}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                }}
                className={biliLiveFieldClass}
                style={{ color: 'var(--text-primary)' }}
            />
        </label>
    );
};

const QueueViewerLayoutSettings: React.FC<QueueViewerLayoutSettingsProps> = ({ config, onChange, settingsCardClass }) => {
    const { t } = useTranslation();
    const numberInput = (key: LayoutNumberKey, label: string, min: number, max: number) => (
        <NumberInput
            key={key}
            label={label}
            min={min}
            max={max}
            value={config[key]}
            onCommit={(value) => onChange({ [key]: value })}
        />
    );

    return (
        <div className={`rounded-xl border p-3 space-y-3 ${settingsCardClass}`}>
            <div className="text-[10px] uppercase tracking-[0.16em] opacity-40" style={{ color: 'var(--text-secondary)' }}>
                {t('biliLive.queueViewerLayout')}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-white/10 p-3 space-y-3">
                    <BiliLiveToggleField
                        checked={config.showQueueList}
                        label={t('biliLive.showQueueList')}
                        onChange={(showQueueList) => onChange({ showQueueList })}
                    />
                    <BiliLiveToggleField
                        checked={config.showQueueListHeader}
                        label={t('biliLive.showQueueListHeader')}
                        onChange={(showQueueListHeader) => onChange({ showQueueListHeader })}
                    />
                    <BiliLiveToggleField
                        checked={config.queueListMirrored}
                        label={t('biliLive.mirrorQueueList')}
                        onChange={(queueListMirrored) => onChange({ queueListMirrored })}
                    />
                    <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                            <span className="text-[11px] opacity-60" style={{ color: 'var(--text-secondary)' }}>{t('biliLive.queueListScrollMode')}</span>
                            <select
                                value={config.queueListScrollMode}
                                onChange={(event) => onChange({ queueListScrollMode: event.target.value as BiliLiveConfig['queueListScrollMode'] })}
                                className={biliLiveFieldClass}
                                style={{ color: 'var(--text-primary)' }}
                            >
                                <option value="ping-pong">{t('biliLive.queueListScrollModePingPong')}</option>
                                <option value="loop">{t('biliLive.queueListScrollModeLoop')}</option>
                            </select>
                        </label>
                        {numberInput('queueListScrollSpeed', t('biliLive.queueListScrollSpeed'), 5, 120)}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        {numberInput('queueListWidth', t('biliLive.widthPx'), 280, 900)}
                        {numberInput('queueListHeight', t('biliLive.maxHeightPx'), 220, 900)}
                        {numberInput('queueListPositionX', t('biliLive.positionXPercent'), 0, 100)}
                        {numberInput('queueListPositionY', t('biliLive.positionYPercent'), 0, 100)}
                    </div>
                </div>
                <div className="rounded-xl border border-white/10 p-3 space-y-3">
                    <BiliLiveToggleField
                        checked={config.showNowPlayingCard}
                        label={t('biliLive.showNowPlayingCard')}
                        onChange={(showNowPlayingCard) => onChange({ showNowPlayingCard })}
                    />
                    <div className="grid grid-cols-2 gap-2">
                        {numberInput('nowPlayingCardWidth', t('biliLive.widthPx'), 320, 1000)}
                        {numberInput('nowPlayingCardHeight', t('biliLive.heightPx'), 132, 400)}
                        {numberInput('nowPlayingCardPositionX', t('biliLive.positionXPercent'), 0, 100)}
                        {numberInput('nowPlayingCardPositionY', t('biliLive.positionYPercent'), 0, 100)}
                    </div>
                </div>
            </div>
            <div className="text-[10px] opacity-40" style={{ color: 'var(--text-secondary)' }}>
                {t('biliLive.queueViewerLayoutHint')}
            </div>
        </div>
    );
};

export default QueueViewerLayoutSettings;
