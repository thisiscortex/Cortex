'use client';

// Shared state for the Builder-owned development app in a Builder session: the
// live progress (seeded by the Builder status poll, then polled here) and the
// user's start / reload / stop clicks. The composer's project bar
// (BuilderSessionBar) and the header status line (BuilderStatusBadge) are
// separate components, so they share one module-level store and one poller
// that runs only while something is subscribed.

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { BuilderDevelopRunProgress } from './types';

const ACTIVE_POLL_MS = 600;
const IDLE_POLL_MS = 1_500;
const ENDPOINT = '/api/builder/develop-run';
const UI_HEADERS = { 'x-cortex-builder-ui': '1' };

export type DevelopRunAction = 'start' | 'restart' | 'stop';

export function isDevelopRunActive(run: BuilderDevelopRunProgress | null): boolean {
  return run?.state === 'starting' || run?.state === 'stopping';
}

export interface DevelopRunController {
  run: BuilderDevelopRunProgress | null;
  /** The click still waiting for its response, if any. */
  pending: DevelopRunAction | null;
  /** A refusal from the server for the last click (the run's own errors live in `run`). */
  error: string | null;
  act: (action: DevelopRunAction) => Promise<void>;
}

interface Snapshot {
  run: BuilderDevelopRunProgress | null;
  pending: DevelopRunAction | null;
  error: string | null;
}

let snapshot: Snapshot = { run: null, pending: null, error: null };
const listeners = new Set<() => void>();
let poll: { timer: number; active: boolean; controller: AbortController } | null = null;

function update(next: Partial<Snapshot>): void {
  snapshot = { ...snapshot, ...next };
  listeners.forEach((listener) => listener());
  reschedule();
}

async function tick(signal: AbortSignal): Promise<void> {
  try {
    const res = await fetch(ENDPOINT, { cache: 'no-store', signal, headers: UI_HEADERS });
    if (!res.ok) return;
    const body = await res.json() as { progress?: BuilderDevelopRunProgress | null };
    if (!signal.aborted && body.progress) update({ run: body.progress });
  } catch {
    // Keep the last known progress; the status poll will catch up.
  }
}

/** Polls fast while a start/stop is in flight, slowly otherwise, and not at all with no subscriber. */
function reschedule(): void {
  const wanted = listeners.size > 0;
  const active = isDevelopRunActive(snapshot.run) || snapshot.pending !== null;
  if (poll && (!wanted || poll.active !== active)) {
    window.clearInterval(poll.timer);
    poll.controller.abort();
    poll = null;
  }
  if (!wanted || poll) return;
  const controller = new AbortController();
  poll = {
    controller,
    active,
    timer: window.setInterval(() => { void tick(controller.signal); }, active ? ACTIVE_POLL_MS : IDLE_POLL_MS),
  };
  void tick(controller.signal);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  reschedule();
  return () => {
    listeners.delete(listener);
    reschedule();
  };
}

const getSnapshot = () => snapshot;
const getServerSnapshot = (): Snapshot => ({ run: null, pending: null, error: null });

async function act(action: DevelopRunAction): Promise<void> {
  update({ pending: action, error: null });
  try {
    // Start and reload answer once the app is launching (after any stop and
    // install); the poll follows it to ready or error.
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      cache: 'no-store',
      headers: { ...UI_HEADERS, 'content-type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const body = await res.json().catch(() => ({})) as { progress?: BuilderDevelopRunProgress | null; error?: string };
    if (!res.ok) throw new Error(body.error || 'The development app did not respond');
    update({ pending: null, ...(body.progress ? { run: body.progress } : {}) });
  } catch (cause) {
    update({ pending: null, error: cause instanceof Error ? cause.message : 'The development app did not respond' });
  }
}

const subscribeNone = (): (() => void) => () => {};

/** `enabled: false` reads the store without subscribing, so a session with no
 *  development app starts no poller. */
export function useDevelopRun(seed: BuilderDevelopRunProgress | null | undefined, enabled = true): DevelopRunController {
  const state = useSyncExternalStore(enabled ? subscribe : subscribeNone, getSnapshot, getServerSnapshot);

  // The Builder status poll is slower; take its value only when it is newer.
  useEffect(() => {
    if (!seed) return;
    const current = snapshot.run;
    if (!current || seed.startedAt > current.startedAt || (seed.startedAt === current.startedAt && !isDevelopRunActive(current))) {
      update({ run: seed });
    }
  }, [seed]);

  const run = useCallback((action: DevelopRunAction) => act(action), []);
  return { run: state.run, pending: state.pending, error: state.error, act: run };
}
