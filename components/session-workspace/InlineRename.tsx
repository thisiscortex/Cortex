'use client';

import { useRef, useState } from 'react';
import styles from './InlineRename.module.css';

export function InlineRename({
  value,
  label,
  onSave,
  onCancel,
}: {
  value: string;
  label: string;
  onSave: (name: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const settled = useRef(false);

  const finish = async (cancel = false) => {
    if (settled.current) return;
    settled.current = true;
    if (cancel) onCancel();
    else await onSave(draft.trim());
  };

  return <input
    autoFocus
    className={styles.input}
    value={draft}
    maxLength={120}
    aria-label={label}
    onClick={(event) => event.stopPropagation()}
    onChange={(event) => setDraft(event.target.value)}
    onBlur={() => void finish()}
    onKeyDown={(event) => {
      if (event.key === 'Enter') event.currentTarget.blur();
      if (event.key === 'Escape') {
        event.preventDefault();
        void finish(true);
      }
    }}
  />;
}
