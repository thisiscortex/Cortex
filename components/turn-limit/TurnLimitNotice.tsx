'use client';

import { Gauge, ServerCrash, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { CONTEXT_WINDOW_EXCEEDED_CODE, type TurnLimitCode } from '@/lib/turn-limit/turn-limit';
import styles from './turn-limit.module.css';

/**
 * Sits under the transcript after a turn hit the context window or a busy
 * model. The conversation stays readable and every state offers a next step.
 */
export default function TurnLimitNotice({
  code,
  detail,
  compacting = false,
  compactError,
  onCompactAndRetry,
  onRetry,
  onNewChat,
  onDismiss,
}: {
  code: TurnLimitCode;
  /** The provider's own sentence. */
  detail: string;
  compacting?: boolean;
  compactError?: string | null;
  /** Absent when this provider/session cannot compact. */
  onCompactAndRetry?: () => void;
  /** Absent while this chat cannot take a turn. */
  onRetry?: () => void;
  onNewChat?: () => void;
  onDismiss: () => void;
}) {
  const t = useTranslations('turnLimit');
  const context = code === CONTEXT_WINDOW_EXCEEDED_CODE;
  const Icon = context ? Gauge : ServerCrash;
  // Stays after a failed attempt: a busy writer or provider clears up by itself.
  const canCompact = context && !!onCompactAndRetry;
  return (
    <div className={styles.card} role="status" data-turn-limit={code}>
      <Icon className={styles.icon} size={18} aria-hidden="true" />
      <div className={styles.copy}>
        <span className={styles.title}>{t(context ? 'contextTitle' : 'overloadedTitle')}</span>
        <span>{t(context ? (canCompact ? 'contextBody' : 'contextNoCompactBody') : 'overloadedBody')}</span>
        <span className={styles.detail}>{detail}</span>
        {compactError && <span className={styles.failure}>{t('compactFailed', { error: compactError })}</span>}
        <div className={styles.actions}>
          {canCompact && (
            <button type="button" className={styles.primary} onClick={onCompactAndRetry} disabled={compacting}>
              {t(compacting ? 'compacting' : 'compactAndRetry')}
            </button>
          )}
          {!context && (
            <button type="button" className={styles.primary} onClick={onRetry} disabled={!onRetry}>
              {t('retry')}
            </button>
          )}
          {context && onNewChat && (
            <button type="button" className={canCompact ? styles.secondary : styles.primary} onClick={onNewChat} disabled={compacting}>
              {t('newChat')}
            </button>
          )}
        </div>
      </div>
      <button type="button" className={styles.dismiss} onClick={onDismiss} disabled={compacting} aria-label={t('dismiss')}>
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
