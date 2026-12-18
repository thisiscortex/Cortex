'use client';

import { Clapperboard, MousePointer2, NotebookPen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { CapabilityToggleRow } from './CapabilityToggleRow';

type ToggleProps = {
  enabled: boolean;
  disabled?: boolean;
  onChange: (enabled: boolean) => void;
};

export function ComputerControlToggle({ enabled, disabled, onChange, saving }: ToggleProps & { saving?: boolean }) {
  const t = useTranslations('sessionWorkspace');
  return <CapabilityToggleRow icon={MousePointer2} tone="info" label={saving ? `${t('computer')}…` : t('computer')} title={t('computerTitle')}
    checked={enabled} disabled={disabled} onChange={onChange} />;
}

// Per-session opt-in for Obsidian: when enabled, the agent's turns get the
// vendored kepano/obsidian-skills (scripts/obsidian-skills) and drive the
// official `obsidian` CLI against the running app.
export function ObsidianToggle({ enabled, disabled, onChange }: ToggleProps) {
  const t = useTranslations('sessionWorkspace');
  return <CapabilityToggleRow icon={NotebookPen} tone="purple" label={t('obsidian')} title={t('obsidianTitle')}
    checked={enabled} disabled={disabled} onChange={onChange} />;
}

// The signed CapForge package owns the MCP. Mutations remain protected by the
// host's mandatory per-call approval card.
export function CapForgeToggle({ enabled, disabled, onChange }: ToggleProps) {
  const t = useTranslations('sessionWorkspace');
  return <CapabilityToggleRow icon={Clapperboard} tone="warning" label={t('capforge')} title={t('capforgeTitle')}
    checked={enabled} disabled={disabled} onChange={onChange} />;
}
