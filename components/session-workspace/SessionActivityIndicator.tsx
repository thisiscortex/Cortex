'use client';

import { LoaderCircle } from 'lucide-react';
import styles from './SessionActivityIndicator.module.css';

/** Presentational local-session working state; the parent owns all activity data. */
export function SessionActivityIndicator() {
  return (
    <span className={styles.root} data-session-working="true">
      <LoaderCircle className={styles.spinner} size={12} strokeWidth={2.25} aria-hidden="true" />
      <span>Working</span>
    </span>
  );
}
