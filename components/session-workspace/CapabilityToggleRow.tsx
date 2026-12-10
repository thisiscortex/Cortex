'use client';

import type { LucideIcon } from 'lucide-react';
import styles from './capability-toggle-row.module.css';

export type CapabilityTone = 'info' | 'purple' | 'warning' | 'teal';

/** Presentational on/off row: tinted icon chip, label, and a switch. */
export function CapabilityToggleRow({ icon: Icon, label, title, checked, disabled, tone, onChange }: {
  icon: LucideIcon;
  label: string;
  title?: string;
  checked: boolean;
  disabled?: boolean;
  tone: CapabilityTone;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`${styles.row} ${styles[tone]}`}
      disabled={disabled}
      title={title}
      onClick={() => onChange(!checked)}
    >
      <span className={styles.chip} aria-hidden="true"><Icon size={17} strokeWidth={2.1} /></span>
      <span className={styles.label}>{label}</span>
      <span className={styles.track} aria-hidden="true"><span className={styles.thumb} /></span>
    </button>
  );
}
