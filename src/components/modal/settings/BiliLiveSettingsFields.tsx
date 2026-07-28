import React from 'react';

// src/components/modal/settings/BiliLiveSettingsFields.tsx

type BiliLiveToggleFieldProps = {
    checked: boolean;
    label: string;
    onChange: (checked: boolean) => void;
};

export const biliLiveFieldClass = 'w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-sm focus:outline-none focus:border-white/30 transition-colors';

export const BiliLiveToggleField: React.FC<BiliLiveToggleFieldProps> = ({ checked, label, onChange }) => (
    <label className="inline-flex items-center gap-2 text-sm cursor-pointer" style={{ color: 'var(--text-primary)' }}>
        <input
            type="checkbox"
            checked={checked}
            onChange={(event) => onChange(event.target.checked)}
            className="h-4 w-4 rounded border-white/20"
        />
        <span>{label}</span>
    </label>
);
