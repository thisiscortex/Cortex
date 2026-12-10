'use client';

// One app in the toolbar's list: its icon and name (a click moves to that app),
// live state, and the actions on what it runs. Presentational only.

import { useState } from 'react';
import { AppWindow, Copy, ExternalLink, Eye, Hammer, Loader2, PackageMinus, Play, RefreshCw, Square, Trash2, Wand2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { writeClipboard } from '@/lib/clipboard';
import InstalledAppIconPreview from '../installed-apps/InstalledAppIconPreview';
import { isMiniAppActive, type MiniAppRunRowModel } from './miniAppRunModel';
import { RunIconButton } from './RunIconButton';
import styles from './sessionApps.module.css';
import type { MiniAppRunAction } from './useMiniAppRuns';

interface AppRowProps {
  row: MiniAppRunRowModel;
  current: boolean;
  busy: boolean;
  onSelect: () => void;
  onAction: (action: MiniAppRunAction) => void;
  onOpenBuilder: (() => void) | null;
  /** Removes the installed app and keeps its project; absent when not installed. */
  onUninstall: (() => void) | null;
  onDelete: (() => void) | null;
  /** Asks this session's agent to fix the failure; only for the session's own app. */
  onAskAgent?: (() => void) | null;
}

export function AppRow({ row, current, busy, onSelect, onAction, onOpenBuilder, onUninstall, onDelete, onAskAgent = null }: AppRowProps) {
  const t = useTranslations('sessionApps');
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!row.message) return;
    try { await writeClipboard(row.message); setCopied(true); window.setTimeout(() => setCopied(false), 1_500); } catch { /* clipboard refused */ }
  };
  const { app, installed, status, surfaces } = row;
  const devRunning = surfaces.includes('dev');
  const state = surfaces.length
    ? `${t(`status.${status}`)} · ${surfaces.map((surface) => t(`surface.${surface}`)).join(', ')}`
    : app.entry || installed ? t(`status.${status}`) : t('notWritten');

  return (
    <li className={`${styles.row}${current ? ` ${styles.rowCurrent}` : ''}`} data-app={app.name}>
      <button type="button" className={styles.select} onClick={onSelect} aria-current={current || undefined} title={app.path}>
        {installed
          ? <InstalledAppIconPreview icon={installed.icon} className={styles.icon} />
          : <span className={`${styles.icon} ${styles.iconProject}`} aria-hidden><AppWindow size={16} /></span>}
        <span className={styles.details}>
          <span className={styles.title}>
            <span className={styles.name}>{app.name}</span>
            {current ? <span className={styles.tag}>{t('current')}</span> : null}
          </span>
          <span className={`${styles.state} ${styles[status]}`}><span className={styles.dot} aria-hidden /> {state}</span>
        </span>
      </button>
      <span className={styles.actions}>
        {busy ? <Loader2 className={styles.spin} size={14} aria-label={t('working')} /> : null}
        {app.entry ? <RunIconButton label={t('preview')} disabled={busy} onClick={() => onAction('preview')}><Eye size={14} aria-hidden /></RunIconButton> : null}
        {installed ? <RunIconButton label={t('openApp')} disabled={busy} onClick={() => onAction('open')}><ExternalLink size={14} aria-hidden /></RunIconButton> : null}
        {devRunning ? (
          <RunIconButton label={t('restartDev')} disabled={busy} onClick={() => onAction('restartDev')}><RefreshCw size={14} aria-hidden /></RunIconButton>
        ) : installed?.native ? (
          <RunIconButton label={t('startDev')} disabled={busy} onClick={() => onAction('startDev')}><Play size={14} aria-hidden /></RunIconButton>
        ) : null}
        {isMiniAppActive(row) ? <RunIconButton label={t('stop')} danger disabled={busy} onClick={() => onAction('stop')}><Square size={13} aria-hidden /></RunIconButton> : null}
        {onOpenBuilder ? <RunIconButton label={t('openBuilder')} onClick={onOpenBuilder}><Hammer size={14} aria-hidden /></RunIconButton> : null}
        {onUninstall ? <RunIconButton label={t('uninstallApp')} disabled={busy} onClick={onUninstall}><PackageMinus size={14} aria-hidden /></RunIconButton> : null}
        {onDelete ? <RunIconButton label={t('deleteApp')} danger disabled={busy} onClick={onDelete}><Trash2 size={14} aria-hidden /></RunIconButton> : null}
      </span>
      {row.message ? <div className={styles.failureBox}>
        <pre className={styles.failure}>{row.message}</pre>
        <span className={styles.failureActions}>
          <button type="button" onClick={() => void copy()}><Copy size={12} aria-hidden />{copied ? t('copied') : t('copyLog')}</button>
          {onAskAgent ? <button type="button" onClick={onAskAgent}><Wand2 size={12} aria-hidden />{t('askAgent')}</button> : null}
        </span>
      </div> : null}
    </li>
  );
}
