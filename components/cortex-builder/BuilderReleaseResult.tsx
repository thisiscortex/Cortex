'use client';

// The finished-release view of the Builder release studio: one card per
// platform with direct download links, the install command for each, and the
// build log folded away. The card of the other platform follows the GitHub
// Actions build Builder started beside the local one: Windows from a Mac
// (lib/builder/windows-cloud.ts), macOS from a Windows PC (lib/builder/macos-cloud.ts).

import { Apple, Check, CheckCircle2, ChevronRight, ExternalLink, FileText, Loader2, RotateCcw, TriangleAlert } from 'lucide-react';
import { BuilderArchitectureResults } from './BuilderArchitectureResults';
import { CloudLane } from './BuilderReleaseProgress';
import { MacosCloudCard } from './MacosCloudCard';
import { CopyCommand, DownloadRow, WINDOWS_PENDING, WindowsMark, relativeTime, releaseAsset } from './releaseParts';
import styles from './releaseResult.module.css';
import type { BuilderJob, BuilderWindowsBuild } from './types';

interface Props {
  job: BuilderJob;
  busy: boolean;
  onOpenUrl: (url: string) => void;
  /** Absent when the release has no log file to reveal. */
  onRevealLog?: () => void;
  onRetryWindows: () => void;
  onCancelWindows: () => void;
  onRetryMacos?: () => void;
  onCancelMacos?: () => void;
  /** Subtitle of the macOS card; a mini app builds one architecture, on this Mac. */
  macLabel?: string;
  logRef: React.RefObject<HTMLDivElement | null>;
}


function WindowsCard({ windows, busy, onOpenUrl, onRetry, builtHere = false }: {
  windows: BuilderWindowsBuild | null;
  busy: boolean;
  onOpenUrl: (url: string) => void;
  onRetry: () => void;
  /** Built by this Windows PC rather than on GitHub Actions. */
  builtHere?: boolean;
}) {
  const state = windows?.state || 'unavailable';
  const pending = state in WINDOWS_PENDING;
  const exe = windows?.assets.find((entry) => /-(?:Installer|win-x64)\.exe$/i.test(entry.name));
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

  return (
    <article className={styles.platform} data-state={state}>
      <header className={styles.platformHead}>
        <span className={styles.platformIcon}><WindowsMark /></span>
        <div className={styles.platformTitle}>
          <h4>Windows</h4>
          <span>{builtHere ? 'x64 · built on this PC' : 'x64 · built on GitHub Actions'}</span>
        </div>
        {badge}
      </header>

      {state === 'completed' ? (
        <>
          {exe ? (
            <div className={styles.downloads}>
              <DownloadRow label="Installer" hint="installs the newest release" file={exe} primary onOpenUrl={onOpenUrl} />
            </div>
          ) : (
            <p className={styles.note}>This source&apos;s workflow builds no .exe installer yet: sync the source again to update it.</p>
          )}
          {windows?.command ? <CopyCommand label="Install this version in PowerShell" command={windows.command} /> : (
            <p className={styles.note}>The release repository is private: download while signed in to GitHub.</p>
          )}
        </>
      ) : (
        <div className={styles.waiting}>
          {pending ? (
            <div className={styles.indeterminate} aria-hidden><span /></div>
          ) : null}
          <p className={state === 'failed' ? styles.detailError : styles.detail}>
            {windows?.detail || 'This release has no Windows build.'}
          </p>
          <div className={styles.actions}>
            {windows?.runUrl ? (
              <button type="button" className={styles.linkButton} onClick={() => onOpenUrl(windows.runUrl!)}>
                <ExternalLink size={13} aria-hidden /> View run on GitHub
              </button>
            ) : null}
            {!pending && windows ? (
              <button type="button" className={styles.linkButton} disabled={busy} onClick={onRetry}>
                <RotateCcw size={13} aria-hidden /> {state === 'quota' ? 'Try again' : state === 'canceled' ? 'Build Windows again' : windows.built ? 'Add to the release again' : 'Retry Windows build'}
              </button>
            ) : null}
          </div>
        </div>
      )}
    </article>
  );
}

