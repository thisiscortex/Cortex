'use client';

import { useEffect, useState } from 'react';
import { AudioWaveform } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './call-assistant-settings.module.css';

const URL_PATH = '/api/local-concierge/outbound/voice';
const HEADERS = { 'x-cortex-local-concierge-ui': '1' };
const VOICES = [{ value: 'codex', label: 'Codex Realtime' }, { value: 'claude', label: 'Claude voice' }] as const;

interface VoiceState { voice: 'codex' | 'claude'; claudeReady: boolean }

export default function CallVoiceCard() {
  const t = useTranslations('callAssistantSettings');
  const [state, setState] = useState<VoiceState | null>(null);
  const [failed, setFailed] = useState(false);

  const request = async (voice?: VoiceState['voice']) => {
    const response = await fetch(URL_PATH, voice
      ? { method: 'POST', headers: { ...HEADERS, 'content-type': 'application/json' }, body: JSON.stringify({ voice }) }
      : { headers: HEADERS, cache: 'no-store' }).catch(() => null);
    setFailed(!response?.ok);
    if (response?.ok) setState(await response.json());
  };
  useEffect(() => { void request(); }, []);

  return (
    <div className={styles.card}>
      <div className={styles.title}><AudioWaveform size={16} aria-hidden="true" />{t('voiceTitle')}</div>
      <div className={styles.hint}>{t('voiceHint')}</div>
      <div className={styles.check} role="radiogroup" aria-label={t('voiceTitle')}>
        {VOICES.map(({ value, label }) => (
          <label key={value}>
            <input type="radio" name="call-voice" checked={state?.voice === value} disabled={state === null}
              onChange={() => void request(value)} />
            {' '}{label}
          </label>
        ))}
      </div>
      <div className={styles.hint} aria-live="polite">
        {failed ? t('errUpdate') : state?.voice === 'claude' ? t(state.claudeReady ? 'voiceClaudeNote' : 'voiceClaudeSignIn') : ''}
      </div>
    </div>
  );
}
