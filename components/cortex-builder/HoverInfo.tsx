'use client';

// An ⓘ icon whose explanation appears while it is hovered or focused, for
// help text that is worth having but not worth reading on every visit.
// Unlike InfoTip (click to expand inline) it never changes the layout.

import { useId, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import styles from './hoverInfo.module.css';

interface HoverInfoProps {
  /** Accessible name of the icon, e.g. "How to get notary.env". */
  label: string;
  children: ReactNode;
}

export function HoverInfo({ label, children }: HoverInfoProps) {
  const id = useId();
  return (
    <span className={styles.wrap}>
      <button type="button" className={styles.icon} aria-label={label} aria-describedby={id}>
        <Info size={13} aria-hidden />
      </button>
      <span id={id} role="tooltip" className={styles.tip}>{children}</span>
    </span>
  );
}
