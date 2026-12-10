'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink, LoaderCircle, LogIn } from 'lucide-react';
import { copyTextToClipboard, openExternalUrl } from '@/lib/browser-actions';

export default function KimiCliLoginCard({
  autoStart = false,
  onOpenInternalBrowser,
  purchaseRequired = false,
  statusMessage,
  onLoggedIn,
}: {
  autoStart?: boolean;
  onOpenInternalBrowser?: (url: string) => Promise<void>;
  purchaseRequired?: boolean;
  statusMessage?: string;
  onLoggedIn: () => void;
}) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'starting' | 'running' | 'done' | 'error'>('idle');
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [userCode, setUserCode] = useState<string | null>(null);
  const [sessionPurchaseRequired, setSessionPurchaseRequired] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const openedUrlRef = useRef<string | null>(null);
  const finishedRef = useRef(false);
  const autoStartedRef = useRef(false);

  const applySnapshot = useCallback((data: any) => {
    if (typeof data.id === 'string') setSessionId(data.id);
    if (data.status === 'running' || data.status === 'done' || data.status === 'error') setStatus(data.status);
    if (typeof data.loginUrl === 'string' && data.loginUrl) setLoginUrl(data.loginUrl);
    if (typeof data.userCode === 'string' && data.userCode) setUserCode(data.userCode);
    if (typeof data.purchaseRequired === 'boolean') setSessionPurchaseRequired(data.purchaseRequired);
    if (typeof data.error === 'string' && data.error) setErrorMessage(data.error);
  }, []);

  const start = useCallback(async () => {
    setBusy(true);
    setStatus('starting');
    setSessionPurchaseRequired(false);
    setErrorMessage(null);
    setLoginUrl(null);
    setUserCode(null);
    openedUrlRef.current = null;
    finishedRef.current = false;
    try {
      const res = await fetch('/api/kimi-cli/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not start Kimi sign-in');
      applySnapshot(data);
    } catch (error) {
      setStatus('error');
      setErrorMessage(error instanceof Error ? error.message : 'Could not start Kimi sign-in');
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
    const poll = () => fetch(`/api/kimi-cli/login?id=${encodeURIComponent(sessionId)}`)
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
  const requiresPurchase = status !== 'done' && (purchaseRequired || sessionPurchaseRequired);
  const message = errorMessage || statusMessage;

  return (
    <div className="cli-login-card" role="status">
      <div className="cli-login-icon" aria-hidden="true"><LogIn size={15} /></div>
      <div className="cli-login-body">
        <div className="cli-login-title">{requiresPurchase ? 'Kimi Code plan required' : 'Sign in to Kimi'}</div>
        <div className="cli-login-hint">
          {requiresPurchase
            ? 'Purchase Kimi Code access for this account, then check again.'
            : loginUrl ? 'Complete Kimi authorization in your browser, then return to Cortex.' : 'Connect your Kimi account to use Kimi Code in Cortex.'}
        </div>
        {userCode && (
          <button type="button" className="cli-login-code" onClick={() => copyTextToClipboard(userCode)} title="Copy code">
            <span className="cli-login-code-value">{userCode}</span><Copy size={14} />
          </button>
        )}
        <div className="cli-login-actions">
          <button type="button" onClick={start} disabled={busy || inProgress}>
            {inProgress ? <LoaderCircle size={14} className="cli-login-spin" /> : <LogIn size={14} />}
            {inProgress ? 'Waiting for sign-in…' : requiresPurchase ? 'Check again' : 'Sign in to Kimi'}
          </button>
          {!requiresPurchase && loginUrl && <button type="button" onClick={() => (onOpenInternalBrowser ? onOpenInternalBrowser(loginUrl) : openExternalUrl(loginUrl))}><ExternalLink size={14} /> Open browser</button>}
        </div>
        {(requiresPurchase || status === 'error') && <div className="cli-login-error">{message || (requiresPurchase ? 'Kimi Code requires an active paid plan.' : 'Could not complete Kimi sign-in.')}</div>}
      </div>
    </div>
  );
}
