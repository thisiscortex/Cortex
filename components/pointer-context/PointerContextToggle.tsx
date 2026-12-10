'use client';

import { Crosshair } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { CapabilityToggleRow } from '@/components/session-workspace/CapabilityToggleRow';

/** Tools-menu switch for the pointer_context tool (macOS only). */
export function PointerContextToggle({ enabled, disabled, onChange }: {
  enabled: boolean;
  disabled?: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const t = useTranslations('pointerContext');
  return <CapabilityToggleRow icon={Crosshair} tone="teal" label={t('toggle')} title={t('toggleTitle')}
    checked={enabled} disabled={disabled} onChange={onChange} />;
}
