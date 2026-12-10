import type { ChatMessage } from './types';

export interface LiveTurnTailSnapshot {
  readonly messages: readonly ChatMessage[];
}

interface LiveTurnTailStore {
  snapshot: LiveTurnTailSnapshot;
  listeners: Set<() => void>;
  pendingMessages: readonly ChatMessage[] | null;
  publishGeneration: number;
  scheduled: boolean;
}

const EMPTY_SNAPSHOT: LiveTurnTailSnapshot = Object.freeze({ messages: Object.freeze([]) });
const stores = new Map<string, LiveTurnTailStore>();

function storeFor(conversationKey: string): LiveTurnTailStore {
  let store = stores.get(conversationKey);
  if (!store) {
    store = {
      snapshot: EMPTY_SNAPSHOT,
      listeners: new Set(),
      pendingMessages: null,
      publishGeneration: 0,
      scheduled: false,
    };
    stores.set(conversationKey, store);
  }
  return store;
}

function notify(store: LiveTurnTailStore): void {
  for (const listener of store.listeners) listener();
}

function schedulePublish(conversationKey: string, store: LiveTurnTailStore): void {
  if (store.scheduled) return;
  store.scheduled = true;
  const generation = store.publishGeneration;
  const flush = () => {
    if (store.publishGeneration !== generation || !store.scheduled) return;
    store.scheduled = false;
    const messages = store.pendingMessages;
    store.pendingMessages = null;
    if (!messages) return;
    store.snapshot = { messages };
    notify(store);
    if (store.listeners.size === 0 && messages.length === 0) stores.delete(conversationKey);
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush);
  else queueMicrotask(flush);
}

export function publishLiveTurnTail(conversationKey: string | null, messages: readonly ChatMessage[]): void {
  if (!conversationKey) return;
  const store = storeFor(conversationKey);
  store.pendingMessages = [...messages];
  schedulePublish(conversationKey, store);
}

export function clearLiveTurnTail(conversationKey: string | null): void {
  if (!conversationKey) return;
  const store = stores.get(conversationKey);
  if (!store) return;
  store.publishGeneration += 1;
  store.pendingMessages = null;
  store.scheduled = false;
  store.snapshot = EMPTY_SNAPSHOT;
  notify(store);
  if (store.listeners.size === 0) stores.delete(conversationKey);
}

/** Move a live draft tail onto its canonical conversation during identity adoption. */
export function moveLiveTurnTail(fromKey: string | null, toKey: string | null): void {
  if (!fromKey || !toKey || fromKey === toKey) return;
  const source = stores.get(fromKey);
  if (!source) return;
  const messages = source.pendingMessages ?? source.snapshot.messages;
  source.publishGeneration += 1;
  source.pendingMessages = null;
  source.scheduled = false;
  source.snapshot = EMPTY_SNAPSHOT;
  notify(source);
  if (source.listeners.size === 0) stores.delete(fromKey);
  if (!messages.length) return;
  const target = storeFor(toKey);
  target.publishGeneration += 1;
  target.pendingMessages = null;
  target.scheduled = false;
  target.snapshot = { messages: [...messages] };
  notify(target);
}

export function subscribeLiveTurnTail(conversationKey: string | null, listener: () => void): () => void {
  if (!conversationKey) return () => {};
  const store = storeFor(conversationKey);
  store.listeners.add(listener);
  return () => {
    store.listeners.delete(listener);
    if (store.listeners.size === 0 && store.snapshot.messages.length === 0) stores.delete(conversationKey);
  };
}

export function liveTurnTailSnapshot(conversationKey: string | null): LiveTurnTailSnapshot {
  if (!conversationKey) return EMPTY_SNAPSHOT;
  return stores.get(conversationKey)?.snapshot ?? EMPTY_SNAPSHOT;
}
