import { useEffect } from 'react';
import type { SideChatFeedEvent } from '@/lib/session-side-chat/feed';
import type { SessionSideChatTargetRef } from '@/lib/stores/slices/session-side-chat-slice';
import { useAppStore } from '@/lib/stores/app-store';
import { attentionPollDelay } from '@/lib/poll-attention';
import {
  applySideChatTurnEvent,
  getSideChatEntry,
  resetSideChatEntry,
  sideChatEntryKey,
  updateSideChatEntry,
} from './sessionSideChatStore';

const FEED_URL = '/api/session-side-chat';
/** This window's id for the server's per-window shown-session tracking. */
const CLIENT_ID = `w${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
// Short polls, never a held-open stream: the window's session streams already
// sit near the browser's six-connections-per-host limit. A hidden window must
// still poll well inside the feed's 60 s "shown in a window" horizon.
const POLL_FOCUSED_MS = 1_000;
const POLL_HIDDEN_MS = 15_000;

const agentUserId = (turnId: string) => `agent-u-${turnId}`;
const agentAssistantId = (turnId: string) => `agent-a-${turnId}`;

/**
 * Lets agents (Cortex MCP `side_chat_*`, and so Jarvis voice) drive the side
 * chat: reports the session the workspace shows, and mirrors the agent's
 * actions from the server feed into the side chat store and panel.
 */
export function useSessionSideChatFeed(target: SessionSideChatTargetRef | null) {
  useEffect(() => { reportShownTarget(); }, [target]);

  // The server keeps the shown session in memory only: report it again when
  // this window gains focus (several windows) and when a poll says the server
  // no longer knows this window (restart).
  useEffect(() => {
    window.addEventListener('focus', reportShownTarget);
    return () => window.removeEventListener('focus', reportShownTarget);
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let after: number | null = null;
    let polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      if (timer) { clearTimeout(timer); timer = undefined; }
      try {
        const query = `clientId=${CLIENT_ID}${after === null ? '' : `&after=${after}`}`;
        const response = await fetch(`${FEED_URL}?${query}`, { cache: 'no-store' });
        if (response.ok) {
          const data = await response.json() as { seq: number; known: boolean; events: SideChatFeedEvent[] };
          after = data.seq;
          if (!data.known) reportShownTarget();
          for (const event of data.events) {
            try { applySideChatFeedEvent(event); } catch { /* skip a malformed event */ }
          }
        }
      } catch { /* server restarting; try again on the next tick */ }
      polling = false;
      if (stopped) return;
      timer = setTimeout(poll, attentionPollDelay(POLL_FOCUSED_MS, { hiddenMs: POLL_HIDDEN_MS }));
    };
    // Returning to the window reads the feed at once instead of waiting out
    // the stretched unfocused/hidden interval.
    const pollNow = () => { void poll(); };
    const onVisibilityChange = () => { if (document.visibilityState === 'visible') pollNow(); };
    void poll();
    window.addEventListener('focus', pollNow);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('focus', pollNow);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);
}

function reportShownTarget(): void {
  void fetch(FEED_URL, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clientId: CLIENT_ID,
      target: useAppStore.getState().sessionSideChatTarget,
      focused: typeof document !== 'undefined' && document.hasFocus(),
    }),
  }).catch(() => undefined);
}

function isShown(provider: string, sessionId: string): boolean {
  const shown = useAppStore.getState().sessionSideChatTarget;
  return !!shown && shown.provider === provider && shown.sessionId === sessionId;
}

/** Points the entry at the agent's fork; messages of another fork are not its context. */
function adopt(key: string, sideChatId: string, provider: string, sessionId: string): void {
  const shown = useAppStore.getState().sessionSideChatTarget;
  const settings = shown && isShown(provider, sessionId) ? `${shown.model || ''}|${shown.effort || ''}` : '';
  updateSideChatEntry(key, (entry) => (entry.sideChatId === sideChatId ? entry : {
    ...entry,
    sideChatId,
    status: entry.status === 'streaming' ? 'streaming' : 'ready',
    notice: null,
    expired: false,
    settings,
    messages: entry.sideChatId || entry.expired ? [] : entry.messages,
  }));
}

export function applySideChatFeedEvent(value: SideChatFeedEvent): void {
  const key = sideChatEntryKey(value.provider, value.sessionId);
  switch (value.kind) {
    case 'started':
      adopt(key, value.sideChatId, value.provider, value.sessionId);
      break;
    case 'open':
      if (value.sideChatId) adopt(key, value.sideChatId, value.provider, value.sessionId);
      if (isShown(value.provider, value.sessionId)) useAppStore.getState().openSessionSideChat(value.prefill);
      break;
    case 'user':
      if (getSideChatEntry(key).messages.some((message) => message.id === agentUserId(value.turnId))) break;
      updateSideChatEntry(key, (entry) => ({
        ...entry,
        status: 'streaming',
        notice: null,
        messages: [
          ...entry.messages,
          { id: agentUserId(value.turnId), role: 'user', text: value.text, tools: [] },
          { id: agentAssistantId(value.turnId), role: 'assistant', text: '', tools: [], streaming: true },
        ],
      }));
      break;
    case 'event':
      applySideChatTurnEvent(key, agentAssistantId(value.turnId), value.event);
      break;
    case 'stopped':
      resetSideChatEntry(key);
      if (isShown(value.provider, value.sessionId)) useAppStore.getState().closeSessionSideChat();
      break;
    default: break;
  }
}
