'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { CliUpdateOperation } from '@/lib/cli-update-manager';
import styles from './muse-code-login.module.css';

const checkHeaders = { 'x-cortex-cli-check': '1' };
const mutationHeaders = { 'Content-Type': 'application/json', 'x-cortex-cli-update': '1' };
const running = (operation: CliUpdateOperation | null) => operation?.state === 'starting' || operation?.state === 'running';

/** Owns install/retry/polling; reconnects to an in-flight job after reopening. */
export default function MuseCodeInstallCard({ onInstalled, onBusyChange }: {
  onInstalled: () => Promise<void>;
  onBusyChange: (busy: boolean) => void;
}) {
  const t = useTranslations('providerOnboarding');
  const [operation, setOperation] = useState<CliUpdateOperation | null>(null);
  const [starting, setStarting] = useState(false);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState('');
  const callbacks = useRef({ onInstalled, onBusyChange });
  callbacks.current = { onInstalled, onBusyChange };
  const completed = useRef<string | null>(null);
  const busy = starting || checking || running(operation);

  useEffect(() => {
    callbacks.current.onBusyChange(busy);
    return () => callbacks.current.onBusyChange(false);
  }, [busy]);

  useEffect(() => {
    let disposed = false;
    void (async () => {
      try {
        const response = await fetch('/api/cli-updates', { headers: checkHeaders, cache: 'no-store' });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || t('errMuseCheckInstall'));
        if (disposed) return;
        if (data.operation?.provider === 'meta') setOperation(data.operation);
        if (data.providers?.some((provider: { provider: string; installed: boolean }) => provider.provider === 'meta' && provider.installed)) {
          await callbacks.current.onInstalled();
        }
      } catch (cause) {
        if (!disposed) setError(cause instanceof Error ? cause.message : t('errMuseCheck'));
      } finally { if (!disposed) setChecking(false); }
    })();
    return () => { disposed = true; };
  }, [t]);

  useEffect(() => {
    if (!operation || !running(operation)) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const response = await fetch(`/api/cli-updates?operation=${encodeURIComponent(operation.id)}`, { headers: checkHeaders, cache: 'no-store' });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || t('errMuseCheckProgress'));
        if (!disposed) { setOperation(data.operation); setError(''); }
      } catch (cause) {
        if (!disposed) setError(cause instanceof Error ? cause.message : t('errMuseCheckProgress'));
      } finally { if (!disposed) timer = setTimeout(poll, 1_000); }
    };
    void poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [operation?.id, operation?.state, t]);

  useEffect(() => {
    if (operation?.state !== 'success' || completed.current === operation.id) return;
    completed.current = operation.id;
    void callbacks.current.onInstalled().catch(() => setError(t('museInstalledRefresh')));
  }, [operation?.id, operation?.state, t]);

  const start = async () => {
    setStarting(true);
    setError('');
    try {
      const response = await fetch('/api/cli-updates', {
        method: 'POST', headers: mutationHeaders,
        body: JSON.stringify({ action: 'install', provider: 'meta' }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (data.code === 'cli_already_installed') { await callbacks.current.onInstalled(); return; }
        throw new Error(data.error || t('errMuseInstall'));
      }
      setOperation(data.operation);
    } catch (cause) { setError(cause instanceof Error ? cause.message : t('errMuseInstall')); }
    finally { setStarting(false); }
  };

  return <section className={styles.install} aria-label={t('museInstallAria')} aria-busy={busy}>
    <p>{t('museInstallHint')}</p>
    <div className={styles.actions}>
      <button type="button" disabled={busy} onClick={() => void start()}>
        {checking ? t('museChecking') : busy ? t('museInstalling') : t('museInstallBtn')}
      </button>
    </div>
    {running(operation) && <p role="status" aria-live="polite">{operation?.phase} — {operation?.progress}% {t('museEstimated')}</p>}
    {(error || operation?.error) && <p role="alert">{error || operation?.error}</p>}
    {!!operation?.output.length && <details><summary>{t('museInstallDetails')}</summary><pre className={styles.installOutput}>{operation.output.join('\n')}</pre></details>}
  </section>;
}
