import type { ChatMessage } from '@/lib/types';

type FragmentField = 'text' | 'thinking' | 'tool_input' | 'image_url';

export interface SessionTranscriptPageClientItem {
  readonly position: number;
  readonly itemId: string;
  readonly message: Record<string, unknown>;
  readonly fragmentedFields: readonly { readonly field: FragmentField; readonly fieldIndex?: number }[];
  readonly materialization?: { readonly hidden: true };
}

export interface SessionTranscriptPageClientFragment {
  readonly position: number;
  readonly itemId: string;
  readonly field: FragmentField;
  readonly fieldIndex?: number;
  readonly fragmentId: string;
  readonly offsetBytes: number;
  readonly totalBytes: number;
  readonly text: string;
}

export interface SessionTranscriptPageClientOperation {
  readonly position: number;
  readonly itemId: string;
  readonly type: 'update';
  readonly materialization?: { readonly mcpUi: { readonly id: string; readonly uri: string } };
}

export interface SessionTranscriptPageClientPayload {
  readonly schemaVersion: 1;
  readonly generation: string;
  readonly items: readonly SessionTranscriptPageClientItem[];
  readonly fragments: readonly SessionTranscriptPageClientFragment[];
  readonly operations: readonly SessionTranscriptPageClientOperation[];
  readonly pagination: {
    /** Raw entry boundary, not the number of rendered messages. */
    readonly start?: number;
    readonly totalItems: number;
    readonly totalEntries: number;
    readonly nextCursor: string | null;
  };
}

interface StoredItem {
  readonly item: SessionTranscriptPageClientItem;
  readonly fragments: Map<string, SessionTranscriptPageClientFragment[]>;
  mcpUi?: { readonly id: string; readonly uri: string };
}

export interface SessionTranscriptPageClientState {
  readonly generation: string | null;
  readonly totalItems: number;
  readonly totalEntries: number;
  readonly nextCursor: string | null;
  readonly items: ReadonlyMap<string, StoredItem>;
  /** Fragments/updates may precede their envelope during backward traversal. */
  readonly pendingFragments: ReadonlyMap<string, readonly SessionTranscriptPageClientFragment[]>;
  readonly pendingMcpUi: ReadonlyMap<string, { readonly id: string; readonly uri: string }>;
}

export interface SessionTranscriptPageClientSnapshot {
  readonly messages: readonly ChatMessage[];
  readonly incompleteItemCount: number;
  /** Items whose envelope/fragments/update have not assembled into a safe window. */
  readonly unresolvedEntryCount: number;
  readonly presentItemCount: number;
  readonly nextCursor: string | null;
}

export interface SessionTranscriptPageLegacyProjection {
  readonly messages: readonly ChatMessage[];
  readonly pagination: {
    readonly pageStart: number;
    readonly pageEnd: number;
    readonly totalMessages: number;
    readonly nextBefore: number | null;
    readonly estimatedContextTokens: 0;
  };
}

export const EMPTY_SESSION_TRANSCRIPT_PAGE_CLIENT_STATE: SessionTranscriptPageClientState = Object.freeze({
  generation: null,
  totalItems: 0,
  totalEntries: 0,
  nextCursor: null,
  items: new Map(),
  pendingFragments: new Map(),
  pendingMcpUi: new Map(),
});

function fieldKey(field: { readonly field: FragmentField; readonly fieldIndex?: number }): string {
  return `${field.field}:${field.fieldIndex ?? ''}`;
}

function sameJsonValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((entry, index) => sameJsonValue(entry, right[index]));
  }
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord);
  const rightKeys = Object.keys(rightRecord);
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key) => Object.prototype.hasOwnProperty.call(rightRecord, key)
      && sameJsonValue(leftRecord[key], rightRecord[key]));
}

function sameFragment(
  left: SessionTranscriptPageClientFragment,
  right: SessionTranscriptPageClientFragment,
): boolean {
  return left.position === right.position
    && left.itemId === right.itemId
    && left.field === right.field
    && left.fieldIndex === right.fieldIndex
    && left.fragmentId === right.fragmentId
    && left.offsetBytes === right.offsetBytes
    && left.totalBytes === right.totalBytes
    && left.text === right.text;
}

function withFragment(stored: StoredItem, fragment: SessionTranscriptPageClientFragment): {
  readonly stored: StoredItem;
  readonly changed: boolean;
} {
  const key = fieldKey(fragment);
  const current = stored.fragments.get(key) ?? [];
  const existingIndex = current.findIndex((candidate) => candidate.fragmentId === fragment.fragmentId);
  if (existingIndex >= 0 && sameFragment(current[existingIndex], fragment)) return { stored, changed: false };
  const fragments = new Map(stored.fragments);
  const next = [...current];
  if (existingIndex >= 0) next[existingIndex] = fragment;
  else next.push(fragment);
  fragments.set(key, next);
  return { stored: { ...stored, fragments }, changed: true };
}

