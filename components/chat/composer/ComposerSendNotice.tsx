'use client';

import { Hourglass, X } from 'lucide-react';
import styles from './composer-send-notice.module.css';

export interface ComposerSendNoticeProps {
  readonly message: string;
  readonly retryDisabled: boolean;
  readonly onRetry: () => void;
  readonly onDismiss: () => void;
}

/**
 * A send that was turned away because another writer owns the session is not a
 * failure of the user's message: the draft is restored and can simply be sent
 * again. Shown as a calm, recoverable notice instead of a red error line.
 */
export function ComposerSendNotice({ message, retryDisabled, onRetry, onDismiss }: ComposerSendNoticeProps) {
  return (
    <div className={styles.notice} role="status" aria-live="polite">
      <Hourglass className={styles.icon} size={14} strokeWidth={2} aria-hidden="true" />
      <span className={styles.message}>{message}</span>
      <button type="button" className={styles.retry} onClick={onRetry} disabled={retryDisabled}>
        Send again
      </button>
      <button type="button" className={styles.dismiss} onClick={onDismiss} aria-label="Dismiss">
        <X size={12} strokeWidth={2.4} aria-hidden="true" />
      </button>
    </div>
  );
}
