'use client';

// A small corner link on the Sync source step: rebuild the Develop source from
// Cortex's official source when the checkout is stale. It is destructive, so a
// click only asks Builder to describe the reset; nothing is discarded until the
// user confirms in the panel this link opens.

import { useState } from 'react';
import { Loader2, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './builder.module.css';
import type { BuilderSourceCleanConfirmation } from './types';

interface SourceResetLinkProps {
  busy: string | null;
  request: () => Promise<BuilderSourceCleanConfirmation | null>;
  decide: (id: string, decision: 'confirm' | 'deny') => Promise<unknown>;
}

export function SourceResetLink({ busy, request, decide }: SourceResetLinkProps) {
  const t = useTranslations('cortexBuilder');
  const [pending, setPending] = useState<BuilderSourceCleanConfirmation | null>(null);

  if (!pending) {
    return (
      <button
        type="button"
        className={styles.cornerLink}
        disabled={busy !== null}
        onClick={() => { void request().then(setPending); }}
      >
        {t('srcResetLink')}
      </button>
    );
  }

  return (
    <div className={styles.guide} role="alertdialog" aria-label={t('srcResetAria')}>
      <p className={styles.guideLead}>
        <TriangleAlert size={14} aria-hidden /> {t('srcResetRecreate')} <strong>{pending.workspace}</strong>{' '}
        {t('srcResetFrom')} <strong>{pending.repository}@{pending.branch}</strong>
      </p>
      <div className={styles.guideHint}>
        {t('srcResetHintA')}{pending.dirtyFiles ? t('srcResetDirty', { n: pending.dirtyFiles }) : ''}{t('srcResetHintB')}
      </div>
      <div className={styles.guideActions}>
        <button
          type="button"
          className={`${styles.button} ${styles.primary}`}
          disabled={busy !== null}
          onClick={() => { void decide(pending.id, 'confirm').then(() => setPending(null)); }}
        >
          {busy === 'Resetting source' ? <Loader2 className={styles.spinner} size={14} aria-hidden /> : null}
          {t('srcResetConfirm')}
        </button>
        <button
          type="button"
          className={styles.button}
          disabled={busy !== null}
          onClick={() => { void decide(pending.id, 'deny').then(() => setPending(null)); }}
        >
          {t('srcResetCancel')}
        </button>
      </div>
    </div>
  );
}