function validPayload(payload: SessionTranscriptPageClientPayload): boolean {
  return payload.schemaVersion === 1
    && typeof payload.generation === 'string' && payload.generation.length > 0
    && Number.isSafeInteger(payload.pagination.totalItems) && payload.pagination.totalItems >= 0
    && Number.isSafeInteger(payload.pagination.totalEntries) && payload.pagination.totalEntries >= payload.pagination.totalItems
    && (payload.pagination.nextCursor === null || typeof payload.pagination.nextCursor === 'string');
}

/** Add one server page. A generation change replaces all prior partial fragments. */
export function applySessionTranscriptPage(
  state: SessionTranscriptPageClientState,
  payload: SessionTranscriptPageClientPayload,
  options: { readonly preserveCursor?: boolean } = {},
): SessionTranscriptPageClientState {
  if (!validPayload(payload)) throw new Error('The transcript page payload is invalid.');
  const changedGeneration = state.generation !== null && state.generation !== payload.generation;
  const items = changedGeneration ? new Map<string, StoredItem>() : new Map(state.items);
  const pendingFragments = changedGeneration
    ? new Map<string, SessionTranscriptPageClientFragment[]>()
    : new Map([...state.pendingFragments].map(([id, fragments]) => [id, [...fragments]]));
  const pendingMcpUi = changedGeneration
    ? new Map<string, { readonly id: string; readonly uri: string }>()
    : new Map(state.pendingMcpUi);
  let changed = changedGeneration || state.generation === null
    || state.totalItems !== payload.pagination.totalItems
    || state.totalEntries !== payload.pagination.totalEntries;
  for (const item of payload.items) {
    if (!Number.isSafeInteger(item.position) || item.position < 0 || !item.itemId || !item.message || Array.isArray(item.message)) {
      throw new Error('The transcript page item is invalid.');
    }
    const previous = items.get(item.itemId);
    const pending = pendingFragments.get(item.itemId) ?? [];
    let stored = previous && sameJsonValue(previous.item, item)
      ? previous
      : { item, fragments: previous?.fragments ?? new Map<string, SessionTranscriptPageClientFragment[]>(), ...(previous?.mcpUi ? { mcpUi: previous.mcpUi } : {}) };
    if (stored !== previous) changed = true;
    for (const fragment of pending) {
      const applied = withFragment(stored, fragment);
      stored = applied.stored;
      changed ||= applied.changed;
    }
    if (pendingFragments.delete(item.itemId)) changed = true;
    const mcpUi = previous?.mcpUi ?? pendingMcpUi.get(item.itemId);
    if (pendingMcpUi.delete(item.itemId)) changed = true;
    if (mcpUi && !sameJsonValue(stored.mcpUi, mcpUi)) {
      stored = { ...stored, mcpUi };
      changed = true;
    }
    if (stored !== previous) items.set(item.itemId, stored);
  }
  for (const fragment of payload.fragments) {
    const stored = items.get(fragment.itemId);
    if (!Number.isSafeInteger(fragment.position) || fragment.position < 0
      || !Number.isSafeInteger(fragment.offsetBytes) || fragment.offsetBytes < 0
      || !Number.isSafeInteger(fragment.totalBytes) || fragment.totalBytes < 0
      || typeof fragment.text !== 'string') continue;
    if (!stored) {
      const pending = pendingFragments.get(fragment.itemId) ?? [];
      const existingIndex = pending.findIndex((candidate) => candidate.fragmentId === fragment.fragmentId);
      if (existingIndex < 0 || !sameFragment(pending[existingIndex], fragment)) {
        const next = [...pending];
        if (existingIndex >= 0) next[existingIndex] = fragment;
        else next.push(fragment);
        pendingFragments.set(fragment.itemId, next);
        changed = true;
      }
      continue;
    }
    const applied = withFragment(stored, fragment);
    if (applied.changed) {
      items.set(fragment.itemId, applied.stored);
      changed = true;
    }
  }
  for (const operation of payload.operations) {
    if (operation.type !== 'update' || !operation.materialization?.mcpUi) continue;
    const stored = items.get(operation.itemId);
    if (stored) {
      if (!sameJsonValue(stored.mcpUi, operation.materialization.mcpUi)) {
        items.set(operation.itemId, { ...stored, mcpUi: operation.materialization.mcpUi });
        changed = true;
      }
    } else if (!sameJsonValue(pendingMcpUi.get(operation.itemId), operation.materialization.mcpUi)) {
      pendingMcpUi.set(operation.itemId, operation.materialization.mcpUi);
      changed = true;
    }
  }
  const nextCursor = options.preserveCursor && state.generation === payload.generation
    ? state.nextCursor : payload.pagination.nextCursor;
  if (state.nextCursor !== nextCursor) changed = true;
  if (!changed) return state;
  return {
    generation: payload.generation,
    totalItems: payload.pagination.totalItems,
    totalEntries: payload.pagination.totalEntries,
    nextCursor,
    items,
    pendingFragments,
    pendingMcpUi,
  };
}

