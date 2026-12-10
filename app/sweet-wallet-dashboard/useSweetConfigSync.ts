'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { reconcileSweetConfig, type SweetDashboardConfig } from '@/lib/sweet-wallet-dashboard/config-sync';
import type { SweetWalletDashboardAuthStatus } from '@/lib/sweet-wallet-dashboard/auth-types';

/** Auth owns identity. Config reconciliation survives the browser polling effect. */
export function useSweetConfigSync({ auth, paused, onConfig }: {
  auth: SweetWalletDashboardAuthStatus | null;
  paused: boolean;
  onConfig: (config: SweetDashboardConfig) => void;
}) {
  const [config, storeConfig] = useState<SweetDashboardConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const setConfig = useCallback((next: SweetDashboardConfig) => {
    // An explicit save, app switch or logout supersedes every earlier read.
    controller.current?.abort();
    storeConfig(next);
    onConfig(next);
    setError(null);
  }, [onConfig]);
  const signedIn = auth?.signedIn;
  const app = auth?.app;
  useEffect(() => {
    if (signedIn === undefined || paused) return;
    const request = new AbortController();
    controller.current = request;
    setError(null);
    void reconcileSweetConfig({
      signedIn, signal: request.signal,
      timeoutMs: process.env.NODE_ENV === 'development' ? 60_000 : 15_000,
      commit: (next) => { storeConfig(next); onConfig(next); },
    }).catch(() => {
      if (!request.signal.aborted) setError('Could not load your dashboard. Please try again.');
    });
    return () => request.abort();
  }, [signedIn, app, paused, revision, onConfig]);
  return { config, setConfig, error, retry: () => setRevision((value) => value + 1) };
}
