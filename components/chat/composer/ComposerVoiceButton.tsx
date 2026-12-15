'use client';

import { useTranslations } from 'next-intl';
import { Square } from 'lucide-react';
import type { VoiceConversationState } from '@/lib/voice/types';
import styles from './composer-voice-button.module.css';

export function ComposerVoiceButton({ state, brand, persona, disabled, onClick }: {
  state: VoiceConversationState;
  brand: { label: string; logo: string };
  persona: string;
  disabled: boolean;
  onClick: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const idle = state === 'idle' || state === 'error';
  return <button type="button" className={`composer-live-voice-btn ${state}`} disabled={disabled}
    aria-label={idle ? ui('startValueContinuousVoice', { value: brand.label }) : ui('openValueLiveVoice', { value: brand.label })}
    aria-pressed={!idle} aria-haspopup="dialog"
    title={idle ? ui('startValueContinuousVoice', { value: brand.label }) : ui('openTheValueLiveVoiceView', { value: brand.label })}
    onClick={onClick}>
    <span className={`composer-live-voice-icon ${persona}`} aria-hidden="true">
      <img src={brand.logo} alt="" />
      {state === 'arming' || state === 'finalizing' || state === 'thinking' ? <span className="voice-spinner" />
        : state === 'capturing' ? <><span className="voice-pulse-ring" /><Square size={12} fill="currentColor" strokeWidth={0} /></> : null}
    </span>
    <span className={`composer-live-voice-label ${styles.label}`}>{brand.label}</span>
  </button>;
}
