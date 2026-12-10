'use client';

import { RefreshCw, Square } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { isDevelopRunActive, useDevelopRun } from '../cortex-builder/useDevelopRun';
import { RunIconButton } from './RunIconButton';
import styles from './sessionApps.module.css';

/** The development app of Builder's active target when that is not Cortex, listed while it is not stopped. */
export function DevelopAppRow({ name }: { name: string }) {
  const t = useTranslations('sessionApps');
  const { run, pending, act } = useDevelopRun(null);
  if (!run || run.state === 'stopped') return null;
  const busy = pending !== null || isDevelopRunActive(run);
  const status = run.state === 'running' ? 'running' : run.state === 'error' ? 'failed' : 'starting';
  return (
    <li className={styles.row} data-app="target-development">
      <span className={styles.select}>
        <img className={styles.icon} src="/cortex-builder-icon.png" alt="" aria-hidden />
        <span className={styles.details}>
          <span className={styles.title}><span className={styles.name}>{t('developApp', { name })}</span></span>
          <span className={`${styles.state} ${styles[status]}`}>
            <span className={styles.dot} aria-hidden /> {status === 'running' ? `${t('status.running')} · ${run.url}` : run.phase}
          </span>
        </span>
      </span>
      <span className={styles.actions}>
        <RunIconButton label={t('restartDev')} disabled={busy} onClick={() => { void act('restart'); }}><RefreshCw size={14} aria-hidden /></RunIconButton>
        <RunIconButton label={t('stop')} danger disabled={pending !== null || run.state === 'stopping'} onClick={() => { void act('stop'); }}><Square size={13} aria-hidden /></RunIconButton>
      </span>
      {run.errorExcerpt ? <pre className={styles.failure}>{run.errorExcerpt}</pre> : null}
    </li>
  );
}
