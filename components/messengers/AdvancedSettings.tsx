'use client';

import { useId, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import styles from './advanced-settings.module.css';

/**
 * A disclosure that keeps rarely needed settings out of the main setup flow.
 * Closed by default and unmounted while closed, so its controls load nothing
 * until someone asks for them.
 */
export default function AdvancedSettings({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <div className={`${styles.advanced}${open ? ` ${styles.expanded}` : ''}`}>
      <button type="button" className={styles.toggle} aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((value) => !value)}>
        <ChevronRight size={15} strokeWidth={2.2} aria-hidden="true" className={`${styles.chevron}${open ? ` ${styles.open}` : ''}`} />
        <span className={styles.text}>
          <span className={styles.title}>{title}</span>
          {hint ? <span className={styles.hint}>{hint}</span> : null}
        </span>
      </button>
      {open ? <div id={bodyId} className={styles.body}>{children}</div> : null}
    </div>
  );
}
