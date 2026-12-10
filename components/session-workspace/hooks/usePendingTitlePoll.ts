'use client';

import { useEffect, useRef } from 'react';
import type { PendingSessionRow } from '../pendingSessionRows';

const POLL_INTERVAL_MS = 1_500;

/** A title job the server no longer holds; `title` is null when the session keeps its catalog title. */
export interface SettledSessionTitle {
  readonly draftKey: string;
  readonly title: string | null;
}

/**
 * Polls `/api/session/title-pending` for settled rows still waiting on a
 * generated title, and reports each session whose job finished (named,
 * failed, or expired) with the title it applied. Only identified rows are
 * polled: before the first turn ends, the stream itself says a title is coming.
 */
export function usePendingTitlePoll(
  rows: readonly PendingSessionRow[],
  onSettled: (settled: readonly SettledSessionTitle[]) => void,
): void {
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;
  const polled = rows.filter((row) => row.titlePending && row.settledAt !== null && row.sessionId !== null);
  // One stable key per polled set, so a rerender with the same rows keeps the timer.
  const pollKey = polled.length
    ? JSON.stringify(polled.map((row) => [row.provider, row.sessionId!, row.draftKey]).sort())
    : '';

  useEffect(() => {
    if (!pollKey) return undefined;
    const targets = (JSON.parse(pollKey) as [string, string, string][])
      .map(([provider, sessionId, draftKey]) => ({ provider, sessionId, draftKey }));
    let cancelled = false;
    let timer: number | null = null;
    const controller = new AbortController();

    const poll = async () => {
      const byProvider = new Map<string, typeof targets>();
      for (const target of targets) byProvider.set(target.provider, [...(byProvider.get(target.provider) ?? []), target]);
      const settled: SettledSessionTitle[] = [];
      for (const [provider, group] of byProvider) {
        const query = new URLSearchParams({ provider });
        for (const target of group) query.append('id', target.sessionId);
        try {
          const response = await fetch(`/api/session/title-pending?${query}`, { cache: 'no-store', signal: controller.signal });
          const body = await response.json().catch(() => null) as { pending?: unknown; titles?: unknown } | null;
          // An unreadable answer settles nothing; the row's TTL still bounds the skeleton.
          if (!response.ok || !Array.isArray(body?.pending)) continue;
          const stillPending = new Set(body.pending.filter((id): id is string => typeof id === 'string'));
          const titles = body.titles && typeof body.titles === 'object' ? body.titles as Record<string, unknown> : {};
          for (const target of group) {
            if (stillPending.has(target.sessionId)) continue;
            const title = titles[target.sessionId];
            settled.push({ draftKey: target.draftKey, title: typeof title === 'string' && title.trim() ? title : null });
          }
        } catch {
          if (controller.signal.aborted) return;
        }
      }
      if (cancelled) return;
      if (settled.length) onSettledRef.current(settled);
      timer = window.setTimeout(poll, POLL_INTERVAL_MS);
    };

    timer = window.setTimeout(poll, 0);
    return () => {
      cancelled = true;
      controller.abort();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [pollKey]);
}
