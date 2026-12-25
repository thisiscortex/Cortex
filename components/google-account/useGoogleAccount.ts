'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { copyTextToClipboard } from '@/lib/browser-actions';

export type GoogleService = 'gmail' | 'drive' | 'sheets' | 'docs' | 'calendar';
type Status = {
  state: 'disconnected' | 'preparing' | 'action-required' | 'connected' | 'error';
  account: string | null;
  missing: GoogleService[];
  needsSetup?: boolean;
  action?: 'consent';
  url?: string;
  error?: string;
};
export type GoogleProjectChoice = { id: string; name: string };
type Setup = {
  phase: 'idle' | 'preparing' | 'sign-in' | 'terms' | 'assist' | 'choose-project' | 'ready' | 'error';
  progress: number;
  account?: string;
  reason?: string;
  projects?: GoogleProjectChoice[];
};
type Bridge = {
  start(): Promise<Setup>;
  status(): Promise<Setup>;
  show(): Promise<Setup>;
  chooseProject(projectId: string): Promise<Setup>;
  clearSession(): Promise<Setup>;
  acknowledge(): Promise<Setup>;
};
const path = '/api/google-account';

function bridge() {
  return (window as Window & { claudeSessions?: { googleAccountSetup?: Bridge } }).claudeSessions?.googleAccountSetup;
}

async function request(input?: { action: 'connect' | 'disconnect'; setupComplete?: boolean; account?: string }): Promise<Status> {
  const response = await fetch(path, {
    method: input ? 'POST' : 'GET',
    cache: 'no-store',
    headers: { 'x-cortex-google-account': '1', ...(input ? { 'Content-Type': 'application/json' } : {}) },
    ...(input ? { body: JSON.stringify(input) } : {}),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(typeof value?.error === 'string' ? value.error : 'google_connection_unavailable');
  return value as Status;
}

async function openConsent(raw: string | undefined, openInternalBrowser: (url: string) => Promise<void>) {
  const url = raw ? new URL(raw) : null;
  if (!url || url.origin !== 'https://accounts.google.com' || url.pathname !== '/o/oauth2/v2/auth' || url.username || url.password) {
    throw new Error('google_consent_unavailable');
  }
  await openInternalBrowser(url.href);
}

export function useGoogleAccount(openInternalBrowser: (url: string) => Promise<void>) {
  const [status, setStatus] = useState<Status | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string>();
  const lastConnection = useRef<Status['state'] | null>(null);
  const active = useRef(false);
  const openedConsent = useRef<string | undefined>(undefined);
  const handledSetup = useRef(false);

  const apply = useCallback((value: Status) => {
    const previous = lastConnection.current;
    lastConnection.current = value.state;
    setStatus(value);
    if (value.state === 'connected') {
      setSetup(null);
      openedConsent.current = undefined;
    }
    if (previous !== null && previous !== value.state && (previous === 'connected' || value.state === 'connected')) {
      window.dispatchEvent(new Event('cortex:google-account-changed'));
    }
  }, []);

  const runConnect = useCallback(async (prepared?: Setup, reopen = false) => {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError(undefined);
    setCopied(false);
    try {
      const next = await request({ action: 'connect', ...(prepared ? { setupComplete: true, account: prepared.account } : {}) });
      apply(next);
      if (next.needsSetup) {
        const native = bridge();
        if (!native) throw new Error('google_setup_unavailable');
        if (prepared) throw new Error('google_setup_unavailable');
        handledSetup.current = false;
        setSetup(await native.start());
      } else if (next.state === 'action-required' && next.url && (reopen || openedConsent.current !== next.url)) {
        openedConsent.current = next.url;
        setSetup(null);
        await openConsent(next.url, openInternalBrowser);
      }
      if (!next.needsSetup && prepared) await bridge()?.acknowledge();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'google_connection_unavailable');
    } finally {
      active.current = false;
      setBusy(false);
    }
  }, [apply, openInternalBrowser]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let pending = false;
    async function refresh() {
      if (stopped || pending || active.current) return;
      pending = true;
      try {
        const [remote, native] = await Promise.all([request(), bridge()?.status().catch(() => null)]);
        if (stopped || active.current) return;
        apply(remote);
        if ((remote.state !== 'connected' || remote.missing.length > 0) && remote.state !== 'action-required' && native && native.phase !== 'idle') {
          setSetup(native);
          if (native.phase === 'error') {
            // The wizard's step name (e.g. stalled:checking-known-google-project)
            // is a fixed scanner label, never page text, so it is safe to report.
            const step = typeof native.reason === 'string' && /^[a-z0-9:-]{1,80}$/.test(native.reason)
              ? native.reason.replace(/[:-]/g, '_') : '';
            setError(step ? `google_setup_failed_${step}`.slice(0, 120) : 'google_setup_failed');
          }
          if (native.phase === 'ready' && !handledSetup.current) {
            handledSetup.current = true;
            await runConnect(native);
          }
        }
      } catch {
        if (!stopped) setError('google_status_unavailable');
      } finally {
        pending = false;
      }
    }
    function tick() {
      void refresh().finally(() => {
        if (!stopped) timer = setTimeout(tick, 2000);
      });
    }
    tick();
    window.addEventListener('focus', refresh);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [apply, runConnect]);

  const disconnect = useCallback(async () => {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError(undefined);
    try {
      apply(await request({ action: 'disconnect' }));
      await bridge()?.acknowledge();
      await bridge()?.clearSession().catch(() => undefined);
      setSetup(null);
      openedConsent.current = undefined;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'google_revoke_failed');
    } finally {
      active.current = false;
      setBusy(false);
    }
  }, [apply]);

  async function showGoogle(kind: 'sign-in' | 'terms' | 'assist' | 'consent') {
    if (kind === 'consent') return runConnect(undefined, true);
    try {
      const native = bridge();
      if (!native) throw new Error('google_setup_unavailable');
      setSetup(await native.show());
    } catch (failure) {
      // Keep the real cause in the app log; the UI shows a stable code.
      console.warn('[google-account] setup action failed', failure);
      setError('google_setup_unavailable');
    }
  }

  // The account is at its Google Cloud project quota: continue on one of its
  // existing projects (the list came from the console), or cancel the setup.
  async function chooseProject(projectId: string | null) {
    setError(undefined);
    try {
      const native = bridge();
      if (!native) throw new Error('google_setup_unavailable');
      if (projectId === null) {
        await native.acknowledge();
        setSetup(null);
        return;
      }
      setSetup(await native.chooseProject(projectId));
    } catch (failure) {
      // Keep the real cause in the app log; the UI shows a stable code.
      console.warn('[google-account] setup action failed', failure);
      setError('google_setup_unavailable');
    }
  }

  async function copyError(code: string) {
    // Compose diagnostics from an allowlisted code, never provider output.
    const safeCode = /^google_[a-z0-9_]{1,110}$/.test(code) ? code : 'google_connection_unavailable';
    try {
      await copyTextToClipboard('Cortex Google account: ' + safeCode);
      setCopied(true);
    } catch { setCopied(false); }
  }

  return { status, setup, busy, copied, error, connect: () => runConnect(), disconnect, showGoogle, chooseProject, copyError };
}
