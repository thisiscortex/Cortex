'use client';

import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './call-assistant-settings.module.css';

const URL_PATH = '/api/local-concierge/outbound/soul';
const HEADERS = { 'x-cortex-local-concierge-ui': '1' };
const MAX_CHARS = 2000;

export default function CallSoulCard() {
  const t = useTranslations('callAssistantSettings');
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');

  useEffect(() => {
    void fetch(URL_PATH, { headers: HEADERS, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return;
        const { soul } = await response.json();
        setSaved(soul);
        setDraft(soul);
      })
      .catch(() => {});
  }, []);

  const save = async () => {
    setState('saving');
    const response = await fetch(URL_PATH, {
      method: 'POST', headers: { ...HEADERS, 'content-type': 'application/json' }, body: JSON.stringify({ soul: draft }),
    }).catch(() => null);
    if (!response?.ok) return setState('failed');
    const { soul } = await response.json();
    setSaved(soul);
    setDraft(soul);
    setState('saved');
  };

  const example = t('soulExample');
  return (
    <div className={styles.card}>
      <div className={styles.title}><Sparkles size={16} aria-hidden="true" />{t('soulTitle')}</div>
      <div className={styles.hint}>{t('soulHint')}</div>
      <label className={styles.field}>
        <textarea rows={7} maxLength={MAX_CHARS} value={draft} placeholder={example} aria-label={t('soulTitle')}
          disabled={saved === null} onChange={(event) => { setDraft(event.target.value); setState('idle'); }} />
      </label>
      <div className={styles.check}>
        <button type="button" className={styles.action} disabled={saved === null || draft === saved || state === 'saving'}
          onClick={() => void save()}>{t('soulSave')}</button>
        {!draft && saved !== null && (
          <button type="button" className={styles.action} onClick={() => { setDraft(example); setState('idle'); }}>
            {t('soulUseExample')}
          </button>
        )}
        <span className={styles.hint} aria-live="polite">
          {state === 'saved' ? t('soulSaved') : state === 'failed' ? t('errUpdate') : `${draft.length}/${MAX_CHARS}`}
        </span>
      </div>
    </div>
  );
}
