'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Copy, LoaderCircle, Play, RefreshCw, Square, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { AppOverlay } from '@/components/NativeViewOcclusion';
import type { LocalElectronDevDiagnostics } from '@/lib/installed-apps/local-runtime/types';
import { ipcErrorMessage } from '@/lib/ipc-error-message';
import { writeClipboard } from '@/lib/clipboard';
import { installedAppsBridge } from './bridge';
import styles from './mini-app-native-debug-dialog.module.css';

const EMPTY: LocalElectronDevDiagnostics = { state: 'stopped', running: false, log: '', capturedAt: '' };

function short(value?: string): string {
  return value ? `${value.slice(0, 12)}…` : '—';
}

function time(value?: string): string {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}

export default function MiniAppNativeDebugDialog({ appId, projectName, sourceHash, onClose }: {
  appId: string;
  projectName: string;
  sourceHash: string;
  onClose: () => void;
}) {
  const t = useTranslations('miniAppBar');
  const locale = useLocale();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [diagnostics, setDiagnostics] = useState<LocalElectronDevDiagnostics>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async () => {
    const bridge = installedAppsBridge();
    if (!bridge) return;
    try { setDiagnostics(await bridge.devDiagnostics(appId)); setError(''); }
    catch (reason) { setError(ipcErrorMessage(reason, t('nativeDebugReadFailed'))); }
  }, [appId, t]);

  useEffect(() => {
    closeRef.current?.focus();
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, diagnostics.running ? 1_000 : 2_500);
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    return () => { window.clearInterval(timer); document.removeEventListener('keydown', key); };
  }, [diagnostics.running, onClose, refresh]);

  const act = async (action: 'start' | 'restart' | 'stop') => {
    const bridge = installedAppsBridge();
    if (!bridge) return;
    setBusy(true); setError('');
    try {
      if (action === 'start') await bridge.startDev(appId, { locale });
      else if (action === 'restart') await bridge.restartDev(appId, { locale });
      else await bridge.stopDev(appId);
      await refresh();
    } catch (reason) { setError(ipcErrorMessage(reason, t('nativeActionFailed'))); }
    finally { setBusy(false); }
  };

  const copy = async () => {
    const summary = [
      `${projectName} · ${diagnostics.state}`,
      `PID: ${diagnostics.pid ?? 'none'}`,
      `Run: ${diagnostics.runId ?? 'none'}`,
      `Source: ${diagnostics.sourceHash ?? sourceHash}`,
      `Binary: ${diagnostics.binaryHash ?? 'unknown'}`,
      `Started: ${diagnostics.startedAt ?? 'unknown'}`,
      `Exited: ${diagnostics.exitedAt ?? 'not exited'}`,
      `Exit code: ${diagnostics.exitCode ?? 'none'} · Signal: ${diagnostics.signal ?? 'none'}`,
      '', diagnostics.log || t('nativeDebugNoLogs'),
    ].join('\n');
    try { await writeClipboard(summary); setCopied(true); window.setTimeout(() => setCopied(false), 1_500); }
    catch { setError(t('nativeDebugCopyFailed')); }
  };

  const stale = !!diagnostics.sourceHash && diagnostics.sourceHash !== sourceHash;
  if (typeof document === 'undefined') return null;
  return createPortal(
    <AppOverlay className={styles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="miniapp-native-debug-title">
        <header className={styles.header}>
          <div><span>{t('nativeDebugEyebrow')}</span><h2 id="miniapp-native-debug-title">{projectName}</h2></div>
          <button ref={closeRef} type="button" className={styles.iconButton} aria-label={t('nativeDebugClose')} onClick={onClose}><X size={17} /></button>
        </header>
        <div className={styles.statusLine} data-state={stale ? 'stale' : diagnostics.state}>
          <i aria-hidden="true" /><strong>{stale ? t('nativeRunningStaleShort') : diagnostics.state}</strong>
          <span>{t('nativeDebugCapture')}</span>
        </div>
        <dl className={styles.metadata}>
          <div><dt>{t('nativeDebugPid')}</dt><dd>{diagnostics.pid ?? '—'}</dd></div>
          <div><dt>{t('nativeDebugRun')}</dt><dd title={diagnostics.runId}>{short(diagnostics.runId)}</dd></div>
          <div><dt>{t('nativeDebugSource')}</dt><dd title={diagnostics.sourceHash || sourceHash}>{short(diagnostics.sourceHash || sourceHash)}</dd></div>
          <div><dt>{t('nativeDebugBinary')}</dt><dd title={diagnostics.binaryHash}>{short(diagnostics.binaryHash)}</dd></div>
          <div><dt>{t('nativeDebugStarted')}</dt><dd>{time(diagnostics.startedAt)}</dd></div>
          <div><dt>{t('nativeDebugExit')}</dt><dd>{diagnostics.exitedAt ? `${diagnostics.exitCode ?? '—'} · ${diagnostics.signal || '—'}` : '—'}</dd></div>
        </dl>
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        <div className={styles.logHead}><strong>{t('nativeDebugLogs')}</strong><span>{diagnostics.logBytes ?? 0} B{diagnostics.logTruncated ? ` · ${t('nativeDebugTruncated')}` : ''}</span></div>
        <pre className={styles.log} aria-label={t('nativeDebugLogs')}>{diagnostics.log || t('nativeDebugNoLogs')}</pre>
        <footer className={styles.actions}>
          <button type="button" onClick={() => void refresh()} disabled={busy}><RefreshCw size={14} />{t('nativeDebugRefresh')}</button>
          <button type="button" onClick={() => void copy()}><Copy size={14} />{copied ? t('nativeDebugCopied') : t('nativeDebugCopy')}</button>
          <span />
          {diagnostics.running ? <>
            <button type="button" onClick={() => void act('restart')} disabled={busy}>{busy ? <LoaderCircle className={styles.spinner} size={14} /> : <RefreshCw size={14} />}{t('nativeRestart')}</button>
            <button type="button" onClick={() => void act('stop')} disabled={busy}><Square size={12} fill="currentColor" />{t('nativeStop')}</button>
          </> : <button type="button" className={styles.primary} onClick={() => void act('start')} disabled={busy}>{busy ? <LoaderCircle className={styles.spinner} size={14} /> : <Play size={13} fill="currentColor" />}{t('nativeDebugStart')}</button>}
        </footer>
      </section>
    </AppOverlay>,
    document.body,
  );
}
