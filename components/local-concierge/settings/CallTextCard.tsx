'use client';

import { useEffect, useState } from 'react';
import { PhoneForwarded, PhoneIncoming, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './call-assistant-settings.module.css';

const URL_PATH = '/api/local-concierge/outbound/soul';
const HEADERS = { 'x-cortex-local-concierge-ui': '1' };
const FIELDS = {
  soul: { max: 2000, rows: 7, icon: Sparkles },
  task: { max: 600, rows: 4, icon: PhoneForwarded },
  intro: { max: 600, rows: 4, icon: PhoneIncoming },
} as const;

/** A saved, optional piece of prompt text: the soul, or what to do on placed or answered calls. */
export default function CallTextCard({ field }: { field: keyof typeof FIELDS }) {
  const { max, rows, icon: Icon } = FIELDS[field];
  const t = useTranslations('callAssistantSettings');
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');

  useEffect(() => {
    void fetch(URL_PATH, { headers: HEADERS, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return;
        const value = (await response.json())[field];
        setSaved(value);
        setDraft(value);
      })
      .catch(() => {});
  }, [field]);

  const save = async () => {
    setState('saving');
    const response = await fetch(URL_PATH, {
      method: 'POST', headers: { ...HEADERS, 'content-type': 'application/json' }, body: JSON.stringify({ [field]: draft }),
    }).catch(() => null);
    if (!response?.ok) return setState('failed');
    const value = (await response.json())[field];
    setSaved(value);
    setDraft(value);
    setState('saved');
  };

  const example = t(`${field}Example`);
  return (
    <div className={styles.card}>
      <div className={styles.title}><Icon size={16} aria-hidden="true" />{t(`${field}Title`)}</div>
      <div className={styles.hint}>{t(`${field}Hint`)}</div>
      <label className={styles.field}>
        <textarea rows={rows} maxLength={max} value={draft} placeholder={example} aria-label={t(`${field}Title`)}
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
          {state === 'saved' ? t('soulSaved') : state === 'failed' ? t('errUpdate') : `${draft.length}/${max}`}
        </span>
      </div>
    </div>
  );
}
