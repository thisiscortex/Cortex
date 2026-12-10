'use client';

// The macOS card of a release made on a Windows PC: the apps built on GitHub
// Actions (lib/builder/macos-cloud.ts) once they joined the release, or why
// they did not, with a retry. Presentational: props in, callbacks out.

import { Apple, Check, ExternalLink, Loader2, RotateCcw, TriangleAlert } from 'lucide-react';
import { CopyCommand, DownloadRow, WINDOWS_PENDING } from './releaseParts';
import styles from './releaseResult.module.css';
import type { BuilderCloudBuild } from './types';

const ARCH_ZIPS = [
  { pattern: /-arm64\.zip$/i, label: 'Apple Silicon', hint: 'M1 and newer' },
  { pattern: /-x64\.zip$/i, label: 'Intel', hint: 'older Macs' },
];

export function MacosCloudCard({ macos, busy, onOpenUrl, onRetry }: {
  macos: BuilderCloudBuild;
  busy: boolean;
  onOpenUrl: (url: string) => void;
  onRetry: () => void;
}) {
  const state = macos.state;
  const pending = state in WINDOWS_PENDING;
  const badge = state === 'completed'
    ? <span className={`${styles.badge} ${styles.badgeOk}`}><Check size={12} aria-hidden /> Ready</span>
    : pending
      ? <span className={`${styles.badge} ${styles.badgeBusy}`}><Loader2 size={12} className={styles.spin} aria-hidden /> {WINDOWS_PENDING[state]}</span>
      : state === 'quota'
        ? <span className={`${styles.badge} ${styles.badgeWarn}`}><TriangleAlert size={12} aria-hidden /> Skipped</span>
        : state === 'failed'
          ? <span className={`${styles.badge} ${styles.badgeError}`}><TriangleAlert size={12} aria-hidden /> Failed</span>
          : state === 'canceled'
            ? <span className={styles.badge}>Cancelled</span>
            : <span className={styles.badge}>Not built</span>;
  const zips = ARCH_ZIPS
    .map((arch) => ({ ...arch, file: macos.assets.find((entry) => !/-win-/i.test(entry.name) && arch.pattern.test(entry.name)) }))
    .filter((arch) => arch.file);

  return (
    <article className={styles.platform} data-state={state}>
      <header className={styles.platformHead}>
        <span className={styles.platformIcon}><Apple size={18} aria-hidden /></span>
        <div className={styles.platformTitle}>
          <h4>macOS</h4>
          <span>Apple Silicon + Intel · built on GitHub Actions</span>
        </div>
        {badge}
      </header>

      {state === 'completed' ? (
        <>
          <div className={styles.downloads}>
            {zips.map((arch, index) => (
              <DownloadRow key={arch.label} label={arch.label} hint={arch.hint} file={arch.file!} primary={index === 0} onOpenUrl={onOpenUrl} />
            ))}
          </div>
          {macos.command ? <CopyCommand label="Install this version in Terminal" command={macos.command} /> : (
            <p className={styles.note}>The release repository is private: download while signed in to GitHub.</p>
          )}
          <p className={styles.note}>Built unsigned: macOS asks before the first open.</p>
        </>
      ) : (
        <div className={styles.waiting}>
          {pending ? <div className={styles.indeterminate} aria-hidden><span /></div> : null}
          <p className={state === 'failed' ? styles.detailError : styles.detail}>
            {macos.detail || 'This release has no macOS build.'}
          </p>
          <div className={styles.actions}>
            {macos.runUrl ? (
              <button type="button" className={styles.linkButton} onClick={() => onOpenUrl(macos.runUrl!)}>
                <ExternalLink size={13} aria-hidden /> View run on GitHub
              </button>
            ) : null}
            {!pending ? (
              <button type="button" className={styles.linkButton} disabled={busy} onClick={onRetry}>
                <RotateCcw size={13} aria-hidden /> {state === 'quota' ? 'Try again' : state === 'canceled' ? 'Build macOS again' : macos.built ? 'Add to the release again' : 'Retry macOS build'}
              </button>
            ) : null}
          </div>
        </div>
      )}
    </article>
  );
}
