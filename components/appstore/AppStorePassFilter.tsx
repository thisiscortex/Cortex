'use client';

import { useTranslations } from 'next-intl';
import { PASS_FILTERS, type PassFilter } from '@/lib/appstore-pass-tier';
import styles from './appstore.module.css';

const LABEL_KEY: Record<PassFilter, 'passAll' | 'passCortex' | 'passBuilder' | 'passCreator'> = {
  all: 'passAll',
  cortex: 'passCortex',
  builder: 'passBuilder',
  creator: 'passCreator',
};

/** All apps / Cortex Pass / Builder Collection / Creator apps chips. */
export default function AppStorePassFilter({
  value,
  onChange,
}: {
  value: PassFilter;
  onChange: (filter: PassFilter) => void;
}) {
  const t = useTranslations('appstore.store');
  return (
    <div className={styles.passRow}>
      <div className={styles.passChips} role="group" aria-label={t('passFilterLabel')}>
        {PASS_FILTERS.map((id) => (
          <button
            key={id}
            type="button"
            className={styles.passChip}
            aria-pressed={value === id}
            onClick={() => onChange(id)}
          >
            {t(LABEL_KEY[id])}
          </button>
        ))}
      </div>
      <span className={styles.passNote}>{t('passNote')}</span>
    </div>
  );
}
