'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink, LoaderCircle, LogIn } from 'lucide-react';
import { copyTextToClipboard, openExternalUrl } from '@/lib/browser-actions';

export default function GrokCliLoginCard({ autoStart = false, onOpenInternalBrowser, onLoggedIn }: {
  autoStart?: boolean;
  onOpenInternalBrowser?: (url: string) => Promise<void>;
  onLoggedIn: () => void;
}) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'starting' | 'running' | 'done' | 'error'>('idle');
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [userCode, setUserCode] = useState<string | null>(null);
  const [output, setOutput] = useState('');
  const [busy, setBusy] = useState(false);
  const openedUrlRef = useRef<string | null>(null);
  const finishedRef = useRef(false);
  const autoStartedRef = useRef(false);

  const applySnapshot = useCallback((data: any) => {
    if (typeof data.id === 'string') setSessionId(data.id);
    if (data.status === 'running' || data.status === 'done' || data.status === 'error') setStatus(data.status);
    if (typeof data.loginUrl === 'string' && data.loginUrl) setLoginUrl(data.loginUrl);
    if (typeof data.userCode === 'string' && data.userCode) setUserCode(data.userCode);
    if (typeof data.output === 'string') setOutput(data.output);
    if (typeof data.error === 'string' && data.error) setOutput((current) => current || data.error);
  }, []);

  const start = useCallback(async () => {
    setBusy(true); setStatus('starting'); setOutput(''); setLoginUrl(null); setUserCode(null);
    openedUrlRef.current = null; finishedRef.current = false;
    try {
      const res = await fetch('/api/grok-cli/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'start' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || 'Could not start Grok sign-in');
      applySnapshot(data);
    } catch (error) {
      setStatus('error'); setOutput(error instanceof Error ? error.message : 'Could not start Grok sign-in');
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
    const poll = () => fetch(`/api/grok-cli/login?id=${encodeURIComponent(sessionId)}`)
      .then((res) => res.json())
      .then((data) => { if (!cancelled) applySnapshot(data); })
      .catch(() => { });
    poll();
    const id = window.setInterval(poll, 1000);
    return () => { cancelled = true; window.clearInterval(id); };
  }, [applySnapshot, sessionId, status]);

  useEffect(() => {
    if (!loginUrl || openedUrlRef.current === loginUrl) return;
    openedUrlRef.current = loginUrl;
    (onOpenInternalBrowser ? onOpenInternalBrowser(loginUrl) : openExternalUrl(loginUrl)).catch(() => { });
  }, [loginUrl, onOpenInternalBrowser]);

  useEffect(() => {
    if (status !== 'done' || finishedRef.current) return;
    finishedRef.current = true;
    onLoggedIn();
  }, [onLoggedIn, status]);

  const inProgress = status === 'running' || status === 'starting';
  const outputTail = output.trim().split(/\r?\n/).filter(Boolean).slice(-3).join('\n');
  return (
    <div className="cli-login-card" role="status">
      <div className="cli-login-icon" aria-hidden="true"><LogIn size={15} /></div>
      <div className="cli-login-body">
        <div className="cli-login-title">Sign in to Grok Build</div>
        <div className="cli-login-hint">
          {loginUrl ? 'Open the xAI device page and complete sign-in with your Grok account.' : 'Connect your Grok account to use Grok Build in Cortex.'}
        </div>
        {userCode && (
          <button type="button" className="cli-login-code" onClick={() => copyTextToClipboard(userCode)} title="Copy code">
            <span className="cli-login-code-value">{userCode}</span><Copy size={14} />
          </button>
        )}
        <div className="cli-login-actions">
          <button type="button" onClick={start} disabled={busy || inProgress}>
            {inProgress ? <LoaderCircle size={14} className="cli-login-spin" /> : <LogIn size={14} />}
            {inProgress ? 'Waiting for sign-in…' : 'Sign in to Grok'}
          </button>
          {loginUrl && <button type="button" onClick={() => (onOpenInternalBrowser ? onOpenInternalBrowser(loginUrl) : openExternalUrl(loginUrl))}><ExternalLink size={14} /> Open browser</button>}
        </div>
        {status === 'error' && <div className="cli-login-error">{outputTail || 'Could not complete Grok sign-in.'}</div>}
        {inProgress && outputTail && <div className="cli-login-output">{outputTail}</div>}
      </div>
    </div>
  );
}
