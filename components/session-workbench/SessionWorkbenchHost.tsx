'use client';

import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import {
  activateSessionWorkbenchTab,
  closeSessionWorkbenchTab,
  type SessionWorkbenchTab,
} from '@/lib/session-workbench';
import { NewTabLauncher, type SessionWorkbenchSuggestion, type SessionWorkbenchTool } from './NewTabLauncher';
import { SessionWorkbenchTabStrip } from './SessionWorkbenchTabStrip';
import { useSessionWorkbench } from './useSessionWorkbench';
import styles from './session-workbench.module.css';

export function SessionWorkbenchHost({
  ownerKey,
  enabledTools,
  suggestions,
  renderTab,
  onSelectTool,
  onOpenSuggestion,
  onAdd,
  onBeforeClose,
}: {
  ownerKey: string;
  enabledTools?: Partial<Record<SessionWorkbenchTool, boolean>>;
  suggestions?: readonly SessionWorkbenchSuggestion[];
  renderTab: (tab: SessionWorkbenchTab) => ReactNode;
  onSelectTool: (tool: SessionWorkbenchTool, launcherTabId: string) => void;
  onOpenSuggestion: (suggestion: SessionWorkbenchSuggestion, launcherTabId: string) => void;
  onAdd: () => void;
  onBeforeClose?: (tab: SessionWorkbenchTab) => boolean | Promise<boolean>;
}) {
  const t = useTranslations('sessionWorkbench');
  const state = useSessionWorkbench(ownerKey);
  const active = state.tabs.find((tab) => tab.id === state.activeTabId) ?? null;
  const hostRef = useRef<HTMLElement>(null);
  const reportedFocusRef = useRef(false);
  const closingShortcutRef = useRef(false);
  const close = useCallback(async (tab: SessionWorkbenchTab) => {
    if (onBeforeClose && await onBeforeClose(tab) === false) return;
    closeSessionWorkbenchTab(ownerKey, tab.id);
  }, [onBeforeClose, ownerKey]);

  useEffect(() => {
    if (!ownerKey || !active) return;
    const report = (focused: boolean) => {
      if (reportedFocusRef.current === focused) return;
      reportedFocusRef.current = focused;
      window.claudeSessions?.setSessionWorkbenchFocused?.(ownerKey, focused);
    };
    const update = (event: Event) => report(!!hostRef.current?.contains(event.target as Node));
    report(!!hostRef.current?.contains(document.activeElement));
    document.addEventListener('pointerdown', update, true);
    document.addEventListener('focusin', update, true);
    return () => {
      document.removeEventListener('pointerdown', update, true);
      document.removeEventListener('focusin', update, true);
      reportedFocusRef.current = false;
      window.claudeSessions?.setSessionWorkbenchFocused?.(ownerKey, false);
    };
  }, [active, ownerKey]);

  useEffect(() => window.claudeSessions?.onSessionWorkbenchShortcut?.((shortcut) => {
    if (shortcut.action === 'activate') {
      const tab = state.tabs[shortcut.index];
      if (tab) activateSessionWorkbenchTab(ownerKey, tab.id);
      return;
    }
    if (shortcut.action !== 'close' || shortcut.workspaceOwner !== ownerKey || !active || closingShortcutRef.current) return;
    closingShortcutRef.current = true;
    void close(active).finally(() => { closingShortcutRef.current = false; });
  }), [active, close, ownerKey, state.tabs]);

  if (!ownerKey || !active) return null;
  return (
    <section ref={hostRef} className={styles.host} aria-label={t('workbench')} data-session-workbench-host>
      <SessionWorkbenchTabStrip
        tabs={state.tabs}
        activeTabId={active.id}
        labels={{ tabs: t('tabs'), add: t('addTab'), close: (title) => t('closeTab', { title }) }}
        onActivate={(tabId) => activateSessionWorkbenchTab(ownerKey, tabId)}
        onClose={(tab) => { void close(tab); }}
        onAdd={onAdd}
      />
      <div
        id={`session-workbench-panel-${active.id}`}
        role="tabpanel"
        aria-labelledby={`session-workbench-tab-${active.id}`}
        className={styles.panel}
      >
        {active.kind === 'new-tab' ? (
          <NewTabLauncher
            labels={{
              title: t('newTab'), tools: t('tools'), suggested: t('suggested'), emptySuggested: t('emptySuggested'),
              names: {
                changes: t('changes'), terminal: t('terminal'), files: t('files'), 'side-chat': t('sideChat'),
                'new-page': t('newPage'), 'mobile-emulator': t('mobileEmulator'), 'more-tools': t('moreTools'),
              },
            }}
            enabled={enabledTools}
            suggestions={suggestions}
            onSelect={(tool) => onSelectTool(tool, active.id)}
            onOpenSuggestion={(suggestion) => onOpenSuggestion(suggestion, active.id)}
          />
        ) : renderTab(active)}
      </div>
    </section>
  );
}
