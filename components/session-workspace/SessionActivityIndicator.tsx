'use client';

import { useTranslations } from 'next-intl';
import { LoaderCircle } from 'lucide-react';
import styles from './SessionActivityIndicator.module.css';

/** Presentational local-session working state; the parent owns all activity data. */
export function SessionActivityIndicator() {
  const ui = useTranslations('interfaceLabels');
  return (
    <span className={styles.root} data-session-working="true">
      <LoaderCircle className={styles.spinner} size={12} strokeWidth={2.25} aria-hidden="true" />
      <span>{ui('workingStatus')}</span>
    </span>
  );
}
