'use client';

import styles from './whatsapp-run-control.module.css';

export default function WhatsAppProgressBar({
  label,
  progress,
}: {
  label: string;
  /** null = indeterminate, number = determinate percent. */
  progress: number | null;
}) {
  const value = typeof progress === 'number' ? Math.max(0, Math.min(100, progress)) : null;
  return (
    <div
      className={styles.progress}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value ?? undefined}
    >
      <span
        className={value === null ? styles.progressIndeterminate : styles.progressValue}
        style={value === null ? undefined : { width: `${value}%` }}
      />
    </div>
  );
}
