'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { BrainHistoryEvent } from '@/lib/perspectives/history';
import type { PerspectiveTarget } from './usePerspectiveState';

export function useBrainHistory(target: PerspectiveTarget | null, after: number) {
  const url = target && (target.provider === 'claude' || target.provider === 'codex')
    ? `/api/session/${encodeURIComponent(target.slug)}/${encodeURIComponent(target.sessionId)}/perspective?provider=${target.provider}` : null;
  const scope = `${url}|${after}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const [result, setResult] = useState<{ scope: string; events: BrainHistoryEvent[]; error: string | null }>({ scope: '', events: [], error: null });
  const refreshRef = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let running = false;
    let latest = after;
    const cache = new Map<string, BrainHistoryEvent>();
    const refresh = async () => {
      if (running) return;
      running = true;
      try {
        let cursor: string | null = null;
        do {
          const query = new URLSearchParams({ historyLimit: '100' });
          if (latest > 0) query.set('historyAfter', String(latest));
          if (cursor) query.set('historyCursor', cursor);
          const response = await fetch(`${url}&${query}`, { cache: 'no-store', signal: controller.signal });
          const body = await response.json();
          if (!response.ok) throw new Error(body.error || 'Could not load Brain history.');
          if (controller.signal.aborted || scopeRef.current !== scope) return;
          for (const event of body.history?.events || []) cache.set(event.eventId, event);
          cursor = body.history?.nextCursor || null;
          setResult({ scope, events: [...cache.values()].sort((a, b) => a.sequence - b.sequence), error: null });
        } while (cursor && !controller.signal.aborted);
        latest = [...cache.values()].reduce((max, event) => Math.max(max, event.selectedAt ?? after), after);
      } catch (cause) {
        if (!controller.signal.aborted && scopeRef.current === scope) setResult(previous => ({ scope, events: previous.scope === scope ? previous.events : [], error: cause instanceof Error ? cause.message : 'Could not load Brain history.' }));
      } finally { running = false; }
    };
    refreshRef.current = refresh;
    void refresh();
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void refresh(); }, 3000);
    return () => { controller.abort(); clearInterval(timer); refreshRef.current = null; };
  }, [url, after, scope]);
  const refresh = useCallback(async () => { await refreshRef.current?.(); }, []);
  return { events: result.scope === scope ? result.events : [], error: result.scope === scope ? result.error : null, refresh };
}
