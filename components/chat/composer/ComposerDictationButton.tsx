'use client';

import { Mic } from 'lucide-react';
import { useTranslations } from 'next-intl';

export function ComposerDictationButton({ disabled, onStart }: { disabled: boolean; onStart: () => void }) {
  const t = useTranslations('voiceDictation');
  return <button type="button" className="composer-voice-btn idle" disabled={disabled}
    aria-label={t('start')} title={t('start')} onClick={onStart}>
    <span className="voice-button-visual" aria-hidden="true"><Mic className="composer-voice-icon" size={19} strokeWidth={2.1} aria-hidden="true" /></span>
  </button>;
}
