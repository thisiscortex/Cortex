import type { ChatMessage } from '@/lib/types';
import { snapshotSessionTranscriptPages } from '@/lib/session-transcripts/page-client';
import { resetSessionTranscriptPollState, type SessionTranscriptPollState } from '@/lib/session-transcripts/poll-state';

// Renderer memory only. Cached content is display data, never fresh Send authority.
const entries = new Map<string, { state: SessionTranscriptPollState; messages: ChatMessage[]; bytes: number }>();
const ranges = new Map<string, NonNullable<SessionTranscriptPollState['retainedRange']>>();
const itemCosts = new WeakMap<object, number>();
const MAX_SESSIONS = 8;
const MAX_BYTES = 32 * 1024 * 1024; // Estimated retained body cost, not a total-heap ceiling.
let retainedBytes = 0;

export function workerHistoryKey(url: string | null): string | null {
  if (!url) return null;
  const parsed = new URL(url, 'http://cortex.local');
  if (!/^\/api\/session\/[^/]+\/[^/]+(?:\/page)?$/.test(parsed.pathname)) return null;
  parsed.pathname = parsed.pathname.replace(/\/page$/, '');
  for (const key of ['cursor', 'direction', 'limit', 'before', 'preview']) parsed.searchParams.delete(key);
  parsed.searchParams.sort();
  return `${parsed.pathname}${parsed.search}`;
}

function touch(key: string) {
  const entry = entries.get(key);
  if (entry) { entries.delete(key); entries.set(key, entry); }
  return entry;
}

export function readWorkerHistoryMessages(url: string): ChatMessage[] | null {
  const key = workerHistoryKey(url);
  return key ? touch(key)?.messages ?? null : null;
}

export function restoreWorkerHistory(url: string | null, navigationEpoch: number): SessionTranscriptPollState {
  const key = workerHistoryKey(url);
  const entry = key ? touch(key) : undefined;
  return {
    ...(entry?.state ?? resetSessionTranscriptPollState(navigationEpoch)),
    navigationEpoch, appliedRequest: 0, staged: null, stagedStart: undefined,
    retainedRange: key ? ranges.get(key) : undefined,
  };
}

export function rememberWorkerHistory(url: string | null, state: SessionTranscriptPollState): void {
  const key = workerHistoryKey(url);
  if (!key || !state.conversation || !state.active.generation || !state.appliedRequest) return;
  const snapshot = snapshotSessionTranscriptPages(state.active);
  if (snapshot.unresolvedEntryCount > 0) return;
  if (state.retainedRange) {
    ranges.delete(key);
    ranges.set(key, state.retainedRange);
    while (ranges.size > 64) ranges.delete(ranges.keys().next().value!);
  }
  const previous = entries.get(key);
  if (previous?.state.active === state.active && previous.state.conversation === state.conversation) return;
  const messagesById = new Map(snapshot.messages.map(message => [message.transcriptItemId, message]));
  let bytes = 0;
  for (const item of state.active.items.values()) {
    let cost = itemCosts.get(item);
    if (cost === undefined) {
      // Charge the retained DTO's UTF-16 body, plus the materialized fields
      // which allocate new values. Ordinary text/input fields are shared with
      // the DTO: charging their entire body twice falsely evicts resident
      // history and forces a full cursor backfill on navigation.
      cost = 1024 + 2 * JSON.stringify(item.item).length;
      for (const fragments of item.fragments.values()) {
        for (const fragment of fragments) cost += 256 + 2 * fragment.text.length;
      }
      const message = messagesById.get(item.item.itemId);
      if (message) {
        cost += 512 + 128 * ((message.toolUses?.length ?? 0) + (message.images?.length ?? 0));
        for (const field of item.item.fragmentedFields) {
          const value = field.field === 'tool_input' ? message.toolUses?.[field.fieldIndex ?? -1]?.input
            : field.field === 'image_url' ? message.images?.[field.fieldIndex ?? -1]?.url
            : message[field.field];
          cost += 2 * (JSON.stringify(value)?.length ?? 0);
        }
      }
      itemCosts.set(item, cost);
    }
    bytes += cost;
  }
  if (previous) { retainedBytes -= previous.bytes; entries.delete(key); }
  if (bytes > MAX_BYTES) return; // Keep the tiny range hint for automatic re-read on return.
  entries.set(key, { state: { ...state, staged: null, stagedStart: undefined }, messages: [...snapshot.messages], bytes });
  retainedBytes += bytes;
  while (entries.size > MAX_SESSIONS || retainedBytes > MAX_BYTES) {
    const oldest = entries.keys().next().value!;
    retainedBytes -= entries.get(oldest)!.bytes;
    entries.delete(oldest);
  }
}

export function forgetWorkerHistory(url: string): void {
  const key = workerHistoryKey(url);
  if (!key) return;
  const entry = entries.get(key);
  if (entry) retainedBytes -= entry.bytes;
  entries.delete(key);
  ranges.delete(key);
}
