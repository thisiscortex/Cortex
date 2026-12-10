'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { WindowsRustStatus } from '@/lib/installed-apps/local-runtime/windows-rust';
import styles from './windows-rust-setup.module.css';

export function WindowsRustSetup() {
  const t = useTranslations('cortexBuilder.windowsRust');
  const [status, setStatus] = useState<WindowsRustStatus | null>(null);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  const sequence = useRef(0);
  const reading = useRef(false);
  const request = useCallback(async (action?: 'install' | 'cancel') => {
    if (!action && reading.current) return;
    if (!action) reading.current = true;
    const current = ++sequence.current;
    try {
      const response = await fetch('/api/builder/rust-toolchain', action ? {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-cortex-builder-ui': '1' }, body: JSON.stringify({ action }),
      } : { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Rust setup failed.');
      if (mounted.current && current === sequence.current) { setStatus(body.toolchain); setError(''); }
    } catch (cause) { if (mounted.current && current === sequence.current) setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { if (!action) reading.current = false; }
  }, []);
  useEffect(() => { mounted.current = true; void request(); return () => { mounted.current = false; }; }, [request]);
  const active = status?.phase === 'downloading' || status?.phase === 'installing';
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => { void request(); }, 1_000);
    return () => clearInterval(timer);
  }, [active, request]);
  const percent = status?.totalBytes ? Math.min(100, Math.round(status.downloadedBytes / status.totalBytes * 100)) : null;
  return <section className={styles.panel} aria-label={t('title')}>
    <strong>{t('title')}</strong>
    <p>{t('description')}</p>
    <div role="status" aria-live="polite">{status ? t(status.phase, { version: status.version }) : t('checking')}</div>
    {active ? <>
      <progress max={100} value={status?.phase === 'downloading' && percent !== null ? percent : undefined} aria-label={t('progress')} />
      {status?.phase === 'downloading' && percent !== null ? <span>{percent}%</span> : null}
      <button type="button" onClick={() => void request('cancel')}>{t('cancel')}</button>
    </> : status?.phase !== 'ready' ? <button type="button" disabled={!status} onClick={() => void request('install')}>{t('install')}</button> : null}
    {error || status?.error ? <p role="alert">{error || status?.error}</p> : null}
    {status?.lines.length ? <details><summary>{t('logs')}</summary><pre>{status.lines.join('\n')}</pre></details> : null}
  </section>;
}
