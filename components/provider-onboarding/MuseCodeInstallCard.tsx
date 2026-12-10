'use client';

import { useEffect, useRef, useState } from 'react';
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
        if (!response.ok) throw new Error(data.error || 'Could not check Muse Code installation.');
        if (disposed) return;
        if (data.operation?.provider === 'meta') setOperation(data.operation);
        if (data.providers?.some((provider: { provider: string; installed: boolean }) => provider.provider === 'meta' && provider.installed)) {
          await callbacks.current.onInstalled();
        }
      } catch (cause) {
        if (!disposed) setError(cause instanceof Error ? cause.message : 'Could not check installation.');
      } finally { if (!disposed) setChecking(false); }
    })();
    return () => { disposed = true; };
  }, []);

  useEffect(() => {
    if (!operation || !running(operation)) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const response = await fetch(`/api/cli-updates?operation=${encodeURIComponent(operation.id)}`, { headers: checkHeaders, cache: 'no-store' });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not check installation progress.');
        if (!disposed) { setOperation(data.operation); setError(''); }
      } catch (cause) {
        if (!disposed) setError(cause instanceof Error ? cause.message : 'Could not check installation progress.');
      } finally { if (!disposed) timer = setTimeout(poll, 1_000); }
    };
    void poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [operation?.id, operation?.state]);

  useEffect(() => {
    if (operation?.state !== 'success' || completed.current === operation.id) return;
    completed.current = operation.id;
    void callbacks.current.onInstalled().catch(() => setError('Muse Code is installed. Reopen Meta settings to refresh the connection.'));
  }, [operation?.id, operation?.state]);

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
        throw new Error(data.error || 'Could not install Muse Code.');
      }
      setOperation(data.operation);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not install Muse Code.'); }
    finally { setStarting(false); }
  };

  return <section className={styles.install} aria-label="Install Muse Code" aria-busy={busy}>
    <p>Install Muse Code here, then sign in with your Meta Account.</p>
    <div className={styles.actions}>
      <button type="button" disabled={busy} onClick={() => void start()}>
        {checking ? 'Checking installation…' : busy ? 'Installing Muse Code…' : 'Install Muse Code'}
      </button>
    </div>
    {running(operation) && <p role="status" aria-live="polite">{operation?.phase} — {operation?.progress}% (estimated)</p>}
    {(error || operation?.error) && <p role="alert">{error || operation?.error}</p>}
    {!!operation?.output.length && <details><summary>Installation details</summary><pre className={styles.installOutput}>{operation.output.join('\n')}</pre></details>}
  </section>;
}
