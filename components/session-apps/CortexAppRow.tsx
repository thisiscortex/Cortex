'use client';

// Cortex's row in the toolbar's list: a click moves to its latest chat, and the
// actions drive its development app and open Builder on it. Presentational only.

import { Hammer, Loader2, Play, RefreshCw, Square } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { CortexAppAction, CortexAppState } from '@/lib/builder/cortex-app';
import { isDevelopRunActive } from '../cortex-builder/useDevelopRun';
import { RunIconButton } from './RunIconButton';
import styles from './sessionApps.module.css';

interface CortexAppRowProps {
  app: CortexAppState;
  current: boolean;
  busy: boolean;
  onSelect: () => void;
  onAction: (action: CortexAppAction) => void;
  onOpenBuilder: () => void;
}

export function CortexAppRow({ app, current, busy, onSelect, onAction, onOpenBuilder }: CortexAppRowProps) {
  const t = useTranslations('sessionApps');
  const run = app.run;
  const moving = isDevelopRunActive(run);
  const status = moving ? 'starting' : run?.state === 'running' ? 'running' : run?.state === 'error' ? 'failed' : 'idle';
  const state = moving ? run!.phase
      : status === 'running' ? `${t('status.running')} · ${t('surface.dev')}`
        : t(`status.${status}`);
  const up = run?.state === 'running' || run?.state === 'error';

  return (
    <li className={`${styles.row}${current ? ` ${styles.rowCurrent}` : ''}`} data-app="cortex">
      <button type="button" className={styles.select} onClick={onSelect} aria-current={current || undefined} title={app.path}>
        <img className={styles.icon} src="/cortex-mark.png" alt="" aria-hidden />
        <span className={styles.details}>
          <span className={styles.title}>
            <span className={styles.name}>{app.name}</span>
            {current ? <span className={styles.tag}>{t('current')}</span> : null}
          </span>
          <span className={`${styles.state} ${styles[status]}`} title={run?.state === 'running' ? run.url ?? undefined : undefined}><span className={styles.dot} aria-hidden /> {state}</span>
        </span>
      </button>
      <span className={styles.actions}>
        {busy ? <Loader2 className={styles.spin} size={14} aria-label={t('working')} /> : null}
        {!up && !moving ? <RunIconButton label={t('startDev')} disabled={busy} onClick={() => onAction('start')}><Play size={14} aria-hidden /></RunIconButton> : null}
        {up ? <RunIconButton label={t('restartDev')} disabled={busy} onClick={() => onAction('restart')}><RefreshCw size={14} aria-hidden /></RunIconButton> : null}
        {up || run?.state === 'starting' ? <RunIconButton label={t('stop')} danger disabled={busy} onClick={() => onAction('stop')}><Square size={13} aria-hidden /></RunIconButton> : null}
        <RunIconButton label={t('openBuilder')} onClick={onOpenBuilder}><Hammer size={14} aria-hidden /></RunIconButton>
      </span>
      {run?.errorExcerpt ? <pre className={styles.failure}>{run.errorExcerpt}</pre> : null}
    </li>
  );
}
