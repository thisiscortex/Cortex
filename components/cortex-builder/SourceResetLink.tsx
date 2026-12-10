'use client';

// A small corner link on the Sync source step: rebuild the Develop source from
// Cortex's official source when the checkout is stale. It is destructive, so a
// click only asks Builder to describe the reset; nothing is discarded until the
// user confirms in the panel this link opens.

import { useState } from 'react';
import { Loader2, TriangleAlert } from 'lucide-react';
import styles from './builder.module.css';
import type { BuilderSourceCleanConfirmation } from './types';

interface SourceResetLinkProps {
  busy: string | null;
  request: () => Promise<BuilderSourceCleanConfirmation | null>;
  decide: (id: string, decision: 'confirm' | 'deny') => Promise<unknown>;
}

export function SourceResetLink({ busy, request, decide }: SourceResetLinkProps) {
  const [pending, setPending] = useState<BuilderSourceCleanConfirmation | null>(null);

  if (!pending) {
    return (
      <button
        type="button"
        className={styles.cornerLink}
        disabled={busy !== null}
        onClick={() => { void request().then(setPending); }}
      >
        Reset to official source…
      </button>
    );
  }

  return (
    <div className={styles.guide} role="alertdialog" aria-label="Reset the source to Cortex's official source">
      <p className={styles.guideLead}>
        <TriangleAlert size={14} aria-hidden /> Re-create <strong>{pending.workspace}</strong> from{' '}
        <strong>{pending.repository}@{pending.branch}</strong>
      </p>
      <div className={styles.guideHint}>
        Every modified file{pending.dirtyFiles ? ` (${pending.dirtyFiles} right now)` : ''}, untracked file and ignored
        file in that folder is permanently discarded, and the code becomes the official source again as one new commit
        on top of your existing history, so the next sync simply pushes it. Your GitHub repository is not changed until
        you sync again; if anything fails, the source is put back as it was.
      </div>
      <div className={styles.guideActions}>
        <button
          type="button"
          className={`${styles.button} ${styles.primary}`}
          disabled={busy !== null}
          onClick={() => { void decide(pending.id, 'confirm').then(() => setPending(null)); }}
        >
          {busy === 'Resetting source' ? <Loader2 className={styles.spinner} size={14} aria-hidden /> : null}
          Discard local source and reset
        </button>
        <button
          type="button"
          className={styles.button}
          disabled={busy !== null}
          onClick={() => { void decide(pending.id, 'deny').then(() => setPending(null)); }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
