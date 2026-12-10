import { DELEGATION_LIMITS } from './limits';

/**
 * Bounds how many delegated provider processes run at once.
 *
 * There is one first-come-first-served pool per delegation level, not one for
 * the whole host. A level-1 task holds its slot while it waits for the level-2
 * tasks it started. With a shared pool, three level-1 tasks could occupy every
 * slot while waiting on level-2 tasks that can never start (deadlock). A level-2
 * task never waits on another slot, so separate pools cannot form a cycle.
 */
interface Waiter {
  grant: (release: () => void) => void;
  fail: (error: Error) => void;
  signal: AbortSignal;
  onAbort: () => void;
}
interface Pool { active: number; waiters: Waiter[] }

declare global {
  // eslint-disable-next-line no-var
  var __cortexDelegationSlotPools: Map<number, Pool> | undefined;
  // eslint-disable-next-line no-var
  var __cortexDelegationSlotLimit: number | undefined;
}
const pools = globalThis.__cortexDelegationSlotPools ??= new Map<number, Pool>();

const limit = () => globalThis.__cortexDelegationSlotLimit ?? DELEGATION_LIMITS.maxConcurrentPerLevel;
const pool = (level: number): Pool => {
  let existing = pools.get(level);
  if (!existing) { existing = { active: 0, waiters: [] }; pools.set(level, existing); }
  return existing;
};

export class SlotAbortedError extends Error {
  constructor() { super('Delegation slot wait was aborted.'); this.name = 'SlotAbortedError'; }
}

function pump(level: number): void {
  const current = pool(level);
  while (current.active < limit() && current.waiters.length) {
    const waiter = current.waiters.shift()!;
    waiter.signal.removeEventListener('abort', waiter.onAbort);
    current.active += 1;
    let released = false;
    waiter.grant(() => {
      if (released) return;
      released = true; current.active -= 1; pump(level);
    });
  }
}

/** Resolves with a release function once a slot on `level` is free; rejects if `signal` aborts first. */
export function acquireDelegationSlot(level: number, signal: AbortSignal): Promise<() => void> {
  if (signal.aborted) return Promise.reject(new SlotAbortedError());
  return new Promise((resolve, reject) => {
    const waiter: Waiter = {
      grant: resolve,
      fail: reject,
      signal,
      onAbort: () => {
        const current = pool(level);
        const index = current.waiters.indexOf(waiter);
        if (index >= 0) current.waiters.splice(index, 1);
        reject(new SlotAbortedError());
      },
    };
    signal.addEventListener('abort', waiter.onAbort, { once: true });
    pool(level).waiters.push(waiter);
    pump(level);
  });
}

export function delegationSlotStats(level: number): { active: number; waiting: number; limit: number } {
  const current = pool(level);
  return { active: current.active, waiting: current.waiters.length, limit: limit() };
}

export function __setDelegationSlotLimitForTest(value: number | undefined): void {
  globalThis.__cortexDelegationSlotLimit = value;
}
export function __resetDelegationSlotsForTest(): void {
  for (const current of pools.values()) {
    for (const waiter of current.waiters) { waiter.signal.removeEventListener('abort', waiter.onAbort); waiter.fail(new SlotAbortedError()); }
    current.waiters.length = 0; current.active = 0;
  }
  pools.clear();
  globalThis.__cortexDelegationSlotLimit = undefined;
}
