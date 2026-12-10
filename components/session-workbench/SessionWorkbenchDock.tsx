'use client';

import dynamic from 'next/dynamic';
import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import type { BrowserSnapshot } from '../InternalBrowser';
import { LazyPanelFallback } from '../lazy-panel-fallback/LazyPanelFallback';
import MobileEmulatorPanel from '../mobile-emulator/MobileEmulatorPanel';
import { FileViewerPanel } from '../file-viewer/FileViewerPanel';
import { fileViewerBridge } from '@/lib/file-viewer/client';
import { useAppStore } from '@/lib/stores/app-store';
import {
  closeSessionWorkbenchTab,
  browserWorkspaceOwnerForSessionWorkbench,
  openSessionWorkbenchTab,
  type SessionWorkbenchTab,
} from '@/lib/session-workbench';
import { requestSessionSideChatClose, SessionSideChatPanel } from '../session-side-chat/SessionSideChatPanel';
import { SessionWorkbenchHost } from './SessionWorkbenchHost';
import { WorkbenchToolMenu, type SessionWorkbenchSuggestion, type SessionWorkbenchTool } from './NewTabLauncher';

// Split from the main client bundle: the browser (and its exclusive deps)
// loads on first browser-tab open instead of first paint. Mount semantics
// are unchanged — renderTab only mounts it for `kind === 'browser'` tabs.
const InternalBrowser = dynamic(() => import('../InternalBrowser'), {
  ssr: false,
  loading: () => <LazyPanelFallback label="Browser" />,
});

// Split from the main client bundle: the terminal (and its exclusive deps,
// incl. xterm) loads on first terminal-tab open instead of first paint.
// Mount semantics are unchanged — renderTab only mounts it for
// `kind === 'terminal'` tabs.
const QuickTerminal = dynamic(() => import('../QuickTerminal'), {
  ssr: false,
  loading: () => <LazyPanelFallback label="Terminal" />,
});

const BROWSER_HOME_TOOLS: readonly SessionWorkbenchTool[] = [
  'changes', 'terminal', 'files', 'side-chat', 'mobile-emulator', 'more-tools',
];

