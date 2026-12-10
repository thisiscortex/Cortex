'use client';

// The workspace-wide part of an agent's mini app action: show Builder when the
// agent asks to, step Builder aside while the chat on screen waits for an
// approval (its card is under the overlay), keep the sidebar's Builder badges
// current, and clear up after a deleted app as the toolbar's own delete does.

import { useRef } from 'react';
import { refreshMiniAppProjects } from '../cortex-builder/mini-app/miniAppProjects';
import { useMiniAppAgentEvents } from './miniAppAgentEvents';
import { MINI_APPS_CHANGED_EVENT } from './useMiniAppSession';

interface Workspace {
  builderInstalled: boolean;
  builderOpen: boolean;
  openInBuilder: (path: string | undefined) => void;
  closeBuilder: () => void;
  /** The provider session of the chat on screen. */
  sessionId: string | undefined;
}

export function useMiniAppAgentWorkspace({ builderInstalled, builderOpen, openInBuilder, closeBuilder, sessionId }: Workspace): void {
  /** The app Builder showed when it stepped aside for an approval card. */
  const aside = useRef<{ path: string | null } | null>(null);
  useMiniAppAgentEvents((event) => {
    if (event.type === 'open-builder') {
      if (builderInstalled) openInBuilder(event.path ?? undefined);
      return;
    }
    if (event.type === 'approval') {
      if (event.pending) {
        if (!builderOpen || !event.sessionId || event.sessionId !== sessionId) return;
        aside.current = { path: event.path };
        closeBuilder();
      } else if (aside.current) {
        openInBuilder(aside.current.path ?? undefined);
        aside.current = null;
      }
      return;
    }
    if (event.type === 'removed') {
      aside.current = null;
      if (event.entry) void window.claudeSessions?.closeHtmlPreview?.(event.entry).catch(() => undefined);
      window.dispatchEvent(new Event(MINI_APPS_CHANGED_EVENT));
    }
    if (builderInstalled) void refreshMiniAppProjects();
  });
}
