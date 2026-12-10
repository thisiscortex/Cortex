import type { StateCreator } from 'zustand';
import type { EngineKind } from '@/lib/engines/types';
import type { WorkspaceLayoutSlice } from './workspace-layout-slice';

/** The local session a side chat would fork, published by the workspace coordinator. */
export interface SessionSideChatTargetRef {
  provider: EngineKind;
  slug: string;
  sessionId: string;
  model?: string;
  effort?: string;
}

export interface SessionSideChatPrefill {
  id: number;
  text: string;
}

/**
 * Session side chat panel state. Read by the header entry, the transcript
 * selection toolbar, the keyboard shortcut, the right dock and the panel. The
 * Workbench tabs key visibility by target, while this slice retains the
 * existing header/agent-open contract for the currently active target.
 */
export interface SessionSideChatSlice {
  sessionSideChatOpen: boolean;
  sessionSideChatTarget: SessionSideChatTargetRef | null;
  sessionSideChatPrefill: SessionSideChatPrefill | null;
  sessionSideChatOpenByTarget: Record<string, boolean>;
  sessionSideChatPrefillByTarget: Record<string, SessionSideChatPrefill>;
  setSessionSideChatTarget: (target: SessionSideChatTargetRef | null) => void;
  openSessionSideChat: (prefill?: string) => void;
  closeSessionSideChat: () => void;
  toggleSessionSideChat: () => void;
  consumeSessionSideChatPrefill: (id: number) => void;
}

let prefillSeq = 0;

export const createSessionSideChatSlice: StateCreator<
  SessionSideChatSlice & WorkspaceLayoutSlice,
  [],
  [],
  SessionSideChatSlice
> = (set) => ({
  sessionSideChatOpen: false,
  sessionSideChatTarget: null,
  sessionSideChatPrefill: null,
  sessionSideChatOpenByTarget: {},
  sessionSideChatPrefillByTarget: {},
  setSessionSideChatTarget: (target) => set((state) => {
    if (sameTarget(state.sessionSideChatTarget, target)) return state;
    const key = targetKey(target);
    return {
      sessionSideChatTarget: target,
      sessionSideChatOpen: key ? state.sessionSideChatOpenByTarget[key] === true : false,
      sessionSideChatPrefill: key ? state.sessionSideChatPrefillByTarget[key] ?? null : null,
    };
  }),
  openSessionSideChat: (prefill) => set((state) => {
    const key = targetKey(state.sessionSideChatTarget);
    const nextPrefill = prefill ? { id: ++prefillSeq, text: prefill } : state.sessionSideChatPrefill;
    return {
      sessionSideChatOpen: true,
      ...(key ? {
        sessionSideChatOpenByTarget: { ...state.sessionSideChatOpenByTarget, [key]: true },
        ...(nextPrefill ? {
          sessionSideChatPrefill: nextPrefill,
          sessionSideChatPrefillByTarget: { ...state.sessionSideChatPrefillByTarget, [key]: nextPrefill },
        } : {}),
      } : prefill ? { sessionSideChatPrefill: nextPrefill } : {}),
    };
  }),
  closeSessionSideChat: () => set((state) => {
    const key = targetKey(state.sessionSideChatTarget);
    return {
      sessionSideChatOpen: false,
      ...(key ? { sessionSideChatOpenByTarget: { ...state.sessionSideChatOpenByTarget, [key]: false } } : {}),
    };
  }),
  toggleSessionSideChat: () => set((state) => {
    const open = !state.sessionSideChatOpen;
    const key = targetKey(state.sessionSideChatTarget);
    return {
      sessionSideChatOpen: open,
      ...(key ? { sessionSideChatOpenByTarget: { ...state.sessionSideChatOpenByTarget, [key]: open } } : {}),
    };
  }),
  consumeSessionSideChatPrefill: (id) => set((state) => (
    state.sessionSideChatPrefill?.id === id
      ? (() => {
        const key = targetKey(state.sessionSideChatTarget);
        if (!key) return { sessionSideChatPrefill: null };
        const next = { ...state.sessionSideChatPrefillByTarget };
        delete next[key];
        return { sessionSideChatPrefill: null, sessionSideChatPrefillByTarget: next };
      })()
      : state
  )),
});

function targetKey(target: SessionSideChatTargetRef | null): string | null {
  return target ? `${target.provider}:${target.slug}:${target.sessionId}` : null;
}

function sameTarget(a: SessionSideChatTargetRef | null, b: SessionSideChatTargetRef | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.provider === b.provider && a.slug === b.slug && a.sessionId === b.sessionId
    && a.model === b.model && a.effort === b.effort;
}
