'use client';

import { useTranslations } from 'next-intl';
import {
  VOICE_PROVIDER_LABELS,
  type VoiceCallProvider,
  type VoiceProviderChoice,
} from '@/lib/voice/claude-native/provider';
import styles from './voice-provider-picker.module.css';

export function VoiceProviderPicker({ choice, active, onChange }: {
  choice: VoiceProviderChoice;
  /** The service carrying the current call, if one is up. */
  active: VoiceCallProvider | null;
  onChange: (choice: VoiceProviderChoice) => void;
}) {
  const t = useTranslations('voiceProvider');
  return <label className={styles.picker}>
    <span>{active ? t('using', { value: VOICE_PROVIDER_LABELS[active] }) : t('label')}</span>
    <select value={choice} aria-label={t('label')} data-testid="voice-provider-picker"
      onChange={(event) => onChange(event.target.value as VoiceProviderChoice)}>
      <option value="auto">{t('auto')}</option>
      <option value="claude">{VOICE_PROVIDER_LABELS.claude}</option>
      <option value="codex">{VOICE_PROVIDER_LABELS.codex}</option>
    </select>
  </label>;
}