export function BuilderReleaseResult({ job, busy, onOpenUrl, onRevealLog, onRetryWindows, onCancelWindows, onRetryMacos, onCancelMacos, macLabel, logRef }: Props) {
  const result = job.result || {};
  const assets = (result.assets || {}) as Record<string, unknown>;
  const releaseUrl = typeof result.releaseUrl === 'string' ? result.releaseUrl : null;
  const repo = typeof result.repo === 'string' ? result.repo : job.publishRepo || job.repo;
  const tag = typeof result.tag === 'string' ? result.tag : job.tag;
  const dmg = releaseAsset(assets.dmg, repo, tag);
  // A Mac release carries the macOS apps; a Windows PC releases Windows only.
  const hasMac = Boolean(assets['app-arm64'] || assets['app-x64'] || assets.dmg);
  const localExe = releaseAsset(assets.exe, repo, tag);
  const localWindows: BuilderWindowsBuild | null = !hasMac && (localExe || releaseAsset(assets.app, repo, tag)) ? {
    state: 'completed',
    detail: null,
    sourceRepo: job.repo,
    publishRepo: repo,
    tag,
    commit: job.commit,
    dispatchedAt: null,
    runId: null,
    runUrl: null,
    assets: localExe ? [localExe] : [],
    command: job.commands?.pinned || null,
    updatedAt: job.completedAt || 0,
  } : null;
  const windowsReady = job.windows?.state === 'completed';
  const windowsPending = Boolean(job.windows && ['dispatching', 'queued', 'running', 'publishing'].includes(job.windows.state));
  const macosPending = Boolean(job.macos && ['dispatching', 'queued', 'running', 'publishing'].includes(job.macos.state));
  const platformsLine = hasMac
    ? (windowsReady ? 'macOS + Windows' : windowsPending ? 'macOS ready, Windows building' : 'macOS')
    : (job.macos?.state === 'completed' ? 'Windows + macOS' : macosPending ? 'Windows ready, macOS building' : 'Windows');

  return (
    <div className={styles.result}>
      <section className={styles.hero}>
        <span className={styles.heroMark}><CheckCircle2 size={26} aria-hidden /></span>
        <div className={styles.heroText}>
          <h3>
            {job.tag} is published
          </h3>
          <p>
            {repo}
            <span className={styles.dot}>·</span>
            <code>{job.commit.slice(0, 7)}</code>
            <span className={styles.dot}>·</span>
            {relativeTime(job.completedAt)}
            <span className={styles.dot}>·</span>
            {platformsLine}
          </p>
        </div>
        {releaseUrl ? (
          <button type="button" className={styles.heroButton} onClick={() => onOpenUrl(releaseUrl)}>
            Open release <ExternalLink size={14} aria-hidden />
          </button>
        ) : null}
      </section>

      <div className={styles.platforms}>
        {hasMac ? (
        <article className={styles.platform} data-state="completed">
          <header className={styles.platformHead}>
            <span className={styles.platformIcon}><Apple size={18} aria-hidden /></span>
            <div className={styles.platformTitle}>
              <h4>macOS</h4>
              <span>{macLabel ?? 'Apple Silicon + Intel · built on this Mac'}</span>
            </div>
            <span className={`${styles.badge} ${styles.badgeOk}`}><Check size={12} aria-hidden /> Ready</span>
          </header>
          {dmg ? (
            <div className={styles.downloads}>
              <DownloadRow label="Installer" hint="installs the newest release" file={dmg} primary onOpenUrl={onOpenUrl} />
            </div>
          ) : (
            <p className={styles.note}>No installer for this release: turn on &ldquo;Build a DMG installer&rdquo; for the next one.</p>
          )}
          {job.commands ? <CopyCommand label="Install this version in Terminal" command={job.commands.pinned} /> : null}
          {job.commands?.note ? <p className={styles.note}>{job.commands.note}</p> : null}
        </article>
        ) : null}

        {/* Shown only when this release asked for a Windows build. */}
        {job.windows && windowsPending ? (
          // Still building after macOS was published: keep the live lane.
          <CloudLane build={job.windows} running={false} busy={busy} onOpenUrl={onOpenUrl} onCancel={onCancelWindows} />
        ) : job.windows ? (
          <WindowsCard windows={job.windows} busy={busy} onOpenUrl={onOpenUrl} onRetry={onRetryWindows} />
        ) : localWindows ? (
          <WindowsCard windows={localWindows} busy={busy} onOpenUrl={onOpenUrl} onRetry={onRetryWindows} builtHere />
        ) : null}

        {/* A Windows PC's release that asked for macOS on GitHub Actions. */}
        {job.macos && macosPending ? (
          <CloudLane platform="macos" build={job.macos} running={false} busy={busy} onOpenUrl={onOpenUrl} onCancel={onCancelMacos} />
        ) : job.macos ? (
          <MacosCloudCard macos={job.macos} busy={busy} onOpenUrl={onOpenUrl} onRetry={onRetryMacos ?? (() => {})} />
        ) : null}
      </div>

      <details className={styles.logDetails}>
        <summary>
          <ChevronRight size={14} aria-hidden /> Build log
          <span className={styles.logSpacer} />
          {onRevealLog ? (
            <span
              role="button"
              tabIndex={0}
              className={styles.logReveal}
              onClick={(event) => { event.preventDefault(); onRevealLog(); }}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); onRevealLog(); } }}
            >
              <FileText size={13} aria-hidden /> Reveal in Finder
            </span>
          ) : null}
        </summary>
        <BuilderArchitectureResults result={job.result} />
        <div className={styles.log} ref={logRef}>{job.tail || 'No build output.'}</div>
      </details>
    </div>
  );
}
