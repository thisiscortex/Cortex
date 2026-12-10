import type { LocalConciergeEvent } from './types';

const MAX_WAITERS_PER_CAMPAIGN = 32;
const MAX_WAIT_MS = 25_000;
const REGISTRY_KEY = '__cortexLocalConciergeEventWaiters';

interface Waiter {
  afterSequence: number;
  resolve: (changed: boolean) => void;
  timer: ReturnType<typeof setTimeout>;
}

function registry(): Map<string, Set<Waiter>> {
  const root = globalThis as typeof globalThis & {
    [REGISTRY_KEY]?: Map<string, Set<Waiter>>;
  };
  root[REGISTRY_KEY] ||= new Map<string, Set<Waiter>>();
  return root[REGISTRY_KEY]!;
}

function identifier(value: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)) {
    throw Object.assign(new Error('The campaign event target is invalid.'), {
      code: 'local_concierge_event_invalid',
    });
  }
  return value;
}

/** Publish only after the event is durable. Payload is deliberately omitted. */
export function publishLocalConciergeEvent(event: Pick<LocalConciergeEvent, 'campaignId' | 'sequence'>): void {
  const campaignId = identifier(event.campaignId);
  const waiters = registry().get(campaignId);
  if (!waiters) return;
  for (const waiter of [...waiters]) {
    if (event.sequence <= waiter.afterSequence) continue;
    clearTimeout(waiter.timer);
    waiters.delete(waiter);
    waiter.resolve(true);
  }
  if (!waiters.size) registry().delete(campaignId);
}

/**
 * Bounded in-memory wakeup used with persisted event replay. Losing this map
 * on a process restart is safe: callers simply read the JSONL log again.
 */
export function waitForLocalConciergeEvent(input: {
  campaignId: string;
  afterSequence: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<boolean> {
  const campaignId = identifier(input.campaignId);
  if (!Number.isSafeInteger(input.afterSequence) || input.afterSequence < 0) {
    return Promise.reject(Object.assign(new Error('The campaign event cursor is invalid.'), {
      code: 'local_concierge_event_invalid',
    }));
  }
  const timeoutMs = Math.min(MAX_WAIT_MS, Math.max(100, input.timeoutMs ?? 10_000));
  const waiters = registry().get(campaignId) || new Set<Waiter>();
  if (waiters.size >= MAX_WAITERS_PER_CAMPAIGN) {
    return Promise.reject(Object.assign(new Error('Too many campaign event waits are active.'), {
      code: 'local_concierge_wait_busy',
    }));
  }
  registry().set(campaignId, waiters);
  return new Promise<boolean>((resolve, reject) => {
    let settled = false;
    const finish = (changed: boolean, error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(waiter.timer);
      input.signal?.removeEventListener('abort', onAbort);
      waiters.delete(waiter);
      if (!waiters.size) registry().delete(campaignId);
      if (error) reject(error);
      else resolve(changed);
    };
    const onAbort = () => finish(false, Object.assign(new Error('The campaign event wait was aborted.'), {
      code: 'local_concierge_wait_aborted',
    }));
    const waiter: Waiter = {
      afterSequence: input.afterSequence,
      resolve: (changed) => finish(changed),
      timer: setTimeout(() => finish(false), timeoutMs),
    };
    waiters.add(waiter);
    if (input.signal?.aborted) onAbort();
    else input.signal?.addEventListener('abort', onAbort, { once: true });
  });
}
