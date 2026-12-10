'use client';

import { useEffect, useRef } from 'react';
import {
  closeSessionWorkbenchTab,
  getSessionWorkbench,
  openSessionWorkbenchTab,
  rekeySessionWorkbench,
  resolveSessionWorkbenchOwner,
  setCurrentSessionWorkbenchOwner,
} from '@/lib/session-workbench';
import { useAppStore } from '@/lib/stores/app-store';
import { useSessionWorkbench } from './useSessionWorkbench';
import { adoptSessionWorkbenchResources } from './adoptSessionWorkbenchResources';
import { cleanupSessionWorkbenchOwner } from './cleanupSessionWorkbenchOwner';

type Visibility = { browser: boolean; terminal: boolean; simulator: boolean };

export function useSessionWorkbenchCoordinator({
  ownerKey,
  browserOpen,
  terminalOpen,
  simulatorOpen,
  mobileEmulatorOwner,
  mobileEmulatorTitle,
  onBrowserOpenChange,
  onTerminalOpenChange,
  onSimulatorOpenChange,
}: {
  ownerKey: string;
  browserOpen: boolean;
  terminalOpen: boolean;
  simulatorOpen: boolean;
  mobileEmulatorOwner: string;
  mobileEmulatorTitle: string;
  onBrowserOpenChange: (open: boolean) => void;
  onTerminalOpenChange: (open: boolean) => void;
  onSimulatorOpenChange: (open: boolean) => void;
}) {
  const state = useSessionWorkbench(ownerKey);
  const previousOwner = useRef('');
  const previousMobileEmulatorOwner = useRef(mobileEmulatorOwner);
  const previousVisibility = useRef<Visibility>({ browser: false, terminal: false, simulator: false });
  const setFileViewerOwner = useAppStore((value) => value.setFileViewerOwner);
  const sideChatOpen = useAppStore((value) => value.sessionSideChatOpen);

  useEffect(() => {
    setCurrentSessionWorkbenchOwner(ownerKey);
    setFileViewerOwner(ownerKey || null);
    // Links opened from the chat land in this session's browser dock.
    window.claudeSessions?.setSessionWorkbenchCurrent?.(ownerKey);
    return () => {
      setCurrentSessionWorkbenchOwner('');
      setFileViewerOwner(null);
      window.claudeSessions?.setSessionWorkbenchCurrent?.('');
    };
  }, [ownerKey, setFileViewerOwner]);

  useEffect(() => {
    if (!ownerKey) return;
    const onOpened = (payload?: { workspaceOwner?: string; activePageId?: string; title?: string; url?: string }) => {
      const eventOwner = resolveSessionWorkbenchOwner(payload?.workspaceOwner || ownerKey);
      openSessionWorkbenchTab(eventOwner, {
        kind: 'browser',
        title: payload?.title || 'Browser',
        pageId: payload?.activePageId,
        url: payload?.url,
      });
      if (eventOwner === ownerKey) onBrowserOpenChange(true);
    };
    return window.claudeSessions?.internalBrowser?.onOpened?.(onOpened);
  }, [onBrowserOpenChange, ownerKey]);

  useEffect(() => {
    const fromOwner = previousMobileEmulatorOwner.current;
    previousMobileEmulatorOwner.current = mobileEmulatorOwner;
    if (fromOwner === mobileEmulatorOwner || !fromOwner.startsWith('draft:') || !mobileEmulatorOwner.startsWith('session:')) return;
    const fromProvider = fromOwner.split(':')[1];
    const toProvider = mobileEmulatorOwner.split(':')[1];
    if (!fromProvider || fromProvider !== toProvider) return;
    const ios = window.claudeSessions?.iosSimulator;
    const android = window.claudeSessions?.androidEmulator;
    void Promise.allSettled([
      ...(ios?.adopt ? [ios.adopt(fromOwner, mobileEmulatorOwner)] : []),
      ...(android?.adopt ? [android.adopt(fromOwner, mobileEmulatorOwner)] : []),
    ]);
  }, [mobileEmulatorOwner]);

  useEffect(() => {
    if (!ownerKey) return;
    const hasBrowser = state.tabs.some((tab) => tab.kind === 'browser');
    const hasTerminal = state.tabs.some((tab) => tab.kind === 'terminal');
    const hasSimulator = state.tabs.some((tab) => tab.kind === 'mobile-emulator');
    const ownerChanged = previousOwner.current !== ownerKey;
    if (ownerChanged) {
      const previous = previousOwner.current;
      if (previous.startsWith('conversation:draft:') && ownerKey.startsWith('session:')) {
        previousOwner.current = ownerKey;
        void adoptSessionWorkbenchResources(previous, ownerKey).then(() => {
          rekeySessionWorkbench(previous, ownerKey);
          useAppStore.getState().adoptFileViewerOwner(previous, ownerKey);
        }).catch(() => cleanupSessionWorkbenchOwner(previous));
        return;
      }
      previousOwner.current = ownerKey;
      previousVisibility.current = { browser: hasBrowser, terminal: hasTerminal, simulator: hasSimulator };
      if (browserOpen !== hasBrowser) onBrowserOpenChange(hasBrowser);
      if (terminalOpen !== hasTerminal) onTerminalOpenChange(hasTerminal);
      if (simulatorOpen !== hasSimulator) onSimulatorOpenChange(hasSimulator);
      return;
    }

    const browserSignalChanged = browserOpen !== previousVisibility.current.browser;
    const terminalSignalChanged = terminalOpen !== previousVisibility.current.terminal;
    const simulatorSignalChanged = simulatorOpen !== previousVisibility.current.simulator;
    if (browserSignalChanged) {
      if (browserOpen && !hasBrowser) openSessionWorkbenchTab(ownerKey, { kind: 'browser', title: 'Browser' });
      if (!browserOpen && hasBrowser) closeKind(ownerKey, 'browser');
    } else if (browserOpen !== hasBrowser) {
      onBrowserOpenChange(hasBrowser);
    }
    if (terminalSignalChanged) {
      if (terminalOpen && !hasTerminal) openSessionWorkbenchTab(ownerKey, { kind: 'terminal', title: 'Terminal' });
      if (!terminalOpen && hasTerminal) closeKind(ownerKey, 'terminal');
    } else if (terminalOpen !== hasTerminal) {
      onTerminalOpenChange(hasTerminal);
    }
    if (simulatorSignalChanged) {
      if (simulatorOpen && !hasSimulator) openSessionWorkbenchTab(ownerKey, { kind: 'mobile-emulator', title: mobileEmulatorTitle });
      if (!simulatorOpen && hasSimulator) closeKind(ownerKey, 'mobile-emulator');
    } else if (simulatorOpen !== hasSimulator) {
      onSimulatorOpenChange(hasSimulator);
    }
    previousVisibility.current = {
      browser: browserSignalChanged ? browserOpen : hasBrowser,
      terminal: terminalSignalChanged ? terminalOpen : hasTerminal,
      simulator: simulatorSignalChanged ? simulatorOpen : hasSimulator,
    };
  }, [browserOpen, mobileEmulatorTitle, onBrowserOpenChange, onSimulatorOpenChange, onTerminalOpenChange, ownerKey, simulatorOpen, state.tabs, terminalOpen]);

  useEffect(() => {
    if (!ownerKey) return;
    const hasSideChat = getSessionWorkbench(ownerKey).tabs.some((tab) => tab.kind === 'side-chat');
    if (sideChatOpen && !hasSideChat) openSessionWorkbenchTab(ownerKey, { kind: 'side-chat', title: 'Side chat' });
    if (!sideChatOpen && hasSideChat) closeKind(ownerKey, 'side-chat');
  }, [ownerKey, sideChatOpen]);

  return state;
}

function closeKind(ownerKey: string, kind: 'browser' | 'terminal' | 'side-chat' | 'mobile-emulator'): void {
  for (const tab of getSessionWorkbench(ownerKey).tabs) {
    if (tab.kind === kind) closeSessionWorkbenchTab(ownerKey, tab.id);
  }
}
