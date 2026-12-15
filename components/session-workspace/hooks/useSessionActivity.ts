'use client';

import { useEffect, useState } from 'react';
import {
  isSessionActivitySnapshot,
  sessionActivityKey,
  type ActiveSessionActivity,
} from '@/lib/session-activity';
import { attentionPollDelay } from '@/lib/poll-attention';

const FOCUSED_REFRESH_MS = 2_000;
const HIDDEN_REFRESH_MS = 60_000;
/** Working dots survive this many missed refreshes before they are cleared. */
const STALE_REFRESHES = 2;
const STALE_TTL_MS = 4_000;
const REQUEST_TIMEOUT_MS = 2_000;
const EMPTY_KEYS: ReadonlySet<string> = new Set();

function activityKeys(activities: readonly ActiveSessionActivity[]): ReadonlySet<string> {
  return new Set(activities.map((activity) => sessionActivityKey(activity.provider, activity.sessionId)));
}

function sameKeys(previous: ReadonlySet<string>, next: ReadonlySet<string>): boolean {
  return previous.size === next.size && [...previous].every((key) => next.has(key));
}

export interface SessionActivityState {
  readonly workingSessionKeys: ReadonlySet<string>;
  /** The last snapshot the host actually answered; a stale expiry never changes it. */
  readonly observedSessionKeys: ReadonlySet<string>;
}

/** Polls one no-store activity snapshot for every local-session row in the sidebar. */
export function useSessionActivity(responding = false): SessionActivityState {
  const [workingSessionKeys, setWorkingSessionKeys] = useState<ReadonlySet<string>>(EMPTY_KEYS);
  const [observedSessionKeys, setObservedSessionKeys] = useState<ReadonlySet<string>>(EMPTY_KEYS);

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    let pendingRefresh = false;
    let requestGeneration = 0;
    let lastGoodAt = 0;
    let timer: number | null = null;
    let controller: AbortController | null = null;

    const replaceKeys = (next: ReadonlySet<string>) => {
      setWorkingSessionKeys((previous) => sameKeys(previous, next) ? previous : next);
    };
    const refreshDelay = () => attentionPollDelay(FOCUSED_REFRESH_MS, { hiddenMs: HIDDEN_REFRESH_MS });
    const expireIfStale = () => {
      const ttl = Math.max(STALE_TTL_MS, STALE_REFRESHES * refreshDelay() + REQUEST_TIMEOUT_MS);
      if (lastGoodAt && Date.now() - lastGoodAt >= ttl) replaceKeys(EMPTY_KEYS);
    };
    const schedule = () => {
      if (cancelled || timer !== null) return;
      const delay = refreshDelay();
      timer = window.setTimeout(() => {
        timer = null;
        void refresh();
      }, delay);
    };
    const refresh = async () => {
      if (cancelled) return;
      if (inFlight) {
        pendingRefresh = true;
        return;
      }
      inFlight = true;
      const generation = ++requestGeneration;
      const requestController = new AbortController();
      controller = requestController;
      let timedOut = false;
      const timeout = window.setTimeout(() => {
        timedOut = true;
        requestController.abort();
      }, REQUEST_TIMEOUT_MS);
      try {
        const response = await fetch('/api/session/activity', {
          cache: 'no-store',
          signal: requestController.signal,
        });
        const value = await response.json().catch(() => null) as unknown;
        if (!response.ok || !isSessionActivitySnapshot(value)) throw new Error('Invalid session activity response.');
        if (cancelled || generation !== requestGeneration) return;
        lastGoodAt = Date.now();
        const observed = activityKeys(value.active);
        replaceKeys(observed);
        setObservedSessionKeys((previous) => sameKeys(previous, observed) ? previous : observed);
      } catch {
        if (!cancelled && generation === requestGeneration && (!requestController.signal.aborted || timedOut)) expireIfStale();
      } finally {
        window.clearTimeout(timeout);
        if (controller === requestController) controller = null;
        inFlight = false;
        if (cancelled) return;
        if (pendingRefresh) {
          pendingRefresh = false;
          void refresh();
        } else {
          schedule();
        }
      }
    };
    const refreshImmediately = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      if (inFlight) {
        pendingRefresh = true;
        return;
      }
      void refresh();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        requestGeneration += 1;
        pendingRefresh = false;
        controller?.abort();
        if (timer !== null) {
          window.clearTimeout(timer);
          timer = null;
        }
        schedule();
        return;
      }
      refreshImmediately();
    };

    void refresh();
    window.addEventListener('focus', refreshImmediately);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      requestGeneration += 1;
      controller?.abort();
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener('focus', refreshImmediately);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  // Refresh at both stream edges, invalidating any pre-Stop snapshot in flight.
  }, [responding]);

  return { workingSessionKeys, observedSessionKeys };
}
