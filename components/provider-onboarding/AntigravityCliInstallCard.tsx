'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download, LoaderCircle, RefreshCw } from 'lucide-react';
import type { AntigravityCliStatus } from '../local-llm/types';

export default function AntigravityCliInstallCard({
  status,
  checking,
  onInstalled,
  onRefresh,
}: {
  status: AntigravityCliStatus | null;
  checking: boolean;
  onInstalled: () => void;
  onRefresh: () => void;
}) {
  const t = useTranslations('providerOnboarding');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [installStatus, setInstallStatus] = useState<'idle' | 'starting' | 'running' | 'done' | 'error'>('idle');
  const [output, setOutput] = useState('');
  const [busy, setBusy] = useState(false);
  const finishedRef = useRef(false);

  const applySnapshot = useCallback((data: any) => {
    if (typeof data.id === 'string') setSessionId(data.id);
    if (data.status === 'running' || data.status === 'done' || data.status === 'error') setInstallStatus(data.status);
    if (typeof data.output === 'string') setOutput(data.output);
    if (typeof data.error === 'string' && data.error) setOutput((prev) => prev || data.error);
  }, []);

  const startInstall = useCallback(async () => {
    setBusy(true);
    setInstallStatus('starting');
    setOutput('');
    finishedRef.current = false;
    try {
      const res = await fetch('/api/antigravity-cli/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || t('errAgyInstallStart'));
      applySnapshot(data);
      if (data.auth?.installed === true) onInstalled();
    } catch (e) {
      setInstallStatus('error');
      setOutput(e instanceof Error ? e.message : t('errAgyInstallStart'));
    } finally {
      setBusy(false);
    }
  }, [applySnapshot, onInstalled, t]);

  useEffect(() => {
    if (!sessionId || (installStatus !== 'running' && installStatus !== 'starting')) return;
    let cancelled = false;
    const poll = () => {
      fetch(`/api/antigravity-cli/install?id=${encodeURIComponent(sessionId)}`)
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
  }, [applySnapshot, installStatus, sessionId]);

  useEffect(() => {
    if (installStatus !== 'done' || finishedRef.current) return;
    finishedRef.current = true;
    onInstalled();
  }, [installStatus, onInstalled]);

  const inProgress = installStatus === 'running' || installStatus === 'starting';
  const outputTail = output.trim().split(/\r?\n/).filter(Boolean).slice(-3).join('\n');

  return (
    <div className="cli-login-card" role="status">
      <div className="cli-login-icon" aria-hidden="true">
        <Download size={15} />
      </div>
      <div className="cli-login-body">
        <div className="cli-login-title">{t('agyInstallTitle')}</div>
        <div className="cli-login-hint">
          {inProgress
            ? t('agyInstallingHint')
            : status?.error || t('agyInstallHint')}
        </div>
        <div className="cli-login-actions">
          <button type="button" onClick={startInstall} disabled={busy || inProgress}>
            {inProgress ? <LoaderCircle size={14} className="cli-login-spin" /> : <Download size={14} />}
            {inProgress ? t('installing') : t('agyInstallBtn')}
          </button>
          <button type="button" onClick={onRefresh} disabled={checking}>
            {checking ? <LoaderCircle size={14} className="cli-login-spin" /> : <RefreshCw size={14} />}
            {t('recheck')}
          </button>
        </div>
        {outputTail && (
          <div className={installStatus === 'error' ? 'cli-login-error' : 'cli-login-output'}>
            {outputTail}
          </div>
        )}
      </div>
    </div>
  );
}
