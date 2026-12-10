'use client';

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import {
  SWEET_AUTH_SPINNER_TIMEOUT_MS,
  sweetAuthHandoffWasReplaced,
  sweetAuthShouldShowProgress,
  sweetAuthPollIsCurrent,
  type SweetWalletDashboardAuthStatus,
} from '@/lib/sweet-wallet-dashboard/auth-types';
import { startSweetAuthPolling } from '@/lib/sweet-wallet-dashboard/auth-polling';

// Cold Next route compilation can take longer than an ordinary HTTP request.
const AUTH_REQUEST_TIMEOUT_MS = process.env.NODE_ENV === 'development' ? 60_000 : 15_000;

/** The OS browser has no window handle. Returning to W3I pauses the spinner,
 * not callback authority; only explicit cancellation or expiry ends an attempt. */
export function useSweetAuthSync({ auth, selectedApp, paused, generationRef, onStatus }: {
  auth: SweetWalletDashboardAuthStatus | null;
  selectedApp: SweetWalletDashboardAuthStatus['app'];
  paused: boolean;
  generationRef: MutableRefObject<number>;
  onStatus: (next: SweetWalletDashboardAuthStatus) => void;
}) {
  const [returnedAttemptId, setReturnedAttemptId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const authRef = useRef(auth);
  authRef.current = auth;
  const spinnerClock = useRef<{ id: string | null; startedAt: number } | null>(null);
  const cancelInFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const cancelSignIn = useCallback(async () => {
    const attemptId = authRef.current?.attemptId;
    if (!attemptId || cancelInFlight.current) return;
    generationRef.current += 1;
    cancelInFlight.current = true;
    setCancelling(true);
    try {
      const response = await fetch('/api/appstore/sweet-wallet-dashboard/auth/cancel', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ attemptId }), signal: AbortSignal.timeout(AUTH_REQUEST_TIMEOUT_MS),
      });
      const payload = await response.json() as { auth?: SweetWalletDashboardAuthStatus; error?: string };
      if (!response.ok || !payload.auth) throw new Error(payload.error || 'Could not cancel sign-in. Please try again.');
      if (!mounted.current) return;
      // Never regress a successful callback that won while this request ran.
      if (authRef.current?.signedIn && !payload.auth.signedIn) return;
      setSyncError(null);
      onStatus(payload.auth);
    } catch {
      if (mounted.current && authRef.current?.attemptId === attemptId && !authRef.current.signedIn) {
        setReturnedAttemptId(attemptId);
        setSyncError('Could not cancel sign-in. Please try again.');
      }
    } finally {
      cancelInFlight.current = false;
      if (mounted.current) setCancelling(false);
    }
  }, [generationRef, onStatus]);

  useEffect(() => {
    if (!auth || auth.signedIn || paused) return;
    const waiting = auth.state === 'waiting_for_browser';
    let leftApp = waiting && !document.hasFocus();
    if (waiting && spinnerClock.current?.id !== auth.attemptId) {
      spinnerClock.current = { id: auth.attemptId, startedAt: Date.now() };
    }
    const polling = startSweetAuthPolling({
      read: async (signal) => {
        const generation = generationRef.current;
        const params = new URLSearchParams({ app: selectedApp });
        const response = await fetch(`/api/appstore/sweet-wallet-dashboard/auth/status?${params}`, { cache: 'no-store', signal });
        const next = await response.json() as SweetWalletDashboardAuthStatus & { error?: string };
        if (!response.ok) throw new Error(next.error || 'Could not inspect Sweet sign-in.');
        return { next, generation };
      },
      publish: ({ next, generation }) => {
        if (cancelInFlight.current || !sweetAuthPollIsCurrent(auth, authRef.current, generation, generationRef.current)) return;
        setSyncError(null);
        if (next.signedIn) {
          onStatus(next);
          return;
        }
        if (!waiting || sweetAuthHandoffWasReplaced(auth, next)) {
          // Keep polling without restarting the effect for an identical idle
          // response. Launch expiry controls ticket renewal, never poll cadence.
          if (JSON.stringify(next) !== JSON.stringify(authRef.current)) {
            onStatus(next.state === 'signed_out' && waiting ? {
              ...next, message: 'The sign-in link was refreshed. Press Continue again to open your browser.',
            } : next);
          }
          return;
        }
        if (next.attemptId !== auth.attemptId || next.pendingPhase !== auth.pendingPhase) {
          onStatus(next);
          return;
        }
        if (spinnerClock.current && Date.now() - spinnerClock.current.startedAt >= SWEET_AUTH_SPINNER_TIMEOUT_MS) {
          setReturnedAttemptId(next.attemptId);
        }
      },
      onError: () => {
        if (waiting) {
          setReturnedAttemptId(auth.attemptId);
          setSyncError('Could not check sign-in. You can cancel and try again.');
        }
      },
    });
    const onBlur = () => { if (waiting) leftApp = true; };
    const onFocus = () => {
      if (waiting && leftApp) {
        setReturnedAttemptId(auth.attemptId);
      }
      // A completed callback raises this window. Do not wait for an earlier
      // request's timeout before reading the now-persisted session.
      polling.refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') onFocus();
      else onBlur();
    };
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      polling.stop();
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [auth, selectedApp, paused, generationRef, onStatus]);

  return {
    showProgress: sweetAuthShouldShowProgress(auth, returnedAttemptId),
    cancelSignIn,
    cancelling,
    syncError: auth?.state === 'waiting_for_browser' ? syncError : null,
  };
}
