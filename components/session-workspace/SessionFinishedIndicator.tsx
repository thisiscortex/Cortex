'use client';

import { useTranslations } from 'next-intl';
import styles from './SessionFinishedIndicator.module.css';

/** Presentational dot for a finished turn nobody has viewed; the parent owns the state. */
export function SessionFinishedIndicator() {
  const t = useTranslations('sessionWorkspace');
  return <span className={styles.dot} role="img" aria-label={t('sessionFinishedUnseen')} title={t('sessionFinishedUnseen')} data-session-finished-unseen="true" />;
}