export function SessionWorkbenchDock({
  ownerKey,
  cwd,
  mobileEmulatorOwner,
  mobileEmulatorAvailable,
  obscureNativeView,
  onBrowserSnapshotChange,
  onBrowserOpenChange,
  onTerminalOpenChange,
  onSimulatorOpenChange,
  onOpenChanges,
  onOpenMoreTools,
}: {
  ownerKey: string;
  cwd?: string;
  mobileEmulatorOwner: string;
  mobileEmulatorAvailable: boolean;
  obscureNativeView: boolean;
  onBrowserSnapshotChange: (snapshot: BrowserSnapshot) => void;
  onBrowserOpenChange: (open: boolean) => void;
  onTerminalOpenChange: (open: boolean) => void;
  onSimulatorOpenChange: (open: boolean) => void;
  onOpenChanges?: () => void;
  onOpenMoreTools?: () => void;
}) {
  const t = useTranslations('sessionWorkbench');
  const browserOwnerKey = browserWorkspaceOwnerForSessionWorkbench(ownerKey);
  const sideChatTarget = useAppStore((state) => state.sessionSideChatTarget);
  const openSideChat = useAppStore((state) => state.openSessionSideChat);

  const selectTool = useCallback((tool: SessionWorkbenchTool, sourceTabId: string, replaceSource = true) => {
    const replaceOptions = replaceSource ? { replaceTabId: sourceTabId } : {};
    if (tool === 'changes') {
      onOpenChanges?.();
      if (replaceSource) closeSessionWorkbenchTab(ownerKey, sourceTabId);
      return;
    }
    if (tool === 'more-tools') {
      onOpenMoreTools?.();
      return;
    }
    if (tool === 'terminal') {
      openSessionWorkbenchTab(ownerKey, { kind: 'terminal', title: t('terminal') }, replaceOptions);
      onTerminalOpenChange(true);
      return;
    }
    if (tool === 'new-page') {
      openSessionWorkbenchTab(ownerKey, { kind: 'browser', title: t('newPage') }, replaceOptions);
      onBrowserOpenChange(true);
      return;
    }
    if (tool === 'side-chat') {
      openSideChat();
      openSessionWorkbenchTab(ownerKey, { kind: 'side-chat', title: t('sideChat') }, replaceOptions);
      return;
    }
    if (tool === 'mobile-emulator') {
      openSessionWorkbenchTab(ownerKey, { kind: 'mobile-emulator', title: t('mobileEmulator') }, replaceOptions);
      onSimulatorOpenChange(true);
      return;
    }
    if (tool === 'files') void chooseFile(ownerKey, replaceSource ? sourceTabId : undefined, t('files'));
  }, [onBrowserOpenChange, onOpenChanges, onOpenMoreTools, onSimulatorOpenChange, onTerminalOpenChange, openSideChat, ownerKey, t]);

  const openSuggestion = useCallback((suggestion: SessionWorkbenchSuggestion, launcherTabId: string) => {
    openSessionWorkbenchTab(ownerKey, {
      kind: 'browser', title: suggestion.title, url: suggestion.url,
    }, { replaceTabId: launcherTabId });
    onBrowserOpenChange(true);
    void fetch('/api/internal-browser', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'navigate', url: suggestion.url, workspaceOwner: browserOwnerKey }),
    }).catch(() => undefined);
  }, [browserOwnerKey, onBrowserOpenChange, ownerKey]);

  const addTab = useCallback(() => {
    openSessionWorkbenchTab(ownerKey, { kind: 'browser', title: t('newPage') });
    onBrowserOpenChange(true);
    void fetch('/api/internal-browser', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'new-page', workspaceOwner: browserOwnerKey }),
    }).catch(() => undefined);
  }, [browserOwnerKey, onBrowserOpenChange, ownerKey, t]);

  const beforeClose = useCallback(async (tab: SessionWorkbenchTab) => {
    if (tab.kind === 'browser') {
      await fetch('/api/internal-browser', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'stop', workspaceOwner: browserOwnerKey }),
      }).catch(() => undefined);
      onBrowserOpenChange(false);
    } else if (tab.kind === 'terminal') {
      await closeOwnedTerminals(ownerKey);
      onTerminalOpenChange(false);
    } else if (tab.kind === 'side-chat') {
      requestSessionSideChatClose();
      return false;
    } else if (tab.kind === 'file') {
      useAppStore.getState().setOwnedFileViewerTarget(ownerKey, null);
    } else if (tab.kind === 'mobile-emulator') {
      onSimulatorOpenChange(false);
    }
    return true;
  }, [browserOwnerKey, onBrowserOpenChange, onSimulatorOpenChange, onTerminalOpenChange, ownerKey]);

  const renderTab = useCallback((tab: SessionWorkbenchTab) => {
    if (tab.kind === 'browser') return (
      <InternalBrowser
        workspaceOwner={browserOwnerKey}
        onSnapshotChange={onBrowserSnapshotChange}
        obscureNativeView={obscureNativeView}
        homeWorkbenchMenu={(
          <WorkbenchToolMenu
            labels={{
              tools: t('tools'),
              names: {
                changes: t('changes'), terminal: t('terminal'), files: t('files'), 'side-chat': t('sideChat'),
                'new-page': t('newPage'), 'mobile-emulator': t('mobileEmulator'), 'more-tools': t('moreTools'),
              },
            }}
            enabled={{
              changes: !!cwd,
              files: !!fileViewerBridge(),
              'side-chat': !!sideChatTarget,
              'mobile-emulator': mobileEmulatorAvailable,
              'more-tools': !!onOpenMoreTools,
            }}
            tools={BROWSER_HOME_TOOLS}
            onSelect={(tool) => selectTool(tool, tab.id, false)}
          />
        )}
      />
    );
    if (tab.kind === 'terminal') return <QuickTerminal owner={ownerKey} cwd={cwd} />;
    if (tab.kind === 'file') return <FileViewerPanel embedded target={tab.target} onClose={() => closeSessionWorkbenchTab(ownerKey, tab.id)} />;
    if (tab.kind === 'side-chat') return <SessionSideChatPanel />;
    if (tab.kind === 'mobile-emulator') return (
      <MobileEmulatorPanel
        owner={mobileEmulatorOwner}
        onClose={() => {
          onSimulatorOpenChange(false);
          closeSessionWorkbenchTab(ownerKey, tab.id);
        }}
      />
    );
    return null;
  }, [browserOwnerKey, cwd, mobileEmulatorAvailable, mobileEmulatorOwner, obscureNativeView, onBrowserSnapshotChange, onOpenMoreTools, onSimulatorOpenChange, ownerKey, selectTool, sideChatTarget, t]);

  return (
    <SessionWorkbenchHost
      ownerKey={ownerKey}
      onAdd={addTab}
      enabledTools={{
        changes: !!cwd,
        files: !!fileViewerBridge(),
        'side-chat': !!sideChatTarget,
        'mobile-emulator': mobileEmulatorAvailable,
        'more-tools': !!onOpenMoreTools,
      }}
      renderTab={renderTab}
      onSelectTool={selectTool}
      onOpenSuggestion={openSuggestion}
      onBeforeClose={beforeClose}
    />
  );
}

async function chooseFile(ownerKey: string, replaceTabId: string | undefined, fallbackTitle: string): Promise<void> {
  const target = await fileViewerBridge()?.pick();
  if (!target) return;
  const title = target.path.split(/[\\/]/).pop() || fallbackTitle;
  openSessionWorkbenchTab(ownerKey, { kind: 'file', title, target }, replaceTabId ? { replaceTabId } : {});
}

async function closeOwnedTerminals(owner: string): Promise<void> {
  const terminal = (window.claudeSessions as unknown as {
    terminal?: { list: (owner: string) => Promise<Array<{ id: string }>>; kill: (id: string, owner: string) => Promise<boolean> };
  } | undefined)?.terminal;
  if (!terminal) return;
  const sessions = await terminal.list(owner).catch(() => []);
  await Promise.all(sessions.map((session) => terminal.kill(session.id, owner).catch(() => false)));
}
