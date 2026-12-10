'use client';

import { Check, CircleDashed, LoaderCircle, MinusCircle, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { StoreAppRow, StoreAppRowState } from './useStoreAppRemoval';
import styles from './app-uninstall.module.css';

const STATE_KEYS: Record<StoreAppRowState, string> = {
  pending: 'appUninstallAppPending',
  running: 'appUninstallAppRunning',
  removed: 'appUninstallAppRemoved',
  skipped: 'appUninstallAppSkipped',
  failed: 'appUninstallAppFailed',
};

function StateIcon({ state }: { state: StoreAppRowState }) {
  if (state === 'running') return <LoaderCircle className={styles.spinner} size={13} aria-hidden="true" />;
  if (state === 'removed') return <Check size={13} aria-hidden="true" />;
  if (state === 'failed') return <XCircle size={13} aria-hidden="true" />;
  if (state === 'skipped') return <MinusCircle size={13} aria-hidden="true" />;
  return <CircleDashed size={13} aria-hidden="true" />;
}

/** The App Store apps removed before the data dir goes, one row each. */
export default function StoreAppRemovalList({ rows }: { rows: StoreAppRow[] }) {
  const t = useTranslations('settings');
  return (
    <ul className={styles.apps}>
      {rows.map((row) => (
        <li key={row.id} className={styles.app} data-state={row.state}>
          <StateIcon state={row.state} />
          <span className={styles.appName}>{row.name}</span>
          <span className={styles.appState}>{row.phase || t(STATE_KEYS[row.state])}</span>
          {row.error && <span className={styles.appError}>{row.error}</span>}
        </li>
      ))}
    </ul>
  );
}
