'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { LoaderCircle, LogIn } from 'lucide-react';
import { openExternalUrl } from '@/lib/browser-actions';
import type { ClaudeCliLoginBrowserMode } from '@/lib/claude-cli-login-browser';
import ClaudeCliAuthorizationCodeForm from './ClaudeCliAuthorizationCodeForm';
import CliLoginRestartButton from './CliLoginRestartButton';

function claudeCliAuthCodeFromBrowserSnapshot(snapshot: any): string | null {
  // Claude's callback page now shows the code in its body instead of the URL;
  // Electron reads it for that exact origin and path only.
  const pageCode = snapshot?.claudeAuthCode;
  if (typeof pageCode === 'string' && pageCode.length >= 20 && pageCode.length <= 512) return pageCode;
  const urls = [
    snapshot?.url,
    ...(Array.isArray(snapshot?.pages) ? snapshot.pages.map((page: any) => page?.url) : []),
    ...(Array.isArray(snapshot?.popups) ? snapshot.popups.map((page: any) => page?.url) : []),
  ].filter((url): url is string => typeof url === 'string' && url.length > 0);

  for (const raw of urls) {
    try {
      const url = new URL(raw);
      if (url.hostname !== 'platform.claude.com') continue;
      if (!url.pathname.includes('/oauth/code/callback')) continue;
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      if (!code || code === 'true') continue;
      return state ? `${code}#${state}` : code;
    } catch {
      // Ignore non-URL browser states.
    }
  }
  return null;
}

