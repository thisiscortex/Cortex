'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, ExternalLink, LoaderCircle, LogIn } from 'lucide-react';
import { openExternalUrl } from '@/lib/browser-actions';

function antigravityCliAuthCodeFromBrowserSnapshot(snapshot: any): string | null {
  const urls = [
    snapshot?.url,
    ...(Array.isArray(snapshot?.pages) ? snapshot.pages.map((page: any) => page?.url) : []),
    ...(Array.isArray(snapshot?.popups) ? snapshot.popups.map((page: any) => page?.url) : []),
  ].filter((url): url is string => typeof url === 'string' && url.length > 0);

  for (const url of urls) {
    try {
      const parsed = new URL(url);
      const code = parsed.searchParams.get('code');
      if (code && /(?:^|\.)antigravity\.google$/i.test(parsed.hostname)) return code;
    } catch {
      // Ignore non-URL browser states.
    }
  }
  return null;
}

function antigravityCliAuthCodeFromPastedValue(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.searchParams.get('code')?.trim() || trimmed;
  } catch {
    return trimmed;
  }
}

export default function AntigravityCliLoginCard({
  autoStart = false,
  onOpenInternalBrowser,
  onCloseInternalBrowser,
  onLoggedIn,
}: {
  autoStart?: boolean;
  onOpenInternalBrowser?: (url: string) => Promise<void>;
  onCloseInternalBrowser: () => Promise<void>;
  onLoggedIn: () => void;
}) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'starting' | 'running' | 'done' | 'error'>('idle');
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [output, setOutput] = useState('');
  const [busy, setBusy] = useState(false);
  const openedUrlRef = useRef<string | null>(null);
  const submittedCodeRef = useRef<string | null>(null);
  const finishedRef = useRef(false);
  const autoStartedRef = useRef(false);

  const applySnapshot = useCallback((data: any) => {
    if (typeof data.id === 'string') setSessionId(data.id);
    if (data.status === 'running' || data.status === 'done' || data.status === 'error') setStatus(data.status);
    if (typeof data.loginUrl === 'string' && data.loginUrl) setLoginUrl(data.loginUrl);
    if (typeof data.output === 'string') setOutput(data.output);
    if (typeof data.error === 'string' && data.error) setOutput((prev) => prev || data.error);
  }, []);

  const start = useCallback(async () => {
    setBusy(true);
    setStatus('starting');
    setOutput('');
    setLoginUrl(null);
    setManualCode('');
    openedUrlRef.current = null;
    submittedCodeRef.current = null;
    finishedRef.current = false;
    try {
      const res = await fetch('/api/antigravity-cli/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || 'Could not start Antigravity login');
      applySnapshot(data);
    } catch (e) {
      setStatus('error');
      setOutput(e instanceof Error ? e.message : 'Could not start Antigravity login');
    } finally {
      setBusy(false);
    }
  }, [applySnapshot]);

  useEffect(() => {
    if (!autoStart || autoStartedRef.current) return;
    autoStartedRef.current = true;
    void start();
  }, [autoStart, start]);

  useEffect(() => {
    if (!sessionId || (status !== 'running' && status !== 'starting')) return;
    let cancelled = false;
    const poll = () => {
      fetch(`/api/antigravity-cli/login?id=${encodeURIComponent(sessionId)}`)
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
    (onOpenInternalBrowser ? onOpenInternalBrowser(loginUrl) : openExternalUrl(loginUrl)).catch(() => { });
  }, [loginUrl, onOpenInternalBrowser]);

  const submitCode = useCallback(async (code: string) => {
    const nextCode = antigravityCliAuthCodeFromPastedValue(code);
    if (!sessionId || !nextCode) return;
    if (submittedCodeRef.current === nextCode) return;
    submittedCodeRef.current = nextCode;
    setBusy(true);
    try {
      const res = await fetch('/api/antigravity-cli/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'input', id: sessionId, input: nextCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || 'Could not submit authorization code');
      applySnapshot(data);
      setManualCode('');
    } catch (e) {
      submittedCodeRef.current = null;
      setOutput((prev) => `${prev}\n${e instanceof Error ? e.message : 'Could not submit authorization code'}`.trim());
    } finally {
      setBusy(false);
    }
  }, [applySnapshot, sessionId]);

  const submitManualCode = useCallback((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submitCode(manualCode);
  }, [manualCode, submitCode]);

  useEffect(() => {
    if (!sessionId || status !== 'running') return;
    let cancelled = false;
    const pollBrowserForCode = async () => {
      try {
        const res = await fetch('/api/internal-browser?screenshot=0');
        const data = await res.json().catch(() => ({}));
        if (cancelled || !res.ok || data.error) return;
        const detected = antigravityCliAuthCodeFromBrowserSnapshot(data);
        if (!detected || submittedCodeRef.current === detected) return;
        setOutput((prev) => `${prev}\nDetected Antigravity authorization code; submitting automatically...`.trim());
        await submitCode(detected);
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
  }, [sessionId, status, submitCode]);

  useEffect(() => {
    if (status !== 'done' || finishedRef.current) return;
    finishedRef.current = true;
    onCloseInternalBrowser()
      .catch(() => { })
      .finally(onLoggedIn);
  }, [onCloseInternalBrowser, onLoggedIn, status]);

  const inProgress = status === 'running' || status === 'starting';

  return (
    <div className="cli-login-card" role="status">
      <div className="cli-login-icon" aria-hidden="true">
        <LogIn size={15} />
      </div>
      <div className="cli-login-body">
        <div className="cli-login-title">Sign in to Antigravity</div>
        <div className="cli-login-hint">
          {loginUrl
            ? 'Complete Google sign-in in your browser, then paste the authorization code.'
            : 'Connect your Google account to use the Antigravity CLI.'}
        </div>
        <div className="cli-login-actions">
          <button type="button" onClick={start} disabled={busy || inProgress}>
            {inProgress ? <LoaderCircle size={14} className="cli-login-spin" /> : <LogIn size={14} />}
            {inProgress ? 'Waiting for Google…' : 'Sign in with Google'}
          </button>
          {loginUrl && (
            <button type="button" onClick={() => (onOpenInternalBrowser ? onOpenInternalBrowser(loginUrl) : openExternalUrl(loginUrl))} disabled={busy}>
              <ExternalLink size={14} />
              Open browser
            </button>
          )}
        </div>
        {loginUrl && (
          <form className="cli-login-code-form" onSubmit={submitManualCode}>
            <input
              type="text"
              value={manualCode}
              onChange={(event) => setManualCode(event.target.value)}
              placeholder="Paste authorization code"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="submit" disabled={busy || !manualCode.trim()}>
              {busy ? <LoaderCircle size={14} className="cli-login-spin" /> : <Check size={14} />}
              Submit
            </button>
          </form>
        )}
        {status === 'error' && (
          <div className="cli-login-error">{output || 'Could not start Antigravity login. Try again.'}</div>
        )}
      </div>
    </div>
  );
}
