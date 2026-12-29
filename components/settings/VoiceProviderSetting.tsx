'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  fetchVoiceProviderChoice,
  saveVoiceProviderChoice,
  VOICE_PROVIDER_LABELS,
  type VoiceCallProvider,
} from '@/lib/voice/claude-native/provider';

/** Which service Jarvis speaks with by default. */
export function VoiceProviderSetting() {
  const t = useTranslations('settings');
  const [choice, setChoice] = useState<VoiceCallProvider>('codex');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { void fetchVoiceProviderChoice('codex').then(setChoice); }, []);

  const save = async (next: VoiceCallProvider) => {
    const previous = choice;
    setChoice(next);
    setError(null);
    try {
      await saveVoiceProviderChoice(next);
    } catch (cause) {
      setChoice(previous);
      setError(cause instanceof Error ? cause.message : t('errorSaveVoiceSettings'));
    }
  };

  return <div className="about-voice-field">
    <label>
      <span>{t('voiceProviderLabel')}</span>
      <select value={choice} data-testid="voice-provider-setting"
        onChange={(event) => void save(event.target.value as VoiceCallProvider)}>
        <option value="codex">{VOICE_PROVIDER_LABELS.codex}</option>
        <option value="claude">{VOICE_PROVIDER_LABELS.claude}</option>
      </select>
    </label>
    <div className="about-voice-note">{error ?? t('voiceProviderNote')}</div>
  </div>;
}
