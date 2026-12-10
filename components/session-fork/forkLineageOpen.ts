'use client';

import type { EngineKind } from '@/lib/engines/types';
import type { ForkLineageUi } from '../session-workspace/types';
import { restoreForkTargetLineage } from './targetLinks';

const MAX_CACHED_LINEAGES = 32;
// Once the transcript is ready, a slow archive must not hold it back for long; a
// lineage that arrives later is still prepended.
const GATE_TIMEOUT_MS = 3000;

// The inherited prefix is immutable, so a reopen needs no archive read. Bodies
// stay in renderer memory only, and Chat Lock clears them.
const cache = new Map<string, ForkLineageUi>();

function cacheKey(provider: EngineKind, sessionId: string): string {
  return `${provider}\0${sessionId}`;
}

export function peekForkLineage(provider: EngineKind, sessionId: string): ForkLineageUi | undefined {
  const key = cacheKey(provider, sessionId);
  const lineage = cache.get(key);
  if (!lineage) return undefined;
  cache.delete(key);
  cache.set(key, lineage);
  return lineage;
}

function rememberForkLineage(provider: EngineKind, sessionId: string, lineage: ForkLineageUi): void {
  const key = cacheKey(provider, sessionId);
  cache.delete(key);
  cache.set(key, lineage);
  while (cache.size > MAX_CACHED_LINEAGES) cache.delete(cache.keys().next().value as string);
}

export function clearForkLineageCache(): void {
  cache.clear();
}

/** A cached prefix is shown at once; this drops it if the host no longer has that
 * fork (deleted, or its parent locked from another window). Only a definite
 * answer counts: an unreachable host keeps what is on screen. */
async function cachedLineageStillValid(
  provider: EngineKind,
  sessionId: string,
  lineage: ForkLineageUi,
  fetcher: typeof fetch,
): Promise<boolean> {
  try {
    const response = await fetcher(`/api/session-forks/${encodeURIComponent(lineage.forkId)}`, { cache: 'no-store' });
    if (response.status >= 500) return true;
    const status = await response.json().catch(() => null);
    return response.ok && status?.state === 'adopted'
      && status?.target?.provider === provider && status?.target?.sessionId === sessionId;
  } catch {
    return true;
  }
}

/**
 * Runs beside the transcript request when a session opens. `onLineage` gets the
 * lineage to show, or null when the session has none. `onGateRelease` fires once
 * when the view may show messages. Nothing fires after `signal` aborts. Call the
 * returned function when the transcript request settles: the wait limit counts
 * from there, so a slow server cannot expire it before there is anything to show.
 */
export function loadForkLineageForOpen(input: {
  readonly provider: EngineKind;
  readonly sessionId: string;
  readonly cached: ForkLineageUi | undefined;
  readonly signal: AbortSignal;
  readonly onLineage: (lineage: ForkLineageUi | null) => void;
  readonly onGateRelease: () => void;
  readonly fetcher?: typeof fetch;
  readonly timeoutMs?: number;
}): () => void {
  const { provider, sessionId, cached, signal } = input;
  const fetcher = input.fetcher || fetch;
  let released = false;
  const release = () => {
    if (released || signal.aborted) return;
    released = true;
    if (timer) clearTimeout(timer);
    input.onGateRelease();
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const startGateTimeout = () => {
    if (timer || released || signal.aborted) return;
    timer = setTimeout(release, input.timeoutMs ?? GATE_TIMEOUT_MS);
  };
  signal.addEventListener('abort', () => { if (timer) clearTimeout(timer); }, { once: true });
  if (cached) {
    release();
    void cachedLineageStillValid(provider, sessionId, cached, fetcher).then((valid) => {
      if (valid) return;
      cache.delete(cacheKey(provider, sessionId));
      if (!signal.aborted) input.onLineage(null);
    });
    return startGateTimeout;
  }
  void restoreForkTargetLineage({ provider, sessionId, fetcher }).then((lineage) => {
    if (lineage) rememberForkLineage(provider, sessionId, lineage);
    if (signal.aborted) return;
    if (lineage) input.onLineage(lineage);
    release();
  });
  return startGateTimeout;
}
