'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import { displayTag } from '@/lib/version-tag';
import type { UpdateStatus } from '@/lib/app-updater';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '../NativeViewOcclusion';
import type { UpdateData } from '../session-workspace/types';
import { readFontScale, updatePopupPlacement } from './updatePopupPlacement';
import { subscribeUpdateStarted } from './updateStartedSignal';
import { useAutoUpdatePreference } from './useAutoUpdatePreference';

export const UPDATE_STALL_MS = 90 * 1000;
export const UPDATE_PROGRESS_TICK_MS = 1000;
export const UPDATE_PROGRESS_FAKE_LEAD = 10;
export const AUTO_UPDATE_CHECK_INTERVAL_MS = 60 * 1000;
export const AUTO_UPDATE_STATUS_WATCH_MS = 30 * 1000;

function visibleRects(selector: string): DOMRect[] {
  return [...document.querySelectorAll(selector)]
    .map((element) => element.getBoundingClientRect())
    .filter((rect) => rect.width > 0 && rect.height > 0);
}

function currentPopupPlacement(): CSSProperties {
  return updatePopupPlacement(
    document.documentElement.clientWidth || window.innerWidth,
    document.documentElement.clientHeight || window.innerHeight,
    visibleRects('[data-native-view-host]'),
    visibleRects('[data-toast-avoid]'),
    readFontScale(),
  );
}

export function useUpdatePopupPlacement(open: boolean): CSSProperties {
  const [placement, setPlacement] = useState<CSSProperties>({});
  useEffect(() => {
    if (!open) return undefined;
    const update = () => setPlacement(currentPopupPlacement());
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    const observeTargets = () => {
      document.querySelectorAll('[data-native-view-host], [data-toast-avoid]')
        .forEach((element) => resizeObserver?.observe(element));
      update();
    };
    observeTargets();
    const mutationObserver = new MutationObserver(observeTargets);
    mutationObserver.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('resize', update);
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
    };
  }, [open]);
  return placement;
}

/**
 * Shared state for the self-update flow: loads the version check, polls for
 * live progress while an update is running (resuming cleanly after the app is
 * relaunched mid-update), and starts the install. Used by the auto-update
 * popup (the manual About panel lives in its own window/page now — see
 * components/AboutPage.tsx).
 */
export function useUpdater() {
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

  // Network-free status read. Lets a surface that did not start the update
  // (the main window while the About window installs) pick up a running one.
  const syncStatus = useCallback(async () => {
    try {
      const r = await fetch('/api/update?status=1');
      if (!r.ok) return;
      const { status } = (await r.json()) as { status: UpdateStatus };
      setUpdate((prev) => {
        if (prev) {
          const same = prev.status.state === status.state && prev.status.progress === status.progress
            && prev.status.phase === status.phase;
          return same ? prev : { ...prev, status };
        }
        return status.state === 'running' ? { current: '', latest: null, updateAvailable: false, status } : prev;
      });
    } catch {
      /* transient; the next tick retries */
    }
  }, []);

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
    } catch {
      /* the poll/next check will surface any error */
    } finally {
      setStarting(false);
    }
  }, []);

  return { update, checking, starting, loadUpdate, syncStatus, startUpdate, setChecking };
}

/**
 * Keep the bar moving between installer milestones without letting the
 * presentation get far ahead of persisted progress. Completion remains owned
 * by the updater log; synthetic progress never reaches 100%.
 */
