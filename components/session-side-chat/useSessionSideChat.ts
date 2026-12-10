import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { SessionSideChatEvent } from '@/lib/session-side-chat/types';
import type { SessionSideChatTargetRef } from '@/lib/stores/slices/session-side-chat-slice';
import {
  applySideChatTurnEvent,
  getSideChatEntry,
  patchSideChatMessage,
  resetSideChatEntry,
  sideChatEntryKey,
  subscribeSideChatEntries,
  updateSideChatEntry,
  type SideChatEntry,
} from './sessionSideChatStore';

const EXPIRED_CODE = 'not_running';
const settingsOf = (target: SessionSideChatTargetRef) => `${target.model || ''}|${target.effort || ''}`;
let messageSeq = 0;
const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++messageSeq}`;

function sideChatUrl(target: SessionSideChatTargetRef, suffix = ''): string {
  return `/api/session/${encodeURIComponent(target.slug)}/${encodeURIComponent(target.sessionId)}/side-chat${suffix}`;
}

function request(target: SessionSideChatTargetRef, suffix: string, method: string, body: Record<string, unknown>) {
  return fetch(sideChatUrl(target, suffix), {
    method,
    headers: {
      'Content-Type': 'application/json',
      // Required for Meta; harmless for the others.
      'x-cortex-meta-model-api': '1',
    },
    body: JSON.stringify({ provider: target.provider, ...body }),
  });
}

async function errorFrom(response: Response): Promise<{ message: string; code?: string }> {
  const data = await response.json().catch(() => ({}));
  return { message: typeof data?.error === 'string' ? data.error : `Request failed (${response.status})`, code: data?.code };
}

/**
 * The side chat for one session: start, send (NDJSON), interrupt, stop. State
 * lives in sessionSideChatStore, keyed by provider and session.
 */
export function useSessionSideChat(target: SessionSideChatTargetRef | null) {
  const key = target ? sideChatEntryKey(target.provider, target.sessionId) : '';
  const entry: SideChatEntry = useSyncExternalStore(
    subscribeSideChatEntries,
    () => getSideChatEntry(key),
    () => getSideChatEntry(key),
  );

  const start = useCallback(async () => {
    if (!target) return;
    const current = getSideChatEntry(key);
    if (current.status === 'starting') return;
    // A new fork after an ended one remembers nothing; do not show the old messages as context.
    updateSideChatEntry(key, (value) => ({ ...value, status: 'starting', notice: null, expired: false, messages: value.expired ? [] : value.messages }));
    try {
      const response = await request(target, '', 'POST', { model: target.model, effort: target.effort });
      if (!response.ok) {
        const failure = await errorFrom(response);
        updateSideChatEntry(key, (value) => ({ ...value, status: 'failed', notice: failure.message }));
        return;
      }
      const data = await response.json();
      updateSideChatEntry(key, (value) => ({
        ...value, sideChatId: String(data.sideChatId), status: 'ready', notice: null, settings: settingsOf(target),
      }));
    } catch (error) {
      updateSideChatEntry(key, (value) => ({ ...value, status: 'failed', notice: error instanceof Error ? error.message : 'Could not start the side chat.' }));
    }
  }, [key, target]);

  const send = useCallback(async (text: string) => {
    const current = getSideChatEntry(key);
    if (!target || !current.sideChatId || current.status !== 'ready') return false;
    const userId = nextId('u');
    const assistantId = nextId('a');
    updateSideChatEntry(key, (value) => ({
      ...value,
      status: 'streaming',
      notice: null,
      messages: [
        ...value.messages,
        { id: userId, role: 'user', text, tools: [] },
        { id: assistantId, role: 'assistant', text: '', tools: [], streaming: true },
      ],
    }));
    const patch = (update: Parameters<typeof patchSideChatMessage>[2]) => patchSideChatMessage(key, assistantId, update);
    let ended = false;
    const apply = (event: SessionSideChatEvent) => {
      if (event.type === 'turn_end') ended = true;
      applySideChatTurnEvent(key, assistantId, event);
    };
    try {
      const response = await request(target, '/message', 'POST', { sideChatId: current.sideChatId, text });
      if (!response.ok || !response.body) {
        const failure = await errorFrom(response);
        const expired = failure.code === EXPIRED_CODE;
        patch((m) => ({ ...m, streaming: false, error: expired ? undefined : failure.message }));
        updateSideChatEntry(key, (value) => (expired
          ? { ...value, status: 'ended', expired: true, sideChatId: null }
          : { ...value, status: 'ready' }));
        return true;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index: number;
        while ((index = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 1);
          if (line.trim()) apply(JSON.parse(line) as SessionSideChatEvent);
        }
      }
    } catch (error) {
      patch((m) => ({ ...m, error: error instanceof Error ? error.message : 'Connection lost.' }));
    }
    if (!ended) {
      patch((m) => ({ ...m, streaming: false }));
      updateSideChatEntry(key, (value) => (value.status === 'streaming' ? { ...value, status: 'ready' } : value));
    }
    return true;
  }, [key, target]);

  const interrupt = useCallback(async () => {
    const current = getSideChatEntry(key);
    if (!target || !current.sideChatId) return;
    await request(target, '/interrupt', 'POST', { sideChatId: current.sideChatId }).catch(() => undefined);
  }, [key, target]);

  /** Ends the side chat on the server and forgets its messages. */
  const stop = useCallback(async () => {
    const current = getSideChatEntry(key);
    resetSideChatEntry(key);
    if (!target || !current.sideChatId) return;
    await request(target, '', 'DELETE', { sideChatId: current.sideChatId }).catch(() => undefined);
  }, [key, target]);

  // Follow the parent's model/effort; the server applies it from the next message.
  const settings = target ? settingsOf(target) : '';
  useEffect(() => {
    if (!target || !entry.sideChatId || entry.settings === settings) return;
    updateSideChatEntry(key, (value) => ({ ...value, settings }));
    void request(target, '', 'PATCH', { sideChatId: entry.sideChatId, model: target.model, effort: target.effort })
      .catch(() => undefined);
  }, [entry.sideChatId, entry.settings, key, settings, target]);

  return { entry, start, send, interrupt, stop };
}
