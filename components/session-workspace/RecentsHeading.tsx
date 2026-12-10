'use client';

import type { RefCallback } from 'react';
import styles from './sidebar-folders.module.css';

export function RecentsHeading({ label, actionSlotRef }: { label: string; actionSlotRef: RefCallback<HTMLElement> }) {
  return (
    <div className={`section-label ${styles.heading}`}>
      {label}
      <span ref={actionSlotRef} className={styles.headingAction} />
    </div>
  );
}
