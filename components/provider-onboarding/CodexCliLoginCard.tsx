'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, LoaderCircle, LogIn } from 'lucide-react';
import { copyTextToClipboard, focusAppWindow, openExternalUrl } from '@/lib/browser-actions';
import type { ClaudeCliLoginBrowserMode } from '@/lib/claude-cli-login-browser';
import CliLoginRestartButton from './CliLoginRestartButton';

export default function CodexCliLoginCard({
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
  const [deviceCode, setDeviceCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [browserMode, setBrowserMode] = useState<ClaudeCliLoginBrowserMode>('internal');
  const openedUrlRef = useRef<string | null>(null);
  const finishedRef = useRef(false);
  // Bumped on every start(); lets a superseded start/poll response bail out instead
  // of clobbering the session the user is now looking at (e.g. after regenerate).
  const startGenRef = useRef(0);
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
    if (typeof data.deviceCode === 'string' && data.deviceCode) setDeviceCode(data.deviceCode);
    // Surface the real failure reason (e.g. a 429 rate limit from OpenAI's device
    // endpoint) rather than the generic fallback, so sign-in errors are debuggable.
    if (data.status === 'error' && typeof data.error === 'string' && data.error) setErrorMessage(data.error);
  }, []);

  const copyCode = useCallback(() => {
    if (!deviceCode) return;
    copyTextToClipboard(deviceCode).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      },
      () => { },
    );
  }, [deviceCode]);

  // No method = the browser sign-in, which the route falls back from to a
  // device code on its own when the browser flow cannot start.
  const start = useCallback(async (method?: 'deviceCode') => {
    const gen = ++startGenRef.current;
    setBusy(true);
    setStatus('starting');
    // Drop the previous session id immediately so the poll effect stops hitting a
    // session we're abandoning; a stale poll would otherwise clobber the new one.
    setSessionId(null);
    setLoginUrl(null);
    setDeviceCode(null);
    setErrorMessage('');
    openedUrlRef.current = null;
    finishedRef.current = false;
    try {
      const res = await fetch('/api/codex-cli/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start', ...(method ? { method } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (gen !== startGenRef.current) return;
      if (!res.ok || data.error) throw new Error(data.error || 'Could not start Codex CLI login');
      applySnapshot(data);
    } catch (e) {
      if (gen !== startGenRef.current) return;
      setStatus('error');
      setErrorMessage(e instanceof Error ? e.message : 'Could not start Codex login. Try again.');
    } finally {
      if (gen === startGenRef.current) setBusy(false);
    }
  }, [applySnapshot]);

  useEffect(() => {
    if (!autoStart || autoStartedRef.current) return;
    autoStartedRef.current = true;
    void start();
  }, [autoStart, start]);

  // Abandon the current sign-in and restart from scratch: cancel the running
  // login, then begin a fresh one. start() clears the old session id and
  // openedUrlRef, so polling can't resurrect the dead login and the new sign-in
  // URL reopens in the internal browser even if it matches the old one.
  const restart = useCallback(async (method?: 'deviceCode') => {
    const previousId = sessionId;
    if (previousId) {
      fetch('/api/codex-cli/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'stop', id: previousId }),
      }).catch(() => { });
    }
    await start(method);
  }, [sessionId, start]);
  const regenerate = useCallback(() => restart(deviceCode ? 'deviceCode' : undefined), [deviceCode, restart]);
  const switchToDeviceCode = useCallback(() => restart('deviceCode'), [restart]);

  useEffect(() => {
    if (!sessionId || (status !== 'running' && status !== 'starting')) return;
    let cancelled = false;
    const poll = () => {
      fetch(`/api/codex-cli/login?id=${encodeURIComponent(sessionId)}`)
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

  // Open the OpenAI sign-in page ourselves: Codex's app-server login returns the
  // URL but never opens a browser. Normally this is ChatGPT's OAuth page, which
  // redirects back to Codex on localhost; for the device-code fallback the user
  // also enters the one-time code shown below. Either way Codex then writes
  // ~/.codex/auth.json. The route picks the system browser (browserMode
  // 'external'); the Internal Browser is only a debug override.
  useEffect(() => {
    if (!loginUrl || openedUrlRef.current === loginUrl) return;
    openedUrlRef.current = loginUrl;
    (browserMode === 'external' ? openExternalUrl(loginUrl) : onOpenInternalBrowser(loginUrl)).catch(() => { });
  }, [browserMode, loginUrl, onOpenInternalBrowser]);

  useEffect(() => {
    if (status !== 'done' || finishedRef.current) return;
    finishedRef.current = true;
    // Sign-in finished in the system browser; bring the user back to Cortex.
    if (browserMode === 'external') focusAppWindow().catch(() => { });
    closeInternalBrowser()
      .catch(() => { })
      .finally(onLoggedIn);
  }, [browserMode, closeInternalBrowser, onLoggedIn, status]);

  const inProgress = status === 'running' || status === 'starting';

  const startBrowserSignIn = useCallback(() => { void start(); }, [start]);

  return (
    <div className="cli-login-card" role="status">
      <div className="cli-login-icon" aria-hidden="true">
        <LogIn size={15} />
      </div>
      <div className="cli-login-body">
        <div className="cli-login-title">Sign in to Codex</div>
        {inProgress && deviceCode ? (
          <>
            <div className="cli-login-hint">
              {browserMode === 'external'
                ? 'Sign in on the page that opened in your browser, then enter this code:'
                : 'Sign in on the page that just opened, then enter this code:'}
            </div>
            <div className="cli-login-code-row">
              <button type="button" className="cli-login-code" onClick={copyCode} title="Copy code">
                <span className="cli-login-code-value">{deviceCode}</span>
                {copied ? <Check size={14} /> : <Copy size={14} />}
              </button>
              <CliLoginRestartButton busy={busy} label="Generate a new code" onRestart={regenerate} />
            </div>
          </>
        ) : inProgress && loginUrl ? (
          <>
            <div className="cli-login-hint">
              {browserMode === 'external'
                ? 'Finish signing in on the page that opened in your browser.'
                : 'Finish signing in on the page that just opened.'}
            </div>
            <div className="cli-login-actions">
              <button type="button" disabled>
                <LoaderCircle size={14} className="cli-login-spin" />
                Waiting for sign-in…
              </button>
              <CliLoginRestartButton busy={busy} label="Restart sign-in" onRestart={regenerate} />
            </div>
            <button type="button" className="cli-login-link" onClick={switchToDeviceCode} disabled={busy}>
              Use a one-time code instead
            </button>
          </>
        ) : (
          <>
            <div className="cli-login-hint">Connect your account to start chatting.</div>
            <div className="cli-login-actions">
              <button type="button" onClick={startBrowserSignIn} disabled={busy || inProgress}>
                {inProgress ? <LoaderCircle size={14} className="cli-login-spin" /> : <LogIn size={14} />}
                {inProgress ? 'Waiting for sign-in…' : 'Sign in to Codex'}
              </button>
            </div>
          </>
        )}
        {status === 'error' && (
          <div className="cli-login-error">{errorMessage || 'Could not start Codex login. Try again.'}</div>
        )}
      </div>
    </div>
  );
}
