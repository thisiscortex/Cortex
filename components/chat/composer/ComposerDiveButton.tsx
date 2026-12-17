'use client';

import { useTranslations } from 'next-intl';
import { Rocket } from 'lucide-react';

// Dedicated Skydive-style entry: one tap enables computer control for the
// voice call being started (the realtime flag is captured at call creation,
// so flipping the session setting alone would only apply to the next call).
export function ComposerDiveButton({ disabled, computerOn, eligible = true, onClick }: {
  disabled: boolean;
  computerOn: boolean;
  eligible?: boolean;
  onClick: () => void;
}) {
  const t = useTranslations('chat');
  const blocked = disabled || !eligible;
  const hint = eligible ? t('diveTitle') : t('diveRequiresPro');
  return <button type="button" className="composer-live-voice-btn dive"
    disabled={blocked} aria-pressed={computerOn}
    aria-label={hint} title={hint}
    onClick={onClick}>
    <span className="composer-live-voice-icon dive" aria-hidden="true">
      <Rocket size={16} />
    </span>
    <span className="composer-live-voice-label">{t('dive')}</span>
  </button>;
}
