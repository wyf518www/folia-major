import React from 'react';
import { useTranslation } from 'react-i18next';
import type { Theme } from '../../../types';
import type { BiliLiveConfig, BiliLiveProvider } from '../../../services/biliLive/biliLiveConfig';
import QueueViewerLayoutSettings from './QueueViewerLayoutSettings';
import { BiliLiveToggleField, biliLiveFieldClass } from './BiliLiveSettingsFields';

// src/components/modal/settings/BiliLiveSongRequestSettings.tsx

type BiliLiveSongRequestSettingsProps = {
    config: BiliLiveConfig;
    onChange: (partial: Partial<BiliLiveConfig>) => void;
    settingsCardClass: string;
    theme?: Theme;
};

const BiliLiveSongRequestSettings: React.FC<BiliLiveSongRequestSettingsProps> = ({
    config,
    onChange,
    settingsCardClass,
    theme,
}) => {
    const { t } = useTranslation();
    const updateNumber = (
        key: 'requiredMedalLevel' | 'maxQueueSize' | 'maxRequestsPerUser' | 'cooldownSeconds',
        raw: string,
    ) => {
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) onChange({ [key]: Math.floor(parsed) });
    };
    const updateProvider = (id: BiliLiveProvider, partial: { enabled?: boolean; priority?: number }) => {
        onChange({
            providerSettings: config.providerSettings.map(setting => (
                setting.id === id ? { ...setting, ...partial } : setting
            )),
        });
    };

    return (
        <>
            <div className={`rounded-xl border p-3 space-y-3 ${settingsCardClass}`}>
                <div className="text-[10px] uppercase tracking-[0.16em] opacity-40" style={{ color: 'var(--text-secondary)' }}>
                    {t('biliLive.requestPermissions')}
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                    <BiliLiveToggleField
                        checked={config.allowRegularUsers}
                        label={t('biliLive.regularUsers')}
                        onChange={(allowRegularUsers) => onChange({ allowRegularUsers })}
                    />
                    <BiliLiveToggleField
                        checked={config.allowGuards}
                        label={t('biliLive.guards')}
                        onChange={(allowGuards) => onChange({ allowGuards })}
                    />
                    <BiliLiveToggleField
                        checked={config.allowAdmins}
                        label={t('biliLive.admins')}
                        onChange={(allowAdmins) => onChange({ allowAdmins })}
                    />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_120px] gap-3">
                    <label className="space-y-1">
                        <span className="text-[11px] opacity-60" style={{ color: 'var(--text-secondary)' }}>{t('biliLive.medalName')}</span>
                        <input
                            type="text"
                            value={config.requiredMedalName}
                            onChange={(event) => onChange({ requiredMedalName: event.target.value })}
                            className={biliLiveFieldClass}
                            style={{ color: 'var(--text-primary)' }}
                        />
                    </label>
                    <label className="space-y-1">
                        <span className="text-[11px] opacity-60" style={{ color: 'var(--text-secondary)' }}>{t('biliLive.medalLevel')}</span>
                        <input
                            type="number"
                            min={0}
                            value={config.requiredMedalLevel}
                            onChange={(event) => updateNumber('requiredMedalLevel', event.target.value)}
                            className={biliLiveFieldClass}
                            style={{ color: 'var(--text-primary)' }}
                        />
                    </label>
                </div>
                <div className="text-[10px] opacity-40" style={{ color: 'var(--text-secondary)' }}>
                    {t('biliLive.medalPermissionHint')}
                </div>
            </div>

            <div className={`rounded-xl border p-3 space-y-3 ${settingsCardClass}`}>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {([
                        ['maxQueueSize', 'biliLive.maxQueueSize', 1],
                        ['maxRequestsPerUser', 'biliLive.maxRequestsPerUser', 1],
                        ['cooldownSeconds', 'biliLive.cooldownSeconds', -1],
                    ] as const).map(([key, labelKey, min]) => (
                        <label key={key} className="space-y-1">
                            <span className="text-[11px] opacity-60" style={{ color: 'var(--text-secondary)' }}>{t(labelKey)}</span>
                            <input
                                type="number"
                                min={min}
                                value={config[key]}
                                onChange={(event) => updateNumber(key, event.target.value)}
                                className={biliLiveFieldClass}
                                style={{ color: 'var(--text-primary)' }}
                            />
                        </label>
                    ))}
                </div>
                <div className="text-[10px] opacity-40" style={{ color: 'var(--text-secondary)' }}>
                    {t('biliLive.cooldownHint')}
                </div>
                <label className="space-y-1 block">
                    <span className="text-[11px] opacity-60" style={{ color: 'var(--text-secondary)' }}>{t('biliLive.customCommand')}</span>
                    <input
                        type="text"
                        value={config.keywords}
                        onChange={(event) => onChange({ keywords: event.target.value })}
                        placeholder="点歌"
                        className={biliLiveFieldClass}
                        style={{ color: 'var(--text-primary)' }}
                    />
                </label>
                <BiliLiveToggleField
                    checked={config.skipIdlePlaylist}
                    label={t('biliLive.skipIdlePlaylist')}
                    onChange={(skipIdlePlaylist) => onChange({ skipIdlePlaylist })}
                />
                <div className="text-[10px] opacity-40" style={{ color: 'var(--text-secondary)' }}>
                    {t('biliLive.skipIdlePlaylistHint')}
                </div>
            </div>

            <QueueViewerLayoutSettings
                config={config}
                onChange={onChange}
                settingsCardClass={settingsCardClass}
            />

            <div className={`rounded-xl border p-3 space-y-3 ${settingsCardClass}`}>
                <div className="text-[10px] uppercase tracking-[0.16em] opacity-40" style={{ color: 'var(--text-secondary)' }}>
                    {t('biliLive.providerCommands')}
                </div>
                {config.providerSettings.map(setting => (
                    <div key={setting.id} className="grid grid-cols-[minmax(0,1fr)_100px] gap-3 items-end rounded-lg border border-white/10 p-3">
                        <BiliLiveToggleField
                            checked={setting.enabled}
                            label={setting.id === 'netease' ? 'NetEase' : 'Kugou'}
                            onChange={(enabled) => updateProvider(setting.id, { enabled })}
                        />
                        <label className="space-y-1">
                            <span className="text-[11px] opacity-60" style={{ color: 'var(--text-secondary)' }}>{t('biliLive.priority')}</span>
                            <input
                                type="number"
                                min={1}
                                value={setting.priority}
                                disabled={!setting.enabled}
                                onChange={(event) => updateProvider(setting.id, { priority: Math.max(1, Math.floor(Number(event.target.value) || 1)) })}
                                className={`${biliLiveFieldClass} disabled:opacity-40`}
                                style={{ color: 'var(--text-primary)', accentColor: theme?.secondaryColor }}
                            />
                        </label>
                    </div>
                ))}
                <div className="text-[10px] opacity-40" style={{ color: 'var(--text-secondary)' }}>
                    {t('biliLive.providerPriorityHint')}
                </div>
            </div>
        </>
    );
};

export default BiliLiveSongRequestSettings;
