'use client';

// An ⓘ button that reveals a step's explanation on demand. The studio shows
// icons and values first; the sentence that used to sit under every heading
// stays one click away instead of being read on every visit.

import { useId, useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import styles from './studio.module.css';

interface InfoTipProps {
  /** Accessible name of the toggle, e.g. "About this step". */
  label: string;
  children: ReactNode;
}

/** Renders the toggle and, when open, the text right after it. Place it in a
 *  wrapping flex row (`stepHead`, `label`, `chips`): the text takes a full line. */
export function InfoTip({ label, children }: InfoTipProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button
        type="button"
        className={styles.infoButton}
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        <Info size={14} aria-hidden />
      </button>
      {open ? <p id={id} className={styles.infoText} role="note">{children}</p> : null}
    </>
  );
}
