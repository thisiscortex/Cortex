'use client';

// Step 3's way to bring the official source's newer fixes into the user's own
// source WITHOUT losing their changes: a three-way merge done locally
// (lib/builder/upstream.ts). It is the safe alternative to "Reset to official
// source", which discards local work. Nothing leaves the machine here; the
// merged commit reaches GitHub only through the normal sync below it.

import { useCallback, useEffect, useState } from 'react';
import { Check, CloudDownload, GitMerge, Loader2, RefreshCw, TriangleAlert, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { builderApi } from './builderApi';
import builder from './builder.module.css';
import styles from './upstream.module.css';
import type { BuilderUpstream, BuilderUpstreamMerge } from './types';

type Run = <T>(label: string, fn: () => Promise<T>) => Promise<T | null>;

interface UpstreamUpdateCardProps {
  targetName: string;
  /** The checkout's commit and change count: a new check runs when they move. */
  sourceCommit: string | null;
  dirtyFiles: number;
  busy: string | null;
  disabled: boolean;
  run: Run;
  /** The source changed: the parent re-reads the workspace and sync state. */
  onChanged: () => void;
}

const SHOWN_COMMITS = 5;

export function UpstreamUpdateCard({ targetName, sourceCommit, dirtyFiles, busy, disabled, run, onChanged }: UpstreamUpdateCardProps) {
  const t = useTranslations('cortexBuilder');
  const [state, setState] = useState<BuilderUpstream | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [merged, setMerged] = useState<string | null>(null);

  const check = useCallback(async () => {
    setChecking(true);
    setCheckError(null);
    try {
      const result = await builderApi<{ upstream: BuilderUpstream }>('upstream');
      setState(result.upstream);
    } catch (error) {
      setState(null);
      setCheckError(error instanceof Error ? error.message : String(error));
    } finally {
      setChecking(false);
    }
  }, []);

  // A merge, a sync or the user's own commits move the source; read it again.
  useEffect(() => { void check(); }, [check, sourceCommit]);

  const act = async (action: 'merge' | 'finish' | 'abort') => {
    const label = action === 'merge' ? t('upstreamUpdating') : action === 'finish' ? t('upstreamFinishing') : t('upstreamCancelling');
    const result = await run(label, () => builderApi<BuilderUpstreamMerge | { aborted: boolean }>('upstream', {
      method: 'POST',
      body: JSON.stringify(action === 'merge' ? { action, commitLocal: true } : { action }),
    }));
    if (result && 'merged' in result && result.merged && result.commit) setMerged(result.commit);
    onChanged();
    await check();
  };

  const locked = disabled || busy !== null;
  const pending = state?.pendingMerge || null;

  if (checking && !state) {
    return (
      <div className={styles.card} data-tone="muted">
        <Loader2 size={14} className={builder.spinner} aria-hidden />
        <span className={styles.line}>{t('upstreamChecking', { name: targetName })}</span>
      </div>
    );
  }

  if (checkError) {
    return (
      <div className={styles.card} data-tone="muted">
        <CloudDownload size={14} aria-hidden />
        <span className={styles.line} title={checkError}>{t('upstreamCheckFailed', { name: targetName })}</span>
        <button type="button" className={styles.iconAction} onClick={() => { void check(); }} aria-label={t('upstreamRecheck')} title={t('upstreamRecheck')}>
          <RefreshCw size={13} aria-hidden />
        </button>
      </div>
    );
  }

  if (!state) return null;

  if (pending) {
    return (
      <div className={styles.card} data-tone="warn" role="status">
        <div className={styles.head}>
          <GitMerge size={15} aria-hidden />
          <strong>{t('upstreamPendingTitle', { count: pending.conflicts.length })}</strong>
        </div>
        <p className={styles.copy}>{t('upstreamPendingCopy')}</p>
        <ul className={styles.files}>
          {pending.conflicts.slice(0, 8).map((file) => <li key={file}><code>{file}</code></li>)}
          {pending.conflicts.length > 8 ? <li>{t('upstreamMore', { count: pending.conflicts.length - 8 })}</li> : null}
        </ul>
        <div className={styles.actions}>
          <button type="button" className={`${builder.button} ${builder.ghost}`} disabled={locked} onClick={() => { void act('abort'); }}>
            <X size={14} aria-hidden /> {t('upstreamAbort')}
          </button>
          <button type="button" className={`${builder.button} ${builder.primary}`} disabled={locked} onClick={() => { void act('finish'); }}>
            <Check size={14} aria-hidden /> {t('upstreamFinish')}
          </button>
        </div>
      </div>
    );
  }

  if (state.status === 'current') {
    return (
      <div className={styles.card} data-tone="ok">
        <Check size={14} aria-hidden />
        <span className={styles.line}>
          {merged ? t('upstreamMerged', { commit: merged.slice(0, 7) }) : t('upstreamCurrent', { name: targetName })}
        </span>
        <button type="button" className={styles.iconAction} disabled={checking} onClick={() => { void check(); }} aria-label={t('upstreamRecheck')} title={t('upstreamRecheck')}>
          {checking ? <Loader2 size={13} className={builder.spinner} aria-hidden /> : <RefreshCw size={13} aria-hidden />}
        </button>
      </div>
    );
  }

  if (state.status === 'unknown') {
    return (
      <div className={styles.card} data-tone="muted">
        <TriangleAlert size={14} aria-hidden />
        <span className={styles.line}>{t('upstreamUnknown', { name: targetName })}</span>
      </div>
    );
  }

  const commits = state.commits || [];
  const conflicts = state.likelyConflicts?.count || 0;
  return (
    <div className={styles.card} data-tone="accent">
      <div className={styles.head}>
        <CloudDownload size={15} aria-hidden />
        <strong>{t('upstreamBehindTitle', { name: targetName, count: state.behind || commits.length })}</strong>
      </div>
      <p className={styles.copy}>{t('upstreamBehindCopy')}</p>
      {commits.length ? (
        <ul className={styles.commits}>
          {commits.slice(0, SHOWN_COMMITS).map((line) => <li key={line}>{line}</li>)}
          {commits.length > SHOWN_COMMITS ? <li className={styles.more}>{t('upstreamMore', { count: (state.behind || commits.length) - SHOWN_COMMITS })}</li> : null}
        </ul>
      ) : null}
      {conflicts ? <p className={styles.note}>{t('upstreamConflictsLikely', { count: conflicts })}</p> : null}
      {dirtyFiles ? <p className={styles.note}>{t('upstreamDirtyNote', { count: dirtyFiles })}</p> : null}
      <div className={styles.actions}>
        <button type="button" className={`${builder.button} ${builder.primary}`} disabled={locked} onClick={() => { void act('merge'); }}>
          <GitMerge size={14} aria-hidden /> {t('upstreamUpdate')}
        </button>
      </div>
    </div>
  );
}
