import { randomUUID } from 'crypto';
import { HostCallError, type HostHandlers } from './capabilities';

export interface TurnCompletedEvent {
  id: string;
  type: 'turn.completed';
  occurredAt: string;
  cwd: string;
}

export type AppHostEvent = TurnCompletedEvent;

interface EventQueue {
  events: AppHostEvent[];
  evictedThrough: string | null;
  consumed: Set<string>;
  waiters: Set<() => void>;
}

const MAX_EVENTS = 128;
const MAX_LONG_POLL_MS = 25_000;
const queues = new Map<string, EventQueue>();

function queueFor(appId: string): EventQueue {
  let queue = queues.get(appId);
  if (!queue) {
    queue = { events: [], evictedThrough: null, consumed: new Set(), waiters: new Set() };
    queues.set(appId, queue);
  }
  return queue;
}

/** Queue one privacy-minimal event for one subscribed app. */
export function enqueueTurnCompleted(appId: string, cwd: string): AppHostEvent {
  const queue = queueFor(appId);
  const existing = queue.events.find((event) => !queue.consumed.has(event.id) && event.type === 'turn.completed' && event.cwd === cwd);
  if (existing) return existing;

  const event: AppHostEvent = {
    id: randomUUID(),
    type: 'turn.completed',
    occurredAt: new Date().toISOString(),
    cwd,
  };
  queue.events.push(event);
  while (queue.events.length > MAX_EVENTS) {
    const evicted = queue.events.shift()!;
    queue.evictedThrough = evicted.id;
    queue.consumed.delete(evicted.id);
  }
  for (const wake of queue.waiters) wake();
  queue.waiters.clear();
  return event;
}

function readAfter(queue: EventQueue, after: string | null): { events: AppHostEvent[]; cursor: string | null; reset: boolean } {
  if (!after) {
    return {
      events: [...queue.events],
      cursor: queue.events.at(-1)?.id ?? null,
      reset: false,
    };
  }
  const index = queue.events.findIndex((event) => event.id === after);
  if (index >= 0) {
    for (const event of queue.events.slice(0, index + 1)) queue.consumed.add(event.id);
    const events = queue.events.slice(index + 1);
    return { events, cursor: events.at(-1)?.id ?? after, reset: false };
  }
  if (queue.evictedThrough || queue.events.length > 0) {
    return {
      events: [...queue.events],
      cursor: queue.events.at(-1)?.id ?? null,
      reset: true,
    };
  }
  return { events: [], cursor: after, reset: false };
}

export async function nextAppEvents(
  appId: string,
  options: { after?: string; timeoutMs?: number },
): Promise<{ events: AppHostEvent[]; cursor: string | null; reset: boolean }> {
  const after = options.after ?? null;
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? MAX_LONG_POLL_MS, 0), MAX_LONG_POLL_MS);
  const queue = queueFor(appId);
  const immediate = readAfter(queue, after);
  if (immediate.events.length > 0 || immediate.reset || timeoutMs === 0) return immediate;

  await new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout>;
    const wake = (): void => {
      clearTimeout(timer);
      queue.waiters.delete(wake);
      resolve();
    };
    queue.waiters.add(wake);
    timer = setTimeout(wake, timeoutMs);
  });
  return readAfter(queue, after);
}

export function appEventHandlers(): HostHandlers {
  return {
    'events.next': async (params, context) => {
      const after = params.after;
      const timeoutMs = params.timeoutMs;
      if (after !== undefined && typeof after !== 'string') {
        throw new HostCallError('The event cursor must be a string.', 'invalid_params', 400);
      }
      if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || Number(timeoutMs) < 0)) {
        throw new HostCallError('timeoutMs must be a non-negative integer.', 'invalid_params', 400);
      }
      return nextAppEvents(context.appId, {
        after: after as string | undefined,
        timeoutMs: timeoutMs as number | undefined,
      });
    },
  };
}

export function clearAppEventQueue(appId: string): void {
  const queue = queues.get(appId);
  if (queue) {
    for (const wake of queue.waiters) wake();
  }
  queues.delete(appId);
}
