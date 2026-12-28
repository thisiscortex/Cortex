'use client';

// A release in progress (or one that stopped short): one lane per platform, so
// the GitHub Actions build of the other platform (Windows from a Mac, macOS from
// a Windows PC) is visible from the first second, not only once the local
// release is published. Phases come from the driver's CORTEX_BUILDER_PHASE lines
// (job.phase) and the cloud records (job.windows / job.macos) that
// lib/builder/cloud-build.ts advances.

import { useEffect, useRef, useState } from 'react';
import { Apple, Ban, Check, ChevronRight, CircleAlert, CircleSlash, CloudDownload, ExternalLink, FileText, Loader2, Rocket, RotateCcw, Square, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { WINDOWS_PENDING_KEY, WindowsMark, elapsed, failureExcerpt } from './releaseParts';
import result from './releaseResult.module.css';
import styles from './releaseProgress.module.css';
import type { BuilderCloudBuild, BuilderJob } from './types';

interface Props {
  job: BuilderJob;
  /** This host is a Windows PC: the local lane builds Windows, not macOS. */
  windowsHost: boolean;
  busy: boolean;
  onOpenUrl: (url: string) => void;
  onStop: () => void;
  onRetry: () => void;
  /** Set when the job's commit is no longer what the source repository holds:
   *  a retry would be refused, so a new release from `commit` replaces it. */
  retryBlock?: { reason: 'source-moved'; commit: string } | null;
  onNewRelease?: () => void;
  /** Opens step 3, where the source can take the official source's fixes. */
  onUpdateSource?: () => void;
  /** Absent when the release has no log file to reveal. */
  onRevealLog?: () => void;
  onCancelWindows: () => void;
  onCancelMacos?: () => void;
  logRef: React.RefObject<HTMLDivElement | null>;
}


/** Coarse stage of a driver phase line; unknown phases count as building. */
export function localStage(phase: string): number {
  if (/^(validating|stamping|installing|opening)/i.test(phase)) return 0;
  if (/^(packaging|building (dmg|exe)|uploading to release)/i.test(phase)) return 2;
  if (/^(publishing|verifying build output|cleaning|release published)/i.test(phase)) return 3;
  return 1;
}

function cloudStage(state: BuilderCloudBuild['state']): number {
  return { dispatching: 0, queued: 1, running: 2, publishing: 3, completed: 4 }[state as string] ?? 0;
}

function Stepper({ stages, current, failed }: { stages: string[]; current: number; failed?: boolean }) {
  return (
    <ol className={styles.stepper}>
      {stages.map((name, index) => {
        const state = index < current ? 'done' : index === current ? (failed ? 'failed' : 'active') : 'todo';
        return (
          <li key={name} className={styles.step} data-state={state}>
            <span className={styles.stepDot}>
              {state === 'done' ? <Check size={10} strokeWidth={3.2} aria-hidden /> : null}
            </span>
            <span className={styles.stepName}>{name}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Lane({ icon, title, subtitle, badge, children, state }: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  badge: React.ReactNode;
  children: React.ReactNode;
  state: string;
}) {
  return (
    <article className={`${result.platform} ${styles.lane}`} data-state={state}>
      <header className={result.platformHead}>
        <span className={result.platformIcon}>{icon}</span>
        <div className={result.platformTitle}>
          <h4>{title}</h4>
          <span>{subtitle}</span>
        </div>
        {badge}
      </header>
      {children}
    </article>
  );
}

const busyBadge = (label: string) => (
  <span className={`${result.badge} ${result.badgeBusy}`}><Loader2 size={12} className={result.spin} aria-hidden /> {label}</span>
);

/** Stopping a GitHub Actions run cannot be undone, so the first click only arms it. */
function CancelRunButton({ disabled, onCancel }: { disabled: boolean; onCancel: () => void }) {
  const ui = useTranslations('interfaceLabels');
  const [armed, setArmed] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  const click = () => {
    if (!armed) {
      setArmed(true);
      timer.current = window.setTimeout(() => setArmed(false), 4000);
      return;
    }
    if (timer.current) window.clearTimeout(timer.current);
    setArmed(false);
    onCancel();
  };
  return (
    <button
      type="button"
      className={`${result.linkButton} ${armed ? styles.cancelArmed : ''}`}
      disabled={disabled}
      onClick={click}
      title={ui('cancelRunHint')}
    >
      <Ban size={13} aria-hidden /> {armed ? ui('clickAgainToCancel') : ui('cancel')}
    </button>
  );
}

const CLOUD_LANE = {
  windows: { title: 'Windows', subtitle: 'x64', local: 'macOS', icon: () => <WindowsMark /> },
  macos: { title: 'macOS', subtitle: 'Apple Silicon + Intel', local: 'Windows', icon: () => <Apple size={18} aria-hidden /> },
} as const;

/** A GitHub Actions build as a live lane; the result view reuses it while that
 *  platform is still building after the local release was published. */
export function CloudLane({ platform = 'windows', build: windows, running, busy = false, onOpenUrl, onCancel }: {
  platform?: keyof typeof CLOUD_LANE;
  build: BuilderCloudBuild;
  running: boolean;
  busy?: boolean;
  onOpenUrl: (url: string) => void;
  /** Shown while the run can still be stopped (not once it is copying the installer). */
  onCancel?: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('cortexBuilder');
  const duration = (since: number | null | undefined, now?: number) => elapsed(since, {
    sec: s => t('elSec', { s }), minSec: (m, s) => t('elMinSec', { m, s }),
  }, now);
  const failed = ['failed', 'quota', 'unavailable', 'canceled'].includes(windows.state);
  const done = windows.state === 'completed';
  const lane = CLOUD_LANE[platform];
  const waitingForLocal = windows.state === 'publishing' && running && !windows.createsRelease;
  const cancellable = ['queued', 'running'].includes(windows.state);
  const badge = done
    ? <span className={`${result.badge} ${result.badgeOk}`}><Check size={12} aria-hidden /> {ui('ready')}</span>
    : windows.state === 'canceled'
      ? <span className={result.badge}><CircleSlash size={12} aria-hidden /> {ui('cancelled')}</span>
    : failed
      ? <span className={`${result.badge} ${windows.state === 'quota' ? result.badgeWarn : result.badgeError}`}><TriangleAlert size={12} aria-hidden /> {windows.state === 'quota' ? ui('skipped') : ui('failed')}</span>
      : busyBadge(waitingForLocal ? t('rpWaitingFor', { lane: lane.local }) : t(WINDOWS_PENDING_KEY[windows.state] || 'winStarting'));
  return (
    <Lane icon={lane.icon()} title={lane.title} subtitle={t('cloudPlatform', { platform: lane.subtitle })} badge={badge} state={windows.state}>
      {windows.state === 'canceled' ? null : <Stepper stages={[t('stageStart'), t('stageQueue'), t('stageBuild'), t('stagePublish')]} current={cloudStage(windows.state)} failed={failed} />}
      <p className={failed && windows.state !== 'canceled' ? result.detailError : styles.phase}>
        {windows.detail || ui('startingTheValueBuildOnGitHubActions', { value: lane.title })}
      </p>
      <div className={styles.laneFoot}>
        <span className={styles.meta}>
          {windows.dispatchedAt ? t('rpStartedAgo', { e: duration(windows.dispatchedAt) }) : t('rpUsesMinutes')}
        </span>
        <span className={styles.laneActions}>
          {cancellable && onCancel ? <CancelRunButton disabled={busy} onCancel={onCancel} /> : null}
          {windows.runUrl ? (
            <button type="button" className={result.linkButton} onClick={() => onOpenUrl(windows.runUrl!)}>
              <ExternalLink size={13} aria-hidden /> {ui('viewRun')} </button>
          ) : null}
        </span>
      </div>
    </Lane>
  );
}

const ARCH_LABEL = { both: 'Apple Silicon + Intel', arm64: 'Apple Silicon', x64: 'Intel' } as const;

export function BuilderReleaseProgress({ job, windowsHost, busy, onOpenUrl, onStop, onRetry, retryBlock, onNewRelease, onUpdateSource, onRevealLog, onCancelWindows, onCancelMacos, logRef }: Props) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('cortexBuilder');
  const duration = (since: number | null | undefined, now?: number) => elapsed(since, {
    sec: s => t('elSec', { s }), minSec: (m, s) => t('elMinSec', { m, s }),
  }, now);
  const running = job.state === 'running';
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  // A Windows PC building on GitHub Actions has no local lane.
  const localLane = !job.windows?.createsRelease;
  const stage = localStage(job.phase);
  const lastLine = job.tail.trim().split('\n').filter(Boolean).at(-1) || '';
  const cause = running ? null : failureExcerpt(job.tail);
  const moved = !running && retryBlock?.reason === 'source-moved' && onNewRelease ? retryBlock : null;

  return (
    <div className={styles.progress}>
      <section className={styles.head} data-state={job.state} aria-busy={running}>
        <span className={styles.headMark}>
          {running ? <Loader2 size={22} className={result.spin} aria-hidden /> : <CircleAlert size={22} aria-hidden />}
        </span>
        <div className={styles.headText}>
          <h3>{running ? ui('releasingValue', { value: job.tag }) : job.state === 'stopped' ? ui('valueWasStopped', { value: job.tag }) : ui('valueDidNotFinish', { value: job.tag })}</h3>
          <p>
            {running
              ? t('rpRunningFor', { e: duration(job.startedAt, now) })
              : moved ? ui('yourSourceHasMovedOnToValue', { value: moved.commit.slice(0, 7) }) : ui('retryBuildsTheSameVersionAgain')}
            <span className={result.dot}>·</span>
            <code>{job.commit.slice(0, 7)}</code>
            {job.windows || job.macos ? <><span className={result.dot}>·</span>{localLane ? ui('macOSAndWindowsBuildAtTheSameTime') : ui('windowsOnGitHubActions')}</> : null}
          </p>
        </div>
        {running ? (
          <button
            type="button"
            className={styles.stop}
            onClick={onStop}
            title={job.windows || job.macos ? ui('stopAllBuildsHint') : ui('stopsThisRelease')}
          >
            <Square size={12} aria-hidden /> {ui('stop')} </button>
        ) : moved ? (
          <button type="button" data-user-only className={result.heroButton} disabled={busy} onClick={onNewRelease} title={ui('retryVersionHint', { value: job.commit.slice(0, 7), other: moved.commit.slice(0, 7) })}>
            <Rocket size={14} aria-hidden /> {ui('newReleaseFrom')} {moved.commit.slice(0, 7)}
          </button>
        ) : (
          <button type="button" data-user-only className={result.heroButton} disabled={busy} onClick={onRetry}>
            <RotateCcw size={14} aria-hidden /> {ui('retry')} {job.tag}
          </button>
        )}
      </section>

      {job.error ? <p className={styles.error}>{job.error}</p> : null}
      {cause && cause !== job.error ? (
        <p className={styles.cause} title={cause}><span className={styles.causeLabel}>{ui('whereItStopped')}</span><code>{cause}</code></p>
      ) : null}
      {!running && !moved && onUpdateSource ? (
        <p className={styles.hint}>
          {ui('checkSourceHint')}{' '}
          <button type="button" className={styles.hintLink} disabled={busy} onClick={onUpdateSource}>
            <CloudDownload size={12} aria-hidden /> {ui('checkForOfficialUpdates')} </button>
        </p>
      ) : null}

      <div className={result.platforms}>
        {localLane ? (
          <Lane
            icon={windowsHost ? <WindowsMark /> : <Apple size={18} aria-hidden />}
            title={windowsHost ? 'Windows' : 'macOS'}
            subtitle={windowsHost ? ui('x64OnThisPC') : ui('valueOnThisMac', { value: ARCH_LABEL[job.macArch || 'both'] })}
            state={running ? 'running' : 'failed'}
            badge={running
              ? busyBadge([t('preparingBuild'), t('winBuilding'), t('packagingBuild'), t('publishingBuild')][stage])
              : <span className={`${result.badge} ${result.badgeError}`}><TriangleAlert size={12} aria-hidden /> {job.state === 'stopped' ? ui('stopped') : ui('failed')}</span>}
          >
            {/* A failed job's phase is only "Build failed": the stage it stopped in is in the log. */}
            {running ? <Stepper stages={[t('stagePrepare'), t('stageBuild'), t('stagePackage'), t('stagePublish')]} current={stage} /> : null}
            {/* Keyed by content: a new phase or log line re-enters with a short
                fade, so a change is noticed without the row jumping. */}
            <p key={running ? job.phase : 'stopped'} className={styles.phase} aria-live="polite">
              {running ? job.phase : ui('openTheBuildLogToSeeWhereItStopped')}
            </p>
            {running && lastLine ? <p key={lastLine} className={styles.lastLine} title={lastLine}>{lastLine}</p> : null}
          </Lane>
        ) : null}
        {/* While the release runs, the Stop button above stops both halves; a
            cloud build left running after it gets its own Cancel. */}
        {job.windows ? <CloudLane build={job.windows} running={running} busy={busy} onOpenUrl={onOpenUrl} onCancel={running ? undefined : onCancelWindows} /> : null}
        {job.macos ? <CloudLane platform="macos" build={job.macos} running={running} busy={busy} onOpenUrl={onOpenUrl} onCancel={running ? undefined : onCancelMacos} /> : null}
      </div>

      <details className={result.logDetails}>
        <summary>
          <ChevronRight size={14} aria-hidden /> {ui('buildLog')} <span className={result.logSpacer} />
          {onRevealLog ? (
            <span
              role="button"
              tabIndex={0}
              className={result.logReveal}
              onClick={(event) => { event.preventDefault(); onRevealLog(); }}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); onRevealLog(); } }}
            >
              <FileText size={13} aria-hidden /> {ui('revealInFinder')} </span>
          ) : null}
        </summary>
        <div className={result.log} ref={logRef}>{job.tail || ui('waitingForBuildOutput')}</div>
      </details>
    </div>
  );
}
