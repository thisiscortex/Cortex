'use client';

// Step 3's picture of what a sync does: the local checkout on the left, the
// GitHub repository on the right, one arrow (a sync only ever pushes), and a
// single status line saying whether GitHub already has the latest code, or
// holds history this source lacks (then BuilderApp swaps in the replace actions).
// When GitHub has no branch yet the line also says why the first push is
// required: releases are built from GitHub, so step 3 then has no Skip.
// Presentational only: BuilderApp works out the state and owns the actions.

import { ArrowRight, Check, Cloud, FolderCode, GitBranch, GitCommitHorizontal, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './studio.module.css';

export type SyncState = 'synced' | 'changes' | 'commits' | 'never' | 'diverged';

interface SyncFlowProps {
  sourceName: string;
  branch: string | null;
  commit: string | null;
  dirtyFiles: number;
  repository: string;
  /** Commit GitHub received on the last sync, if any. */
  lastSynced: string | null;
  state: SyncState;
  /** GitHub has no default branch yet, so this push cannot be skipped. */
  firstSyncRequired?: boolean;
}

export function SyncFlow({ sourceName, branch, commit, dirtyFiles, repository, lastSynced, state, firstSyncRequired = false }: SyncFlowProps) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('cortexBuilder');
  const synced = state === 'synced';
  const diverged = state === 'diverged';
  const statusText = synced
    ? t('syncUpToDate')
    : diverged
      ? t('syncDiverged')
      : state === 'changes'
      ? t('syncPending', { count: dirtyFiles })
      : state === 'commits' ? t('syncPendingCommits')
      : firstSyncRequired ? t('syncFirstTitle') : t('syncNotYet');
  const detail = state === 'never' && firstSyncRequired ? t('syncFirstHint', { repo: repository }) : null;

  return (
    <div className={styles.syncFlow}>
      <div className={styles.syncNodes}>
        <div className={styles.syncNode}>
          <span className={styles.flowIcon}><FolderCode size={22} aria-hidden /></span>
          <span className={styles.syncNodeTitle}>{sourceName}</span>
          <span className={styles.syncNodeMeta}>
            <GitBranch size={12} aria-hidden /> {branch || ui('detached')}
            {commit ? <><span aria-hidden>·</span><GitCommitHorizontal size={12} aria-hidden /> {commit.slice(0, 7)}</> : null}
          </span>
          <span className={`${styles.chip} ${dirtyFiles ? styles.chipWarn : styles.chipOk}`}>
            {dirtyFiles ? <TriangleAlert size={12} aria-hidden /> : <Check size={12} aria-hidden />}
            {dirtyFiles ? t('metaUncommitted', { count: dirtyFiles }) : t('metaClean')}
          </span>
        </div>

        <div className={`${styles.syncArrow}${synced ? ` ${styles.syncArrowIdle}` : ''}${diverged ? ` ${styles.syncArrowBlocked}` : ''}`} aria-hidden>
          <span className={styles.syncArrowLabel}>{t('syncArrow')}</span>
          <span className={styles.syncArrowLine}><ArrowRight size={16} /></span>
        </div>

        <div className={styles.syncNode}>
          <span className={styles.flowIcon}><Cloud size={22} aria-hidden /></span>
          <span className={styles.syncNodeTitle} title={repository}>{repository}</span>
          <span className={styles.syncNodeMeta}>
            <GitCommitHorizontal size={12} aria-hidden />
            {diverged
              ? t('syncDivergedShort')
              : lastSynced ? `${t('syncLast')} ${lastSynced.slice(0, 7)}` : t('syncNotYet')}
          </span>
          <span className={`${styles.chip}${synced ? ` ${styles.chipOk}` : ''}`}>
            {synced ? <Check size={12} aria-hidden /> : <Cloud size={12} aria-hidden />}
            GitHub
          </span>
        </div>
      </div>

      <div className={`${styles.syncStatus} ${synced ? styles.syncStatusOk : diverged ? styles.syncStatusDanger : styles.syncStatusWarn}`} role="status">
        {synced ? <Check size={14} aria-hidden /> : <TriangleAlert size={14} aria-hidden />}
        {detail ? (
          <span className={styles.syncStatusText}>
            <strong>{statusText}</strong>
            <span className={styles.syncStatusDetail}>{detail}</span>
          </span>
        ) : statusText}
      </div>
    </div>
  );
}
