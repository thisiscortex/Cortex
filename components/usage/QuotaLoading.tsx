'use client';

import styles from './usage.module.css';

/** Placeholder rows while a provider's limits for this opening are still loading. */
export default function QuotaLoading({ label, rows = 2 }: { label: string; rows?: number }) {
  return (
    <div className={styles.loading} role="status" aria-busy="true" aria-live="polite" data-quota-loading>
      <span className={styles.srOnly}>{label}</span>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={styles.loadingRow} aria-hidden="true">
          <span className={styles.loadingLabel} />
          <span className={styles.loadingTrack} />
          <span className={styles.loadingValue} />
        </div>
      ))}
    </div>
  );
}
