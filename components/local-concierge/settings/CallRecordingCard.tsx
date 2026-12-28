'use client';

import { useEffect, useState } from 'react';
import { Disc } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './call-assistant-settings.module.css';

const URL_PATH = '/api/local-concierge/outbound/recording';
const HEADERS = { 'x-cortex-local-concierge-ui': '1' };

export default function CallRecordingCard() {
  const t = useTranslations('callAssistantSettings');
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    void fetch(URL_PATH, { headers: HEADERS, cache: 'no-store' })
      .then(async (response) => setEnabled(response.ok ? (await response.json()).enabled === true : null))
      .catch(() => setEnabled(null));
  }, []);

  const toggle = async (next: boolean) => {
    setEnabled(next);
    const response = await fetch(URL_PATH, {
      method: 'POST', headers: { ...HEADERS, 'content-type': 'application/json' }, body: JSON.stringify({ enabled: next }),
    }).catch(() => null);
    if (!response?.ok) setEnabled(!next);
  };

  return (
    <div className={styles.card}>
      <div className={styles.title}><Disc size={16} aria-hidden="true" />{t('recordingTitle')}</div>
      <div className={styles.hint}>{t('recordingHint')}</div>
      <div className={styles.check}>
        <label className="switch">
          <input type="checkbox" checked={enabled === true} disabled={enabled === null} aria-label={t('recordingToggle')}
            onChange={(event) => void toggle(event.target.checked)} />
          <span className="switch-slider" />
        </label>
        <span>{t('recordingToggle')}: <strong>{enabled ? t('recordingOn') : t('recordingOff')}</strong></span>
      </div>
    </div>
  );
}
