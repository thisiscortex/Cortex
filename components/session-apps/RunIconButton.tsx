'use client';

import type { ReactNode } from 'react';
import styles from './sessionApps.module.css';

/** An icon-only row action: its label is the tooltip and the accessible name. */
export function RunIconButton({ label, onClick, disabled = false, danger = false, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`${styles.iconAction}${danger ? ` ${styles.iconDanger}` : ''}`}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
