'use client';

// The question asked before a session leaves the app it is working on, and the
// frame of the short form that turns a conversation into a mini app.

import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './appDialog.module.css';

interface AppConfirmDialogProps {
  title: string;
  body: ReactNode;
  confirmLabel: string;
  busy?: boolean;
  confirmDisabled?: boolean;
  /** The confirmed action destroys something. */
  danger?: boolean;
  error?: string | null;
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

export function AppConfirmDialog({ title, body, confirmLabel, busy = false, confirmDisabled = false, danger = false, error, children, onConfirm, onCancel }: AppConfirmDialogProps) {
  const t = useTranslations('sessionApps');
  const ref = useRef<HTMLDialogElement | null>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  return createPortal(
    <dialog ref={ref} className={styles.dialog} aria-label={title} onCancel={(event) => { event.preventDefault(); onCancel(); }}>
      <form onSubmit={(event) => { event.preventDefault(); if (!busy && !confirmDisabled) onConfirm(); }}>
        <h2>{title}</h2>
        <p>{body}</p>
        {children}
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        <div className={styles.buttons}>
          <button type="button" onClick={onCancel}>{t('cancel')}</button>
          <button type="submit" className={danger ? styles.destroy : styles.confirm} disabled={busy || confirmDisabled}>
            {busy ? <Loader2 size={13} className={styles.spin} aria-hidden /> : null} {confirmLabel}
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