export function useDisplayedUpdateProgress(running: boolean, progress: number | undefined): number {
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

export function updateRestartNote(progress: number | undefined): string {
  return (progress || 0) >= 45
    ? `${ACTIVE_PRODUCT_PROFILE.marketingName} has restarted. Finishing setup in the background.`
    : `${ACTIVE_PRODUCT_PROFILE.marketingName} will briefly restart, then continue setup in the reopened app.`;
}

export function useUpdateStalled(running: boolean, phase: string | undefined, progress: number | undefined): boolean {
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

export function UpdateLogLink({ logPath }: { logPath?: string }) {
  const ui = useTranslations('interfaceLabels');
  const label = `~/${ACTIVE_PRODUCT_PROFILE.stateDirectoryName}/update.log`;
  if (!logPath) return <>{label}</>;

  return (
    <button
      type="button"
      className="update-log-link"
      onClick={() => window.claudeSessions?.showItemInFolder?.(logPath)}
      aria-label={ui('showTheValueUpdateLogInFinder', { value: ACTIVE_PRODUCT_PROFILE.marketingName })}
      title={ui('showInFinder')}
    >
      {label}
    </button>
  );
}

/**
 * Background auto-updater. When enabled, periodically checks for a new release
 * and surfaces a popup offering to download + install it. Also resurfaces an
 * update that's already in progress (e.g. after the app relaunched mid-update),
 * regardless of the setting.
 */
export function AutoUpdater({ enabled }: { enabled: boolean }) {
  const ui = useTranslations('interfaceLabels');
  const checksEnabled = useAutoUpdatePreference(enabled);
  const { update, starting, loadUpdate, syncStatus, startUpdate } = useUpdater();
  // Latest tag the user dismissed this session, so we don't nag repeatedly.
  const [dismissed, setDismissed] = useState<string | null>(null);
  // User hid the in-progress popup; the update keeps running in the background.
  const [hidden, setHidden] = useState(false);

  // Always do one check on mount to catch an update that's already running
  // (e.g. resumed after a relaunch). Only poll on a schedule when enabled.
  // Turning checks off must not itself trigger another release lookup.
  const mountChecked = useRef(false);
  useEffect(() => {
    if (checksEnabled || !mountChecked.current) void loadUpdate();
    mountChecked.current = true;
    if (!checksEnabled) return;
    const id = setInterval(loadUpdate, AUTO_UPDATE_CHECK_INTERVAL_MS);
    return () => clearInterval(id);
  }, [checksEnabled, loadUpdate]);

  // An update started in another window (About) announces itself, so progress
  // shows at once; the 30 s poll below is only the fallback if that signal is lost.
  useEffect(() => subscribeUpdateStarted(() => { void syncStatus(); }), [syncStatus]);

  // While running, useUpdater's own 1.5 s poll takes over.
  useEffect(() => {
    if (update?.status.state === 'running') return;
    const id = setInterval(syncStatus, AUTO_UPDATE_STATUS_WATCH_MS);
    return () => clearInterval(id);
  }, [update?.status.state, syncStatus]);

  const status = update?.status;
  const running = Boolean(status?.state === 'running' || (starting && status?.state !== 'error'));

  // A hide applies to one run; a new run (e.g. started from About) shows again.
  useEffect(() => {
    if (!running) setHidden(false);
  }, [running]);
  const stalled = useUpdateStalled(running, status?.phase, status?.progress);
  const displayedProgress = useDisplayedUpdateProgress(running, status?.progress);
  const offering = checksEnabled && update?.updateAvailable === true && update.latest !== dismissed;
  const popupPlacement = useUpdatePopupPlacement((running && !hidden) || offering);

  if (running && !hidden) {
    const pct = displayedProgress;
    return (
      <AppOverlay className="update-popup" role="dialog" aria-label={ui('installingUpdate')} style={popupPlacement} occludesNativeView={false}>
        <div className="update-popup-title">Installing update…</div>
        <div className="appstore-install-progress">
          <div className="appstore-progress-head">
            <span>{pct >= 100 ? ui('finishingUp') : (status?.phase || ui('updating'))}</span>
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
        <div className="update-popup-note">{updateRestartNote(status?.progress)}</div>
        {stalled && (
          <div className="update-popup-note update-popup-stalled">
            Taking longer than expected — check your network, or the log at{' '}
            <UpdateLogLink logPath={status?.logPath} />.
          </div>
        )}
        <div className="update-popup-actions">
          <button type="button" className="update-popup-btn" onClick={() => setHidden(true)}>{ui('hide')}</button>
        </div>
      </AppOverlay>
    );
  }

  if (offering) {
    return (
      <AppOverlay className="update-popup" role="dialog" aria-label={ui('updateAvailable')} style={popupPlacement} occludesNativeView={false}>
        <div className="update-popup-title">A new version is available</div>
        <div className="update-popup-note">{displayTag(update!.current)} → {displayTag(update!.latest)}</div>
        {status?.platform === 'win32' && status.state === 'error' && status.error && (
          <div className="update-popup-note" role="alert">
            {status.error} <UpdateLogLink logPath={status.logPath} />
          </div>
        )}
        <div className="update-popup-actions">
          <button
            type="button"
            className="update-popup-btn primary"
            onClick={() => { setHidden(false); startUpdate(); }}
            disabled={starting}
          >
            {starting ? ui('starting') : ui('downloadInstall')}
          </button>
          <button
            type="button"
            className="update-popup-btn"
            onClick={() => setDismissed(update!.latest)}
          >
            {ui('later')}
          </button>
        </div>
      </AppOverlay>
    );
  }

  return null;
}

export default AutoUpdater;
