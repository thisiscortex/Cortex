'use client';

import { ScanSearch } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { CapabilityToggleRow } from './CapabilityToggleRow';

export function ReaToggle({ enabled, disabled, onChange }: {
  enabled: boolean;
  disabled?: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const t = useTranslations('sessionWorkspace');
  return <CapabilityToggleRow icon={ScanSearch} tone="teal" label={t('rea')} title={t('reaTitle')}
    checked={enabled} disabled={disabled} onChange={onChange} />;
}
