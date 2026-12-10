'use client';

// The list the toolbar opens above itself: every mini app, what runs, and the
// way to another app or a new one.

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Search, Square } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { readFontScale } from '../updater/updatePopupPlacement';
import { askAgentFixPrompt } from '../installed-apps/InstallAppError';
import { AppRow } from './AppRow';
import { CortexAppRow } from './CortexAppRow';
import { DevelopAppRow } from './DevelopAppRow';
import { matchesMiniAppQuery } from './miniAppRunModel';
import styles from './sessionApps.module.css';
import type { CortexAppController } from './useCortexApp';
import type { MiniAppRunsState } from './useMiniAppRuns';

const WIDTH = 460;
/** Past this many apps the list gets a filter field. */
const SEARCH_FROM = 6;

interface AppsPopoverProps {
  anchor: RefObject<HTMLElement | null>;
  runs: MiniAppRunsState;
  currentKey: string | null;
  /** Cortex's own row; its app is null without Builder. */
  cortex: CortexAppController;
  cortexCurrent: boolean;
  onSelectCortex: () => void;
  onOpenCortexBuilder: () => void;
  onSelect: (key: string) => void;
  onCreate: () => void;
  onOpenBuilder: ((path: string) => void) | null;
  onDelete: ((key: string) => void) | null;
  onClose: () => void;
  /** Sends a message in this session; the current app's failure can go to its agent. */
  onAskAgent?: ((text: string) => void) | null;
}

export function AppsPopover({ anchor, runs, currentKey, cortex, cortexCurrent, onSelectCortex, onOpenCortexBuilder, onSelect, onCreate, onOpenBuilder, onDelete, onClose, onAskAgent = null }: AppsPopoverProps) {
  const t = useTranslations('sessionApps');
  const ti = useTranslations('installApp');
  const ref = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [place, setPlace] = useState({ left: 12, bottom: 60 });

  useLayoutEffect(() => {
    const fit = () => {
      const rect = anchor.current?.getBoundingClientRect();
      if (!rect) return;
      // `body` is zoomed by the app's text size: screen measurements have to be
      // divided back before they become CSS offsets.
      const scale = readFontScale();
      const viewport = window.innerWidth / scale;
      const width = Math.min(WIDTH, viewport - 24);
      setPlace({ left: Math.max(12, Math.min(rect.left / scale, viewport - width - 12)), bottom: (window.innerHeight - rect.top) / scale + 8 });
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [anchor]);

  useEffect(() => {
    ref.current?.focus();
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!ref.current?.contains(target) && !anchor.current?.contains(target)) onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
      anchor.current?.focus();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [anchor, onClose]);

  const visible = runs.rows.filter((row) => matchesMiniAppQuery(row, query));
  const needle = query.trim().toLowerCase();
  const cortexShown = cortex.app && (!needle || `${cortex.app.name}\n${cortex.app.path}`.toLowerCase().includes(needle));
  const total = runs.rows.length + (cortex.app ? 1 : 0);
  const running = runs.activeCount + (cortex.running ? 1 : 0);
  const stopAll = () => {
    void runs.stopAll();
    if (cortex.running) void cortex.act('stop');
  };

  return createPortal(
    <div ref={ref} className={styles.popover} style={place} role="dialog" aria-label={t('listLabel')} tabIndex={-1}>
      <div className={styles.head}>
        <strong>{t('heading')}</strong>
        <span>{t('summary', { total, running })}</span>
      </div>
      {runs.rows.length >= SEARCH_FROM ? (
        <label className={styles.search}>
          <Search size={13} aria-hidden />
          <input type="search" aria-label={t('search')} placeholder={t('search')} value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
      ) : null}
      {runs.error || cortex.error ? <p className={styles.error} role="alert">{runs.error || cortex.error}</p> : null}
      <ul className={styles.list}>
        {cortexShown ? (
          <CortexAppRow
            app={cortex.app!}
            current={cortexCurrent}
            busy={cortex.pending}
            onSelect={onSelectCortex}
            onAction={(action) => { void cortex.act(action); }}
            onOpenBuilder={onOpenCortexBuilder}
          />
        ) : null}
        {cortex.app?.otherTargetName ? <DevelopAppRow name={cortex.app.otherTargetName} /> : null}
        {visible.map((row) => (
          <AppRow
            key={row.app.key}
            row={row}
            current={row.app.key === currentKey}
            busy={runs.pending.has(row.app.key)}
            onSelect={() => onSelect(row.app.key)}
            onAction={(action) => { void runs.act(row, action); }}
            onOpenBuilder={onOpenBuilder ? () => onOpenBuilder(row.app.path) : null}
            onUninstall={row.app.installedAppId && runs.available ? () => { void runs.act(row, 'uninstall'); } : null}
            onDelete={onDelete ? () => onDelete(row.app.key) : null}
            onAskAgent={onAskAgent && row.app.key === currentKey && row.message ? () => { onClose(); onAskAgent(askAgentFixPrompt(ti, row.app.name, row.message!)); } : null}
          />
        ))}
      </ul>
      {visible.length === 0 && !(needle && cortexShown) ? <p className={styles.empty}>{query.trim() ? t('noMatch') : t('empty')}</p> : null}
      <div className={styles.foot}>
        <button type="button" className={styles.footButton} onClick={onCreate}><Plus size={13} aria-hidden /> {t('newApp')}</button>
        <button type="button" className={`${styles.footButton} ${styles.footDanger}`} disabled={running === 0 || runs.pending.size > 0 || cortex.pending} onClick={stopAll}>
          <Square size={12} aria-hidden /> {t('stopAll')}
        </button>
      </div>
      <p className={styles.note}>{runs.available ? t('quitNote') : t('desktopOnly')}</p>
    </div>,
    document.body,
  );
}
