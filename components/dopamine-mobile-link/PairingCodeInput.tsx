'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import styles from './dopamine-mobile-link.module.css';

/** Fallback for computers without a usable camera: paste the code shown by the phone. */
export function PairingCodeInput({ busy, onSubmit }: { busy: boolean; onSubmit: (code: string) => void }) {
  const t = useTranslations('dopamineMobileLink');
  const [value, setValue] = useState('');
  return (
    <form className={styles.paste} onSubmit={(event) => { event.preventDefault(); onSubmit(value.trim()); }}>
      <textarea
        className={styles.textarea}
        value={value}
        rows={3}
        spellCheck={false}
        autoComplete="off"
        placeholder={t('pastePlaceholder')}
        aria-label={t('pastePlaceholder')}
        onChange={(event) => setValue(event.target.value)}
      />
      <button type="submit" className={styles.primary} disabled={busy || !value.trim()}>
        {busy ? t('connecting') : t('connect')}
      </button>
    </form>
  );
}
