'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import { displayTag } from '@/lib/version-tag';
import type { UpdateStatus } from '@/lib/app-updater';
import CliUpdatesSection from './CliUpdatesSection';
import CliAnythingSection from './cli-anything/CliAnythingSection';
import ClaudeDesktopHookToggle from './external-session/ClaudeDesktopHookToggle';
import { publishAutoUpdatePreferenceChanged } from './updater/autoUpdatePreference';
import { publishUpdateStarted } from './updater/updateStartedSignal';

interface AboutInfo {
  name?: string;
  packageName?: string;
  version?: string;
  description?: string;
  appId?: string;
  commit?: string;
  builtAt?: string;
  runtime?: {
    node?: string;
    electron?: string;
    next?: string;
    react?: string;
    platform?: string;
    arch?: string;
  };
}

interface UpdateData {
  current: string;
  latest: string | null;
  checkFailure?: 'empty' | 'access';
  updateAvailable: boolean;
  status: UpdateStatus;
}

/**
 * Shared state for the self-update flow: loads the version check, polls for
 * live progress while an update is running (resuming cleanly after the app is
 * relaunched mid-update), and starts the install.
 */
function useUpdater() {
  const [update, setUpdate] = useState<UpdateData | null>(null);
  const [checking, setChecking] = useState(true);
  const [starting, setStarting] = useState(false);

  const loadUpdate = useCallback(async () => {
    try {
      const r = await fetch('/api/update');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setUpdate(await r.json());
    } catch {
      // Leave the previous value in place on a transient failure (e.g. the
      // server is briefly gone while the app relaunches mid-update).
    } finally {
      setChecking(false);
    }
  }, []);

  // While an update is running, poll for live progress. The app may quit
  // partway through the bundle swap — polling simply resumes after relaunch.
  useEffect(() => {
    if (update?.status.state !== 'running') return;
    const id = setInterval(loadUpdate, 1500);
    return () => clearInterval(id);
  }, [update?.status.state, loadUpdate]);

  const startUpdate = useCallback(async () => {
    setStarting(true);
    // Reset any completed operation before `starting` makes the progress UI
    // visible. Otherwise a second update briefly reuses the previous run's
    // success/100% status, and the monotonic display smoother cannot decrease
    // it when the new detached installer reports its initial progress.
    setUpdate((prev) => (prev ? {
      ...prev,
      status: {
        state: 'running',
        progress: 0,
        phase: 'starting',
        error: null,
        log: [],
        logPath: prev.status.logPath,
      },
    } : prev));
    try {
      const r = await fetch('/api/update', { method: 'POST' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const status: UpdateStatus = await r.json();
      setUpdate((prev) => (prev ? { ...prev, status } : prev));
      publishUpdateStarted();
    } catch {
      /* the poll/next check will surface any error */
    } finally {
      setStarting(false);
    }
  }, []);

  return { update, checking, starting, loadUpdate, startUpdate, setChecking };
}

// If the running update's phase/progress hasn't moved for this long, the
// installer is most likely hung on a stalled network call rather than just
// working through a slow step — say so instead of leaving the bar frozen
// with no explanation.
const UPDATE_STALL_MS = 90 * 1000;
const UPDATE_PROGRESS_TICK_MS = 1000;
const UPDATE_PROGRESS_FAKE_LEAD = 10;

/**
 * Keep the bar moving between installer milestones without letting the
 * presentation get far ahead of persisted progress. Completion remains owned
 * by the updater log; synthetic progress never reaches 100%.
 */
function useDisplayedUpdateProgress(running: boolean, progress: number | undefined): number {
  const actual = Math.max(0, Math.min(100, Math.round(progress || 0)));
  const [displayed, setDisplayed] = useState(actual);
  const wasRunningRef = useRef(running);

  useEffect(() => {
    const justStarted = running && !wasRunningRef.current;
    wasRunningRef.current = running;
    setDisplayed((previous) => {
      if (!running || justStarted) return actual;
      return Math.max(previous, actual);
    });
  }, [actual, running]);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      setDisplayed((previous) => {
        const cap = Math.min(97, actual + UPDATE_PROGRESS_FAKE_LEAD);
        return previous < cap ? previous + 1 : previous;
      });
    }, UPDATE_PROGRESS_TICK_MS);
    return () => clearInterval(id);
  }, [actual, running]);

  return displayed;
}

function updateRestartNote(progress: number | undefined, t: any): string {
  return (progress || 0) >= 45
    ? t('restartNoteFinished', { product: ACTIVE_PRODUCT_PROFILE.marketingName })
    : t('restartNotePending', { product: ACTIVE_PRODUCT_PROFILE.marketingName });
}

