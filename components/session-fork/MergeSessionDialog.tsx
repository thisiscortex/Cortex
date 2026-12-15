'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { AppOverlay } from '../NativeViewOcclusion';
import type { ForkLineageUi, Provider } from '../session-workspace/types';
import { providerLabel } from '../session-workspace/providerInfo';
import styles from './session-fork.module.css';

export function MergeSessionDialog({ lineage, childProvider, onClose, onMerged }: {
  readonly lineage: ForkLineageUi;
  readonly childProvider: Provider;
  readonly onClose: () => void;
  readonly onMerged: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { cancelRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const child = providerLabel(childProvider);
  const parent = providerLabel(lineage.source.provider);

  const merge = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/session-forks/${encodeURIComponent(lineage.forkId)}/merge`, { method: 'POST' });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Could not merge this session.');
      onMerged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not merge this session.');
      setBusy(false);
    }
  };

  return <AppOverlay className={styles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="merge-session-title">
      <header>
        <div>
          <h2 id="merge-session-title">Merge into parent</h2>
          <p>{lineage.source.title}</p>
        </div>
        <button type="button" onClick={onClose} disabled={busy} aria-label={ui('closeMergeDialog')}>×</button>
      </header>
      <p className={styles.note}>
        The new turns in this {child} conversation (since the fork, or since the last merge) will be shared with the {parent} parent on your next message there. Files are already shared — both sessions use the same folder. Tools and commands are not re-run.
      </p>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <footer>
        <button ref={cancelRef} type="button" onClick={onClose} disabled={busy}>{ui('cancel')}</button>
        <button type="button" className={styles.primary} onClick={() => void merge()} disabled={busy}>
          {busy ? ui('merging') : ui('mergeIntoValue', { value: parent })}
        </button>
      </footer>
    </section>
  </AppOverlay>;
}
