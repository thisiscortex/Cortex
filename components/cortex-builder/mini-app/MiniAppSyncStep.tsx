'use client';

// Step 3, Sync source: the same view as Cortex's (SyncFlow). Builder writes the
// packaging files into the mini app's own folder and pushes that folder to a
// repository in the user's GitHub account; the step says so before the first
// push. Releases are built from GitHub, so the first push cannot be skipped.

import { useEffect } from 'react';
import { AlertTriangle, ArrowRight, Loader2, UploadCloud } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { miniAppSyncFixable } from '@/lib/builder/miniapps/fix-request';
import { SyncFlow, type SyncState } from '../SyncFlow';
import { MiniAppAskFix } from './MiniAppAskFix';
import builder from '../builder.module.css';
import studio from '../studio.module.css';
import styles from './miniApp.module.css';
import type { MiniAppSummary } from './useMiniApps';
import type { MiniAppReleaseHook } from './useMiniAppRelease';

interface MiniAppSyncStepProps {
  account: string | null;
  selected: MiniAppSummary | null;
  release: MiniAppReleaseHook;
  onContinue: () => void;
  /** Hands a failure the app's code must fix to the agent. */
  onAskFix: (problem: string) => void;
}

export function MiniAppSyncStep({ account, selected, release, onContinue, onAskFix }: MiniAppSyncStepProps) {
  const t = useTranslations('cortexBuilderMiniApp');
  const tb = useTranslations('cortexBuilder');
  const { repo, syncResult, busy, error, errorCode } = release;
  // GitHub already holds other commits: the user decides whether to replace them.
  const needsOverwrite = errorCode === 'REMOTE_HAS_OTHER_COMMITS';
  const repoName = syncResult?.repo ?? repo ?? `${account ?? 'you'}/${t('syncRepoPending')}`;
  const last = syncResult?.commit ?? release.syncedCommit;
  const synced = Boolean(last);
  const canSync = Boolean(account && selected?.entry) && busy === null;
  const { head, dirtyFiles, refresh } = release;
  const state: SyncState = !synced ? 'never' : dirtyFiles ? 'changes' : head && head !== last ? 'commits' : 'synced';
  // Pushing is the next thing to do while GitHub lacks something the folder has.
  const behind = state === 'changes' || state === 'commits';

  // The folder is edited outside Builder (the chat, an editor), so look again on arrival and on return.
  useEffect(() => {
    const look = () => { void refresh(); };
    look();
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [refresh, selected?.key]);

  return (
    <section className={builder.section}>
      <SyncFlow
        sourceName={selected?.name ?? t('syncLocal')}
        branch="main"
        commit={head ?? last}
        dirtyFiles={dirtyFiles}
        repository={repoName}
        lastSynced={last}
        state={state}
        firstSyncRequired={!synced}
      />

      {!account ? <div className={styles.libraryEmpty}>{t('connectMissing')}</div> : null}
      {!selected ? <div className={styles.libraryEmpty}>{t('syncPickApp')}</div> : null}
      {selected && !selected.entry ? <div className={styles.libraryEmpty}>{t('syncNoEntry')}</div> : null}
      {selected?.entry ? <div className={styles.passHint}>{t('syncInPlace', { path: selected.path.replace(/^\/Users\/[^/]+/, '~') })}</div> : null}
      {error ? <div className={styles.generateError} role="alert"><AlertTriangle size={14} aria-hidden /> {error}</div> : null}
      {error && selected && miniAppSyncFixable(errorCode) ? <MiniAppAskFix onAsk={() => onAskFix(error)} /> : null}
      {needsOverwrite ? <div className={styles.passHint}>{t('syncReplaceHint')}</div> : null}
      {syncResult?.backupBranch ? <div className={styles.passHint}>{t('syncBackupKept', { branch: syncResult.backupBranch })}</div> : null}

      <div className={studio.footer}>
        <span className={studio.spacer} />
        {needsOverwrite ? (
          <button type="button" className={`${builder.button} ${builder.primary}`} disabled={!canSync} onClick={() => void release.sync(true)}>
            {busy === 'sync' ? <Loader2 size={15} className={styles.spin} aria-hidden /> : <UploadCloud size={15} aria-hidden />} {t('btnSyncReplace')}
          </button>
        ) : synced ? (
          <>
            <button type="button" className={`${builder.button} ${behind ? builder.primary : builder.ghost}`} disabled={!canSync} onClick={() => void release.sync()}>
              {busy === 'sync' ? <Loader2 size={15} className={styles.spin} aria-hidden /> : <UploadCloud size={15} aria-hidden />} {behind ? tb('syncPushTo', { repo: repoName }) : tb('syncPushAgain')}
            </button>
            <button type="button" className={`${builder.button} ${behind ? builder.ghost : builder.primary}`} disabled={busy !== null} onClick={onContinue}>
              {tb('syncContinue')} <ArrowRight size={14} aria-hidden />
            </button>
          </>
        ) : (
          <button type="button" className={`${builder.button} ${builder.primary}`} disabled={!canSync} onClick={() => void release.sync()}>
            {busy === 'sync' ? <Loader2 size={15} className={styles.spin} aria-hidden /> : <UploadCloud size={15} aria-hidden />}{' '}
            {repo ? tb('syncPushTo', { repo }) : t('btnSync')}
          </button>
        )}
      </div>
    </section>
  );
}
