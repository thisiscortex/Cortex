import { useEffect } from 'react';
import type { EngineKind } from '@/lib/engines/types';
import { SESSION_SIDE_CHAT } from '@/lib/session-side-chat/capabilities';
import { useAppStore } from '@/lib/stores/app-store';
import { useSessionSideChatFeed } from './useSessionSideChatFeed';

/**
 * Workspace glue for the session side chat: publishes the forkable active
 * session. Workbench tabs own visibility independently from browser/emulator
 * visibility, so navigation never retargets another session's open tab.
 */
export function useSessionSideChatWorkspace({
  session,
  model,
  effort,
}: {
  /** The active local CLI session, or null for drafts and web conversations. */
  session: { provider: EngineKind; slug: string; sessionId: string } | null;
  model?: string;
  effort?: string;
  browserOpen: boolean;
  simulatorOpen: boolean;
  setSimulatorOpen: (open: boolean) => void;
}) {
  const setTarget = useAppStore((state) => state.setSessionSideChatTarget);
  const target = useAppStore((state) => state.sessionSideChatTarget);
  const supported = !!session && !!SESSION_SIDE_CHAT[session.provider];

  useEffect(() => {
    setTarget(supported && session
      ? { provider: session.provider, slug: session.slug, sessionId: session.sessionId, model: model || undefined, effort: effort || undefined }
      : null);
  }, [setTarget, supported, session?.provider, session?.slug, session?.sessionId, model, effort]); // eslint-disable-line react-hooks/exhaustive-deps

  // Agents (Cortex MCP, Jarvis voice) open, ask and stop the side chat through this feed.
  useSessionSideChatFeed(target);
}

/** Keyboard shortcut handler: toggles the side chat when the active session has one. */
export function toggleSessionSideChatIfAvailable(): void {
  const state = useAppStore.getState();
  if (state.sessionSideChatTarget) state.toggleSessionSideChat();
}