export default function ClaudeCliLoginCard({
  autoStart = false,
  onOpenInternalBrowser,
  onCloseInternalBrowser,
  onLoggedIn,
}: {
  autoStart?: boolean;
  onOpenInternalBrowser: (url: string) => Promise<void>;
  onCloseInternalBrowser: () => Promise<void>;
  onLoggedIn: () => void;
}) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'starting' | 'running' | 'done' | 'error'>('idle');
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [output, setOutput] = useState('');
  const [busy, setBusy] = useState(false);
  const [browserMode, setBrowserMode] = useState<ClaudeCliLoginBrowserMode>('internal');
  const openedUrlRef = useRef<string | null>(null);
  const submittedCodeRef = useRef<string | null>(null);
  const finishedRef = useRef(false);
  const popupUnhealthyAtRef = useRef<number | null>(null);
  const autoRetryCountRef = useRef(0);
  const loginStartedAtRef = useRef(0);
  const autoStartedRef = useRef(false);

  const closeInternalBrowser = useCallback(
    () => browserMode === 'external' ? Promise.resolve() : onCloseInternalBrowser(),
    [browserMode, onCloseInternalBrowser],
  );

  const applySnapshot = useCallback((data: any) => {
    setBrowserMode(data.browserMode === 'external' ? 'external' : 'internal');
    if (typeof data.id === 'string') setSessionId(data.id);
    if (data.status === 'running' || data.status === 'done' || data.status === 'error') setStatus(data.status);
    if (typeof data.loginUrl === 'string' && data.loginUrl) setLoginUrl(data.loginUrl);
    if (typeof data.output === 'string') setOutput(data.output);
  }, []);

  const start = useCallback(async () => {
    setBusy(true);
    setStatus('starting');
    // Drop the previous session so its polls stop before the new one exists.
    setSessionId(null);
    setOutput('');
    setLoginUrl(null);
    openedUrlRef.current = null;
    submittedCodeRef.current = null;
    finishedRef.current = false;
    popupUnhealthyAtRef.current = null;
    loginStartedAtRef.current = Date.now();
    try {
      const res = await fetch('/api/claude-cli/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || 'Could not start Claude CLI login');
      applySnapshot(data);
    } catch (e) {
      setStatus('error');
      setOutput(e instanceof Error ? e.message : 'Could not start Claude CLI login');
    } finally {
      setBusy(false);
    }
  }, [applySnapshot]);

  useEffect(() => {
    if (!autoStart || autoStartedRef.current) return;
    autoStartedRef.current = true;
    void start();
  }, [autoStart, start]);

  // Abandon the current login and start over: a fresh `claude auth login`
  // prints a new URL, which reopens in the selected browser.
  const restart = useCallback(async () => {
    if (sessionId) {
      fetch('/api/claude-cli/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'stop', id: sessionId }),
      }).catch(() => { });
    }
    autoRetryCountRef.current = 0;
    await start();
  }, [sessionId, start]);

  useEffect(() => {
    if (!sessionId || (status !== 'running' && status !== 'starting')) return;
    let cancelled = false;
    const poll = () => {
      fetch(`/api/claude-cli/login?id=${encodeURIComponent(sessionId)}`)
        .then((r) => r.json())
        .then((data) => {
          if (!cancelled) applySnapshot(data);
        })
        .catch(() => { });
    };
    poll();
    const id = window.setInterval(poll, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [applySnapshot, sessionId, status]);

  useEffect(() => {
    if (!loginUrl || openedUrlRef.current === loginUrl) return;
    openedUrlRef.current = loginUrl;
    (browserMode === 'external' ? openExternalUrl(loginUrl) : onOpenInternalBrowser(loginUrl)).catch(() => { });
  }, [browserMode, loginUrl, onOpenInternalBrowser]);

  const submitCode = useCallback(async (detectedCode: string) => {
    const nextCode = detectedCode.trim();
    if (!sessionId || !nextCode) return;
    if (submittedCodeRef.current === nextCode) return;
    submittedCodeRef.current = nextCode;
    setBusy(true);
    try {
      const res = await fetch('/api/claude-cli/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'input', id: sessionId, input: nextCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || 'Could not submit login code');
      applySnapshot(data);
      await closeInternalBrowser().catch(() => { });
    } catch (e) {
      submittedCodeRef.current = null;
      setOutput((prev) => `${prev}\n${e instanceof Error ? e.message : 'Could not submit login code'}`.trim());
    } finally {
      setBusy(false);
    }
  }, [applySnapshot, closeInternalBrowser, sessionId]);

  useEffect(() => {
    if (status !== 'done' || finishedRef.current) return;
    finishedRef.current = true;
    closeInternalBrowser()
      .catch(() => { })
      .finally(onLoggedIn);
  }, [closeInternalBrowser, onLoggedIn, status]);

  useEffect(() => {
    if (!sessionId || status !== 'running' || browserMode === 'external') return;
    let cancelled = false;
    const pollBrowserForCode = async () => {
      try {
        const res = await fetch('/api/internal-browser?screenshot=0&claudeAuthCode=1');
        const data = await res.json().catch(() => ({}));
        if (cancelled || !res.ok || data.error) return;

        const detected = claudeCliAuthCodeFromBrowserSnapshot(data);
        if (detected) {
          if (submittedCodeRef.current === detected) return;
          setOutput((prev) => `${prev}\nDetected Claude authorization code; submitting automatically...`.trim());
          await submitCode(detected);
          return;
        }

        // Google's "Continue with Google" opens a native popup reported in the
        // snapshot's separate popups collection. A normal Google approval
        // closes that popup before the Claude opener finishes reconciling, so
        // closure alone is never a failure signal. Retry only after the popup
        // loses its renderer or remains visually blank.
        const popups = Array.isArray(data.popups) ? data.popups : [];
        const lifecycle = data.federatedPopupLifecycle;
        const lifecycleCreatedAt = Number(lifecycle?.lastCreatedAt) || 0;
        const lifecycleFailureAt = Number(lifecycle?.lastFailureAt) || 0;
        const lifecycleBelongsToThisLogin = lifecycleCreatedAt >= loginStartedAtRef.current;
        if (popups.length > 0) {
          const unhealthy = popups.some((popup: any) => {
            const url = typeof popup?.url === 'string' ? popup.url.trim() : '';
            return popup?.rendererGone === true
              || popup?.visuallyBlank === true
              || !url
              || url === 'about:blank';
          });
          if (unhealthy) popupUnhealthyAtRef.current ??= Date.now();
          else popupUnhealthyAtRef.current = null;
        } else {
          popupUnhealthyAtRef.current = null;
        }
        if (lifecycleBelongsToThisLogin && lifecycleFailureAt >= lifecycleCreatedAt) {
          popupUnhealthyAtRef.current = lifecycleFailureAt;
        }

        const popupStayedUnhealthy = !!popupUnhealthyAtRef.current
          && Date.now() - popupUnhealthyAtRef.current > 6000;
        if (
          popupStayedUnhealthy &&
          autoRetryCountRef.current < 1
        ) {
          autoRetryCountRef.current += 1;
          popupUnhealthyAtRef.current = null;
          setOutput((prev) => `${prev}\nSign-in popup did not complete — retrying automatically...`.trim());
          await fetch('/api/claude-cli/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'stop',
              id: sessionId,
              reason: 'popup_unhealthy',
            }),
          }).catch(() => null);
          await closeInternalBrowser().catch(() => { });
          await start();
        }
      } catch {
        // Browser polling is best-effort; the user can restart the login flow.
      }
    };
    pollBrowserForCode();
    const id = window.setInterval(pollBrowserForCode, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [browserMode, closeInternalBrowser, sessionId, status, start, submitCode]);

  const inProgress = status === 'running' || status === 'starting';

  return (
    <div className="cli-login-card" role="status">
      <div className="cli-login-icon" aria-hidden="true">
        <LogIn size={15} />
      </div>
      <div className="cli-login-body">
        <div className="cli-login-title">Sign in to Claude</div>
        <div className="cli-login-hint">
          {browserMode === 'external'
            ? 'Complete sign-in in your browser, then paste the authorization code below.'
            : 'Connect your account to start chatting.'}
        </div>
        <div className="cli-login-actions">
          <button
            type="button"
            onClick={() => {
              autoRetryCountRef.current = 0;
              void start();
            }}
            disabled={busy || inProgress}
          >
            {inProgress ? <LoaderCircle size={14} className="cli-login-spin" /> : <LogIn size={14} />}
            {inProgress ? 'Signing in…' : 'Sign in to Claude'}
          </button>
          {browserMode === 'external' && inProgress && (
            <CliLoginRestartButton busy={busy} label="Restart sign-in" onRestart={restart} />
          )}
        </div>
        {browserMode === 'external' && sessionId && status === 'running' && (
          <ClaudeCliAuthorizationCodeForm key={sessionId} busy={busy} onSubmit={submitCode} />
        )}
        {status === 'error' && (
          <div className="cli-login-error">{output || 'Could not start Claude login. Try again.'}</div>
        )}
      </div>
    </div>
  );
}
