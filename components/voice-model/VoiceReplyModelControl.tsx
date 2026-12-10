'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { VoiceExecutorModelPreference } from '@/lib/settings';
import styles from './voice-model.module.css';

function normalize(value: unknown): VoiceExecutorModelPreference {
  return value === 'session' ? 'session' : 'balanced';
}

/**
 * Chooses which model answers spoken turns: the low-latency voice model or the
 * model selected in the chat's picker. It edits the same app-wide setting as
 * the Settings voice section; the change applies from the next spoken turn and
 * never interrupts one in progress.
 */
export function VoiceReplyModelControl() {
  const t = useTranslations('chat');
  const [policy, setPolicy] = useState<VoiceExecutorModelPreference>('balanced');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const saveVersionRef = useRef(0);

  useEffect(() => {
    let active = true;
    fetch('/api/settings', { cache: 'no-store' })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error();
        if (active) setPolicy(normalize(data.voiceExecutorModel));
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => { active = false; };
  }, []);

  const save = async (next: VoiceExecutorModelPreference) => {
    const previous = policy;
    const version = ++saveVersionRef.current;
    setPolicy(next);
    setSaving(true);
    setFailed(false);
    try {
      const response = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voiceExecutorModel: next }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error();
      if (version === saveVersionRef.current) setPolicy(normalize(data.voiceExecutorModel));
    } catch {
      if (version === saveVersionRef.current) {
        setPolicy(previous);
        setFailed(true);
      }
    } finally {
      if (version === saveVersionRef.current) setSaving(false);
    }
  };

  return (
    <label className={styles.control} title={t('voiceReplyModelHint')} data-failed={failed || undefined}>
      <span className={styles.label}>{t('voiceReplyModelLabel')}</span>
      <select
        className={styles.select}
        value={policy}
        disabled={!loaded || saving}
        aria-label={t('voiceReplyModelLabel')}
        onChange={(event) => void save(normalize(event.target.value))}
      >
        <option value="balanced">{t('voiceReplyModelBalanced')}</option>
        <option value="session">{t('voiceReplyModelSession')}</option>
      </select>
    </label>
  );
}

export default VoiceReplyModelControl;
