import type { EngineKind } from '@/lib/engines/types';
import type { SessionSideChatEvent } from '@/lib/session-side-chat/types';

/**
 * Per-session side chat state, kept outside React so a side chat survives
 * switching sessions and its stream keeps landing while the panel is hidden.
 * In memory only, like the server side.
 */

export interface SideChatToolChip {
  tool: string;
  detail: string;
}

export interface SideChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  tools: SideChatToolChip[];
  streaming?: boolean;
  interrupted?: boolean;
  error?: string;
}

export type SideChatStatus = 'idle' | 'starting' | 'ready' | 'streaming' | 'ended' | 'failed';

export interface SideChatEntry {
  sideChatId: string | null;
  status: SideChatStatus;
  messages: SideChatMessage[];
  /** A start or connection problem shown above the composer. */
  notice: string | null;
  /** `ended` because the server dropped it (expired, restarted, guard stop). */
  expired: boolean;
  /** `model|effort` the server side chat currently follows. */
  settings: string;
}

const EMPTY: SideChatEntry = Object.freeze({
  sideChatId: null, status: 'idle', messages: [], notice: null, expired: false, settings: '',
}) as SideChatEntry;

const entries = new Map<string, SideChatEntry>();
const listeners = new Set<() => void>();

export function sideChatEntryKey(provider: EngineKind, sessionId: string): string {
  return `${provider}:${sessionId}`;
}

export function getSideChatEntry(key: string): SideChatEntry {
  return entries.get(key) ?? EMPTY;
}

export function updateSideChatEntry(key: string, update: (entry: SideChatEntry) => SideChatEntry): void {
  entries.set(key, update(getSideChatEntry(key)));
  for (const listener of listeners) listener();
}

export function resetSideChatEntry(key: string): void {
  if (!entries.delete(key)) return;
  for (const listener of listeners) listener();
}

export function subscribeSideChatEntries(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Applies one streamed turn event to the assistant message `assistantId`.
 * Shared by panel-sent turns and agent-sent turns mirrored from the feed.
 */
export function applySideChatTurnEvent(key: string, assistantId: string, event: SessionSideChatEvent): void {
  const patch = (update: (message: SideChatMessage) => SideChatMessage) => patchSideChatMessage(key, assistantId, update);
  switch (event.type) {
    case 'delta': patch((m) => ({ ...m, text: m.text + event.text })); break;
    case 'assistant': patch((m) => ({ ...m, text: event.text })); break;
    case 'tool_use': patch((m) => ({ ...m, tools: [...m.tools, { tool: event.tool, detail: event.detail }] })); break;
    case 'turn_end':
      patch((m) => ({ ...m, streaming: false, interrupted: event.interrupted, error: event.error }));
      updateSideChatEntry(key, (value) => (value.status === 'streaming' ? { ...value, status: 'ready' } : value));
      break;
    case 'closed':
      updateSideChatEntry(key, (value) => ({ ...value, status: 'ended', expired: true, sideChatId: null }));
      break;
    default: break;
  }
}

/** Applies `update` to the message with `id`, leaving the others untouched. */
export function patchSideChatMessage(
  key: string,
  id: string,
  update: (message: SideChatMessage) => SideChatMessage,
): void {
  updateSideChatEntry(key, (entry) => ({
    ...entry,
    messages: entry.messages.map((message) => (message.id === id ? update(message) : message)),
  }));
}