function joinFragments(fragments: readonly SessionTranscriptPageClientFragment[]): string | null {
  if (!fragments.length) return null;
  const sorted = [...fragments].sort((left, right) => left.offsetBytes - right.offsetBytes);
  const totalBytes = sorted[0]?.totalBytes;
  let offset = 0;
  let text = '';
  for (const fragment of sorted) {
    if (fragment.totalBytes !== totalBytes || fragment.offsetBytes !== offset) return null;
    const bytes = new TextEncoder().encode(fragment.text).byteLength;
    offset += bytes;
    text += fragment.text;
  }
  return offset === totalBytes ? text : null;
}

// Stored items are replaced on envelope/fragment/UI changes. Reuse completed
// messages so an unrelated prepend does not invalidate every bubble's memo.
const completedMessages = new WeakMap<StoredItem, ChatMessage | null>();
const pageSnapshots = new WeakMap<SessionTranscriptPageClientState, SessionTranscriptPageClientSnapshot>();

function completeMessage(stored: StoredItem): ChatMessage | null {
  if (completedMessages.has(stored)) return completedMessages.get(stored)!;
  const message = materializeMessage(stored);
  completedMessages.set(stored, message);
  return message;
}

function materializeMessage(stored: StoredItem): ChatMessage | null {
  const source = stored.item.message;
  const message: Record<string, unknown> = {
    ...source,
    ...(Array.isArray(source.toolUses) ? { toolUses: source.toolUses.map((tool) => ({ ...(tool as Record<string, unknown>) })) } : {}),
    ...(Array.isArray(source.images) ? { images: source.images.map((image) => ({ ...(image as Record<string, unknown>) })) } : {}),
  };
  for (const field of stored.item.fragmentedFields) {
    const value = joinFragments(stored.fragments.get(fieldKey(field)) ?? []);
    if (value === null) return null;
    if (field.field === 'text' || field.field === 'thinking') message[field.field] = value;
    else if (field.field === 'tool_input') {
      const tools = Array.isArray(message.toolUses) ? message.toolUses as Record<string, unknown>[] : null;
      const tool = tools?.[field.fieldIndex ?? -1];
      if (!tool) return null;
      try { tool.input = JSON.parse(value) as unknown; } catch { return null; }
    } else {
      const images = Array.isArray(message.images) ? message.images as Record<string, unknown>[] : null;
      const image = images?.[field.fieldIndex ?? -1];
      if (!image) return null;
      image.url = value;
    }
  }
  if ((message.role !== 'user' && message.role !== 'assistant') || typeof message.text !== 'string') return null;
  if (stored.mcpUi && Array.isArray(message.toolUses) && message.toolUses.length) {
    const last = message.toolUses.at(-1) as Record<string, unknown> | undefined;
    if (last) last.ui = stored.mcpUi;
  }
  Object.defineProperty(message, 'transcriptItemId', {
    value: stored.item.itemId,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return message as unknown as ChatMessage;
}

/** Return only complete, non-hidden messages in chronological presentation order. */
export function snapshotSessionTranscriptPages(state: SessionTranscriptPageClientState): SessionTranscriptPageClientSnapshot {
  const cached = pageSnapshots.get(state);
  if (cached) return cached;
  const sorted = [...state.items.values()].sort((left, right) => left.item.position - right.item.position);
  const messages: ChatMessage[] = [];
  let incompleteItemCount = 0;
  for (const stored of sorted) {
    if (stored.item.materialization?.hidden) continue;
    const message = completeMessage(stored);
    if (message) messages.push(message);
    else incompleteItemCount += 1;
  }
  const unresolvedEntryCount = incompleteItemCount + state.pendingFragments.size + state.pendingMcpUi.size;
  const snapshot = {
    messages,
    incompleteItemCount,
    unresolvedEntryCount,
    presentItemCount: state.items.size,
    nextCursor: state.nextCursor,
  };
  pageSnapshots.set(state, snapshot);
  return snapshot;
}

/** Convert one complete worker page into the existing latest-page renderer shape. */
export function latestSessionTranscriptPageLegacyProjection(
  payload: SessionTranscriptPageClientPayload,
): SessionTranscriptPageLegacyProjection | null {
  const state = applySessionTranscriptPage(EMPTY_SESSION_TRANSCRIPT_PAGE_CLIENT_STATE, payload);
  const snapshot = snapshotSessionTranscriptPages(state);
  if (snapshot.unresolvedEntryCount > 0 || (!snapshot.messages.length && state.totalItems > 0)) return null;
  const pageStart = Math.max(0, state.totalItems - snapshot.messages.length);
  return {
    messages: snapshot.messages,
    pagination: {
      pageStart,
      pageEnd: state.totalItems,
      totalMessages: state.totalItems,
      nextBefore: pageStart > 0 ? pageStart : null,
      estimatedContextTokens: 0,
    },
  };
}
