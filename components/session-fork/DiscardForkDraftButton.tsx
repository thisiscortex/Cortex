'use client';

import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import styles from './session-fork.module.css';

/**
 * Composer action on an unsent draft (fork or restart) or a previewed rewind:
 * drop it and return to the untouched conversation.
 */
export function DiscardForkDraftButton({ parentTitle, onDiscard, variant = 'draft' }: {
  readonly parentTitle: string;
  readonly onDiscard: () => void;
  readonly variant?: 'draft' | 'rewind';
}) {
  const t = useTranslations('sessionFork');
  const tRewind = useTranslations('sessionRewind');
  const label = variant === 'rewind' ? tRewind('cancel') : t('discardDraft');
  const hint = variant === 'rewind' ? tRewind('cancelHint', { title: parentTitle }) : t('discardDraftHint', { title: parentTitle });
  return (
    <div className={styles.discardDraftRow}>
      <button
        type="button"
        className={styles.discardDraftButton}
        onClick={onDiscard}
        title={hint}
      >
        <X size={14} strokeWidth={2.3} aria-hidden="true" />
        {label}
      </button>
    </div>
  );
}
