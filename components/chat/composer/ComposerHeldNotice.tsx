'use client';

import { LockKeyhole } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { SessionHeldKind } from '@/lib/codex-external-turn';
import styles from './composer-held-notice.module.css';

export interface ComposerHeldNoticeProps {
  readonly kind: SessionHeldKind;
  readonly retryDisabled: boolean;
  readonly onRetry: () => void;
  /** Absent when the chat cannot be forked here (no stored session yet). */
  readonly onFork?: () => void;
}

/**
 * Another app (the Codex app, a terminal CLI, ChatGPT) holds this session, so
 * Cortex cannot write to it. Mirrors the Codex app's card: close it there and
 * retry, or fork the chat to continue here. The draft stays in the composer.
 */
export function ComposerHeldNotice({ kind, retryDisabled, onRetry, onFork }: ComposerHeldNoticeProps) {
  const t = useTranslations('composerHeld');
  return (
    <div className={styles.card} role="status" aria-live="polite">
      <LockKeyhole className={styles.icon} size={18} strokeWidth={2} aria-hidden="true" />
      <div className={styles.text}>
        <div className={styles.title}>{t('title')}</div>
        <div className={styles.detail}>{t(kind === 'open' ? 'detailOpen' : 'detailRunning')}</div>
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.action} onClick={onRetry} disabled={retryDisabled}>
          {t('retry')}
        </button>
        {onFork && (
          <button type="button" className={styles.action} onClick={onFork}>
            {t('fork')}
          </button>
        )}
      </div>
    </div>
  );
}