function useUpdateStalled(running: boolean, phase: string | undefined, progress: number | undefined): boolean {
  const [stalled, setStalled] = useState(false);
  const lastRef = useRef<{ key: string; since: number }>({ key: '', since: Date.now() });

  useEffect(() => {
    if (!running) {
      setStalled(false);
      return;
    }
    const key = `${phase ?? ''}:${progress ?? 0}`;
    if (key !== lastRef.current.key) {
      lastRef.current = { key, since: Date.now() };
      setStalled(false);
    }
    const id = setInterval(() => {
      if (Date.now() - lastRef.current.since > UPDATE_STALL_MS) setStalled(true);
    }, 5000);
    return () => clearInterval(id);
  }, [running, phase, progress]);

  return stalled;
}

function updateBadge(update: UpdateData | null, t: any): { tone: string; label: string } | null {
  if (!update) return null;
  if (update.updateAvailable) return { tone: 'warn', label: t('badgeUpdate') };
  if (!update.latest) return null;
  return update.current
    ? { tone: 'ok', label: t('badgeUpToDate') }
    : { tone: 'muted', label: t('badgeLocal') };
}

// Standalone full-page version of the About content, meant to be loaded
// directly (same-origin) by the native About window in electron/main.js —
// unlike a plain native panel, this can call the app's own APIs, so it
// shares the exact self-update and CLI-updates flows the main app uses.
export default function AboutPage() {
  const t = useTranslations('about');
  const [info, setInfo] = useState<AboutInfo | null>(null);
  const [error, setError] = useState(false);
  const [autoUpdateEnabled, setAutoUpdateEnabled] = useState(false);
  const [autoUpdateError, setAutoUpdateError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const { update, checking, starting, loadUpdate, startUpdate, setChecking } = useUpdater();

  useEffect(() => {
    loadUpdate();
  }, [loadUpdate]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/about')
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: AboutInfo) => {
        if (!cancelled) setInfo(data);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/settings')
      .then((r) => r.json())
      .then((s) => {
        if (!cancelled) setAutoUpdateEnabled(s.autoUpdateEnabled === true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleAutoUpdate = useCallback(async (next: boolean) => {
    const previous = autoUpdateEnabled;
    setAutoUpdateEnabled(next);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoUpdateEnabled: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t('errorUpdateSetting'));
      setAutoUpdateEnabled(data.autoUpdateEnabled === true);
      publishAutoUpdatePreferenceChanged();
      return undefined;
    } catch (err) {
      const message = err instanceof Error ? err.message : t('errorUpdateSetting');
      console.error('Could not save autoUpdateEnabled:', err);
      setAutoUpdateEnabled(previous);
      return message;
    }
  }, [autoUpdateEnabled, t]);

  const runtime = info?.runtime;
  const builtAt = info?.builtAt
    ? new Date(info.builtAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    : undefined;
  const rows: Array<[string, string | undefined]> = [
    ['Build', info?.commit ? info.commit.slice(0, 7) : undefined],
    ['Built', builtAt],
    ['App ID', info?.appId],
    ['Electron', runtime?.electron],
    ['Next.js', runtime?.next],
    ['React', runtime?.react],
    ['Node.js', runtime?.node],
    ['Platform', runtime ? [runtime.platform, runtime.arch].filter(Boolean).join(' · ') : undefined],
  ];

  const visibleRows = rows.filter(([, value]) => value);
  const badge = updateBadge(update, t);

  const copySystemInfo = async () => {
    const lines = [
      info?.version ? `Version: ${info.version}` : undefined,
      ...visibleRows.map(([label, value]) => `${label}: ${value}`),
    ].filter(Boolean);
    try {
      const text = lines.join('\n');
      // The sandboxed About window has no web clipboard permission; its preload
      // bridges to the main process instead.
      const bridge = (window.claudeSessions as { copyText?: (value: string) => Promise<unknown> } | undefined)?.copyText;
      if (bridge) await bridge(text);
      else await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      console.error('Could not copy system info:', err);
    }
  };

  return (
    <div className="about-page">
      <div className="about-card" role="main" aria-label={t('aboutLabel')}>
        <header className="about-head">
          <img className="about-logo" src="/cortex-logo.png" alt="" />
          <div className="about-head-text">
            <div className="about-title-line">
              <span className="about-wordmark">{ACTIVE_PRODUCT_PROFILE.marketingName}</span>
              {info?.version && <span className="about-version">v{info.version}</span>}
              {badge && <span className={`about-badge ${badge.tone}`}>{badge.label}</span>}
            </div>
            {info?.description && <div className="about-desc">{info.description}</div>}
          </div>
        </header>

        <section className="about-group" aria-label={t('systemInfo')}>
          <div className="about-group-head">
            <h2 className="about-group-title">{t('systemInfo')}</h2>
            {visibleRows.length > 0 && (
              <button type="button" className="about-update-link" onClick={copySystemInfo}>
                {copied ? t('copied') : t('copy')}
              </button>
            )}
          </div>
          {error && !info ? (
            <div className="about-error">{t('errorLoadInfo')}</div>
          ) : (
            <dl className="about-grid">
              {visibleRows.map(([label, value]) => (
                <div className="about-row" key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <section className="about-group" aria-label={t('updatesHeading')}>
          <h2 className="about-group-title">{t('updatesHeading')}</h2>
          <UpdateSection
            t={t}
            update={update}
            checking={checking}
            starting={starting}
            onUpdateNow={startUpdate}
            onRecheck={() => { setChecking(true); loadUpdate(); }}
          />
          <label className="about-update-auto">
            <input
              type="checkbox"
              checked={autoUpdateEnabled}
              onChange={async (e) => {
                const next = e.target.checked;
                setAutoUpdateError(null);
                const err = await toggleAutoUpdate(next);
                if (err) setAutoUpdateError(err);
              }}
            />
            <span>{t('autoCheckUpdates')}</span>
          </label>
          {autoUpdateError && <div className="about-update-err">{autoUpdateError}</div>}
          <CliUpdatesSection />
        </section>

        <section className="about-group" aria-label={t('toolsHeading')}>
          <h2 className="about-group-title">{t('toolsHeading')}</h2>
          <CliAnythingSection />
          <ClaudeDesktopHookToggle />
        </section>
      </div>
    </div>
  );
}

function UpdateSection({
  t,
  update,
  checking,
  starting,
  onUpdateNow,
  onRecheck,
}: {
  t: any;
  update: UpdateData | null;
  checking: boolean;
  starting: boolean;
  onUpdateNow: () => void;
  onRecheck: () => void;
}) {
  const status = update?.status;
  const running = Boolean(status && (status.state === 'running' || (starting && status.state !== 'error')));
  const stalled = useUpdateStalled(running, status?.phase, status?.progress);
  const displayedProgress = useDisplayedUpdateProgress(running, status?.progress);

  // An update is in flight (possibly from before this window relaunched).
  if (running) {
    const pct = displayedProgress;
    return (
      <div className="about-update">
        <div className="appstore-install-progress">
          <div className="appstore-progress-head">
            <span>{pct >= 100 ? t('finishingUp') : (status!.phase || t('updating'))}</span>
            <span className="appstore-progress-pct">{pct}%</span>
          </div>
          <div
            className="appstore-progress-track"
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="appstore-progress-fill" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <div className="about-update-note">{updateRestartNote(status?.progress, t)}</div>
        {stalled && (
          <div className="about-update-err">
            This is taking longer than expected — check your network connection, or the log at{' '}
            <UpdateLogLink t={t} logPath={status?.logPath} />.
          </div>
        )}
      </div>
    );
  }

  // A past successful update doesn't mean we're current now — a newer
  // release may have shipped since. Only show this once updateAvailable
  // (checked fresh on every load) agrees nothing newer exists.
  if (status?.state === 'success' && !update?.updateAvailable) {
    return <div className="about-update"><div className="about-update-ok">✓ {t('updatedToLatest')}</div></div>;
  }

  if (status?.state === 'error') {
    return (
      <div className="about-update">
        <div className="about-update-err">{status.error || t('updateFailed')}</div>
        <div className="about-update-actions">
          <button type="button" className="about-update-btn" onClick={onUpdateNow} disabled={starting}>
            {t('tryAgain')}
          </button>
          {status.logPath && (
            <button
              type="button"
              className="about-update-btn"
              onClick={() => window.claudeSessions?.showItemInFolder?.(status.logPath!)}
            >
              {t('seeLogs')}
            </button>
          )}
        </div>
      </div>
    );
  }

  if (checking && !update) {
    return <div className="about-update"><div className="about-update-note">{t('checkingUpdates')}</div></div>;
  }

  if (update?.updateAvailable) {
    return (
      <div className="about-update">
        <div className="about-update-avail">
          {t('updateAvailable', { current: displayTag(update.current), latest: displayTag(update.latest) })}
        </div>
        <button type="button" className="about-update-btn primary" onClick={onUpdateNow} disabled={starting}>
          {starting ? t('starting') : t('updateNow')}
        </button>
      </div>
    );
  }

  // Up to date, or unable to check.
  return (
    <div className="about-update">
      <div className="about-update-note">
        {update?.latest
          ? (update.current
            ? t('latestVersion')
            : t('latestReleaseLocal', { version: displayTag(update.latest) }))
          : update?.checkFailure === 'empty' ? t('w3iNoRelease')
            : update?.checkFailure === 'access' ? t('w3iReleaseAccess') : t('errorCheckUpdates')}
        {' '}
        <button type="button" className="about-update-link" onClick={onRecheck} disabled={checking}>
          {checking ? t('checking') : t('checkAgain')}
        </button>
      </div>
    </div>
  );
}

function UpdateLogLink({ t, logPath }: { t: any; logPath?: string }) {
  const label = `~/${ACTIVE_PRODUCT_PROFILE.stateDirectoryName}/update.log`;
  if (!logPath) return <>{label}</>;

  return (
    <button
      type="button"
      className="update-log-link"
      onClick={() => window.claudeSessions?.showItemInFolder?.(logPath)}
      aria-label={t('showLogLabel', { product: ACTIVE_PRODUCT_PROFILE.marketingName })}
      title={t('showInFinder')}
    >
      {label}
    </button>
  );
}
