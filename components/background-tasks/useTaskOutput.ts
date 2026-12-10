import { useEffect, useState } from 'react';
import type { BackgroundTaskOutput } from '@/lib/background-tasks/types';

const LIVE_POLL_MS = 2_000;
const MAX_CACHED = 64;

// A finished task's output never changes, so one read serves every later
// expand, and a hover prefetch makes the first expand instant too.
const cache = new Map<string, BackgroundTaskOutput>();
const inFlight = new Map<string, Promise<BackgroundTaskOutput | null>>();

function remember(url: string, output: BackgroundTaskOutput): void {
  cache.delete(url);
  cache.set(url, output);
  while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
}

/**
 * Shared, de-duplicated read; `null` when the output is gone. Only a finished
 * task's output is cached: a running tail is stale as soon as it is read.
 */
export function loadTaskOutput(url: string, finished: boolean): Promise<BackgroundTaskOutput | null> {
  const pending = inFlight.get(url);
  if (pending) return pending;
  const request = fetch(url, { cache: 'no-store' })
    .then(async (response) => {
      if (!response.ok) return null;
      const output = await response.json() as BackgroundTaskOutput;
      if (finished) remember(url, output);
      return output;
    })
    .catch(() => null)
    .finally(() => inFlight.delete(url));
  inFlight.set(url, request);
  return request;
}

/** Warm the cache for a finished task, e.g. on hover before it is opened. */
export function prefetchTaskOutput(url: string): void {
  if (!cache.has(url)) void loadTaskOutput(url, true);
}

export type TaskOutputState =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'ready'; output: BackgroundTaskOutput };

/**
 * A task's output tail while its row is open. A finished task reads once
 * (or not at all when cached); a running one re-reads after each answer.
 */
export function useTaskOutput(url: string | null, live: boolean): TaskOutputState {
  const [state, setState] = useState<TaskOutputState>(() => {
    const cached = url ? cache.get(url) : undefined;
    return cached ? { kind: 'ready', output: cached } : { kind: 'loading' };
  });

  useEffect(() => {
    if (!url) return;
    const cached = cache.get(url);
    if (cached) setState({ kind: 'ready', output: cached });
    if (cached && !live) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const output = await loadTaskOutput(url, !live);
      if (cancelled) return;
      if (output) setState({ kind: 'ready', output });
      else setState((current) => current.kind === 'ready' ? current : { kind: 'missing' });
      if (live) timer = setTimeout(read, LIVE_POLL_MS);
    };
    void read();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [url, live]);

  return state;
}
