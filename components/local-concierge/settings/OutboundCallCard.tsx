'use client';

import { useState } from 'react';
import { PhoneOutgoing } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import styles from './call-assistant-settings.module.css';

/**
 * Outbound calls start from a chat message, which is what carries the user's
 * authority to dial. This card only composes that sentence; it never dials.
 * The templates must stay parseable by `directCallIntentFromUserMessage`.
 */
export const OUTBOUND_SENTENCES: Record<string, (number: string, purpose: string) => string> = {
  en: (number, purpose) => `Use Call Assistant: call ${number}${purpose && ` and ask ${purpose}`}`,
  vi: (number, purpose) => `Dùng Call Assistant: gọi ${number}${purpose && ` và hỏi ${purpose}`}`,
  fr: (number, purpose) => `Avec Call Assistant : appelle ${number}${purpose && ` et demande ${purpose}`}`,
};

export default function OutboundCallCard() {
  const t = useTranslations('callAssistantSettings');
  const locale = useLocale();
  const [number, setNumber] = useState('');
  const [purpose, setPurpose] = useState('');
  const [copied, setCopied] = useState(false);
  const dial = number.replace(/[\s().-]/g, '');
  const valid = /^\+[1-9]\d{7,14}$/.test(dial) ;
  const sentence = (OUTBOUND_SENTENCES[locale] ?? OUTBOUND_SENTENCES.en)(
    valid ? dial : t('outboundNumberExample'), purpose.trim().replace(/\s+/g, ' '),
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(sentence);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className={styles.card}>
      <div className={styles.title}><PhoneOutgoing size={16} aria-hidden="true" />{t('outboundTitle')}</div>
      <div className={styles.hint}>{t('outboundHint')}</div>
      <label className={styles.field}>
        {t('outboundNumber')}
        <input type="tel" value={number} placeholder={t('outboundNumberExample')}
          onChange={(event) => { setNumber(event.target.value); setCopied(false); }} />
      </label>
      <label className={styles.field}>
        {t('outboundPurpose')}
        <textarea rows={5} value={purpose} maxLength={200} placeholder={t('outboundPurposeExample')}
          onChange={(event) => { setPurpose(event.target.value); setCopied(false); }} />
      </label>
      <p className={styles.bubble}>{sentence}</p>
      <button type="button" className={styles.action} disabled={!valid} onClick={() => void copy()}>
        {copied ? t('outboundCopied') : t('outboundCopy')}
      </button>
    </div>
  );
}
