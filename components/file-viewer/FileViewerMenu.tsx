'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Copy, FileText, FolderOpen } from 'lucide-react';
import { AppOverlay } from '../NativeViewOcclusion';
import { useAppStore } from '@/lib/stores/app-store';
import { openLocalFile, revealLocalFile } from '@/lib/file-viewer/client';
import { ipcErrorMessage } from '@/lib/ipc-error-message';
import { writeClipboard } from '@/lib/clipboard';
import styles from './file-viewer.module.css';

export function FileViewerMenu() {
  const ui = useTranslations('interfaceLabels');
  const context = useAppStore((state) => state.fileViewerContext);
  const close = useAppStore((state) => state.setFileViewerContext);
  const [error, setError] = useState<string | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!context) return;
    setError(null);
    const previous = document.activeElement as HTMLElement | null;
    menu.current?.querySelector('button')?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); close(null); }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const buttons = [...menu.current!.querySelectorAll('button')];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[(index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); if (previous?.isConnected) previous.focus(); };
  }, [context, close]);
  if (!context) return null;
  const run = (action: () => Promise<unknown>) => { void action().then(() => close(null), (reason: unknown) => setError(ipcErrorMessage(reason, 'File action failed.'))); };
  return <AppOverlay className={styles.menuBackdrop} onPointerDown={() => close(null)} onContextMenu={(event) => { event.preventDefault(); close(null); }}>
    <div ref={menu} role="menu" aria-label={ui('fileActions')} data-file-viewer-menu data-file-viewer className={styles.menu}
      style={{ left: Math.max(8, Math.min(context.x, window.innerWidth - 252)), top: Math.max(8, Math.min(context.y, window.innerHeight - 200)) }}
      onPointerDown={(event) => event.stopPropagation()}>
      <button className={styles.menuItem} role="menuitem" onClick={() => { const target = context.target; close(null); openLocalFile(target); }}><FileText className={styles.menuIcon} size={15} aria-hidden="true" />{context.openLabel || ui('openInCortex')}</button>
      <button className={styles.menuItem} role="menuitem" onClick={() => run(() => revealLocalFile(context.target.path))}><FolderOpen className={styles.menuIcon} size={15} aria-hidden="true" />{/Win/.test(navigator.platform) ? ui('showInExplorer') : ui('revealInFinder')}</button>
      <button className={styles.menuItem} role="menuitem" onClick={() => run(() => writeClipboard(context.target.path))}><Copy className={styles.menuIcon} size={15} aria-hidden="true" />{ui('copyPath')}</button>
      {error && <p className={styles.menuError} role="alert"><AlertTriangle size={14} aria-hidden="true" />{error}</p>}
    </div>
  </AppOverlay>;
}
