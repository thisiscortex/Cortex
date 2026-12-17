'use client';

import { useTranslations } from 'next-intl';
import { Rocket } from 'lucide-react';

// Dedicated Skydive-style entry: one tap enables computer control for the
// voice call being started (the realtime flag is captured at call creation,
// so flipping the session setting alone would only apply to the next call).
export function ComposerDiveButton({ disabled, computerOn, onClick }: {
  disabled: boolean;
  computerOn: boolean;
  onClick: () => void;
}) {
  const t = useTranslations('chat');
  return <button type="button" className="composer-live-voice-btn dive"
    disabled={disabled} aria-pressed={computerOn}
    aria-label={t('diveTitle')} title={t('diveTitle')}
    onClick={onClick}>
    <span className="composer-live-voice-icon dive" aria-hidden="true">
      <Rocket size={16} />
    </span>
    <span className="composer-live-voice-label">{t('dive')}</span>
  </button>;
}
