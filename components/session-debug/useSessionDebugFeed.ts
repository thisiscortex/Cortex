'use client';

import { useEffect, useState } from 'react';

export type DebugEntryKind = 'spawn' | 'stdin' | 'stdout' | 'stderr' | 'rpc-out' | 'rpc-in' | 'exit' | 'error';

export interface DebugEntryView { seq: number; at: number; kind: DebugEntryKind; text: string; truncated?: boolean; chars?: number }

export interface DebugTraceState {
  id: string;
  provider: string;
  sessionId?: string;
  startedAt: number;
  endedAt?: number;
  state: 'running' | 'completed' | 'failed';
  dropped: number;
  entries: DebugEntryView[];
  lastSeq: number;
}

const POLL_MS = 700;
const MAX_ENTRIES_HELD = 1200;

/** Polls the debug route while `active`, transferring each entry once via per-trace cursors. */
export function useSessionDebugFeed(active: boolean, sessionId: string | undefined) {
  const [traces, setTraces] = useState<DebugTraceState[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let held = new Map<string, DebugTraceState>();

    const tick = async () => {
      try {
        const cursors = [...held.values()].map((t) => `${t.id}:${t.lastSeq}`).join(',');
        const query = new URLSearchParams({ limit: '20' });
        if (sessionId) query.set('sessionId', sessionId);
        if (cursors) query.set('cursors', cursors);
        const res = await fetch(`/api/session-debug?${query}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`Debug feed failed (${res.status})`);
        const body = await res.json() as { traces: DebugTraceState[] };
        if (stopped) return;
        const next = new Map<string, DebugTraceState>();
        for (const incoming of body.traces) {
          const prior = held.get(incoming.id);
          const entries = prior ? [...prior.entries, ...incoming.entries] : incoming.entries;
          next.set(incoming.id, { ...incoming, entries: entries.slice(-MAX_ENTRIES_HELD) });
        }
        held = next;
        setTraces([...next.values()]);
        setError(null);
      } catch (e) {
        if (!stopped) setError(e instanceof Error ? e.message : 'Debug feed failed');
      } finally {
        if (!stopped) timer = setTimeout(() => { void tick(); }, POLL_MS);
      }
    };
    void tick();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [active, sessionId]);

  return { traces, error };
}
