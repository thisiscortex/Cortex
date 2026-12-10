'use client';

import { useEffect, useState } from 'react';
import type { EngineKind } from '@/lib/engines/types';
import { readNdjsonLines } from '@/components/useSessionStream';
import { createInitialSessionStreamState, type SessionStreamState } from '@/lib/session-stream-reducer';
import { applySecondaryTurnEvent } from './turn-state';

export interface LiveTurnTarget { provider: EngineKind; slug: string; sessionId: string; }
interface Snapshot { active: boolean; turnId?: string; partial?: boolean; newestSeq?: number; state?: string; }
export interface UseLiveTurnObserverResult {
  observing: boolean;
  state: SessionStreamState | null;
  replayGap: boolean;
  terminalEpoch: number;
}
function liveTurnUrl(target: LiveTurnTarget): string {
  return '/api/session/live-turn?' + new URLSearchParams(target as unknown as Record<string, string>);
}

/** One discovery timer, one reader, and one cursor per observed request. */
export function useLiveTurnObserver(target: LiveTurnTarget | null, paused = false): UseLiveTurnObserverResult {
  const [observing, setObserving] = useState(false);
  const [state, setState] = useState<SessionStreamState | null>(null);
  const [replayGap, setReplayGap] = useState(false);
  const [terminalEpoch, setTerminalEpoch] = useState(0);
  useEffect(() => {
    setState(null);
    setObserving(false);
    setReplayGap(false);
    if (!target || paused) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let currentTurn: string | null = null;
    let cursor: number | 'oldest' | 'latest' = 'oldest';
    let reconciled: string | null = null;
    let accumulated = createInitialSessionStreamState();
    const baseUrl = liveTurnUrl(target);
    const approvalUrl = '/api/session/' + encodeURIComponent(target.slug) + '/' + encodeURIComponent(target.sessionId);

    const discover = async () => {
      try {
        const response = await fetch(baseUrl, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Live state unavailable');
        const snapshot = await response.json() as Snapshot;
        if (controller.signal.aborted) return;
        if (!snapshot.turnId) { setObserving(false); return; }
        const terminalKey = snapshot.turnId + ':' + snapshot.newestSeq + ':' + snapshot.state;
        if (!snapshot.active && terminalKey === reconciled) return;
        if (snapshot.turnId !== currentTurn) {
          currentTurn = snapshot.turnId;
          cursor = 'oldest';
          accumulated = { ...createInitialSessionStreamState(), turnId: currentTurn };
          setState(accumulated);
          setReplayGap(snapshot.partial === true);
        }
        if (snapshot.partial) setReplayGap(true);
        setObserving(snapshot.active);
        const stream = await fetch(baseUrl + '&turnId=' + encodeURIComponent(currentTurn) + '&from=' + cursor, {
          cache: 'no-store', signal: controller.signal, headers: { Accept: 'application/x-ndjson' },
        });
        if (stream.status === 409) {
          const detail = await stream.json().catch(() => null);
          if (detail?.error === 'turn_changed') { currentTurn = null; return; }
          cursor = 'latest';
          setReplayGap(true);
          setTerminalEpoch(value => value + 1);
          return;
        }
        if (!stream.ok) throw new Error('Live stream unavailable');
        let finished = !snapshot.active;
        await readNdjsonLines(stream, raw => {
          if (controller.signal.aborted) return;
          const envelope = raw as unknown as { turnId?: string; seq?: number; event?: unknown };
          if (envelope.turnId && envelope.turnId !== currentTurn) return;
          if (typeof envelope.seq === 'number') {
            if (typeof cursor === 'number' && envelope.seq <= cursor) return;
            cursor = envelope.seq;
          }
          const event = (envelope.event ?? raw) as Parameters<typeof applySecondaryTurnEvent>[1];
          if (!event || typeof event !== 'object' || typeof event.type !== 'string') return;
          if (event.type === 'turn_finished') {
            finished = true;
            return;
          }
          accumulated = applySecondaryTurnEvent(accumulated, event, approvalUrl);
          setState(accumulated);
        });
        if (controller.signal.aborted) return;
        if (finished) {
          reconciled = terminalKey;
          setObserving(false);
          setTerminalEpoch(value => value + 1);
        }
        // Unexpected EOF is a reconnect, not completion: retain cursor/state.
      } catch {
        // Keep an observed owner busy during transport loss. Only a server
        // terminal/idle snapshot can prove completion; next discovery retries.
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(discover, 1000);
      }
    };
    void discover();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [target?.provider, target?.slug, target?.sessionId, paused]);
  return { observing, state, replayGap, terminalEpoch };
}
