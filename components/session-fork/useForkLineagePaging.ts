'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '@/lib/types';
import type { ForkLineageUi } from '../session-workspace/types';

const PAGE_SIZE = 100;

export function forkLineageEarlierCount(lineage: ForkLineageUi | undefined): number {
  return lineage?.earlierCursor ?? 0;
}

export async function readForkLineageTail(
  forkId: string,
  messageCount: number,
  fetcher: typeof fetch = fetch,
): Promise<{ readonly messages: readonly ChatMessage[]; readonly earlierCursor: number | null }> {
  const response = await fetcher(
    `/api/session-forks/${encodeURIComponent(forkId)}/history?direction=backward&cursor=${messageCount}&limit=${PAGE_SIZE}`,
    { cache: 'no-store' },
  );
  const body = await response.json().catch(() => null);
  const messages = body?.messages as ChatMessage[] | undefined;
  const start = body?.start;
  const nextCursor = body?.nextCursor;
  if (!response.ok || body?.forkId !== forkId || body?.direction !== 'backward'
    || body?.end !== messageCount || !Number.isSafeInteger(start) || start < 0 || start > messageCount
    || !Array.isArray(messages) || messages.length !== messageCount - start
    || nextCursor !== (start > 0 ? start : null)) {
    throw new Error(body?.error || 'Could not read inherited history.');
  }
  return { messages, earlierCursor: nextCursor };
}

export async function readEarlierForkLineagePage(
  lineage: ForkLineageUi,
  fetcher: typeof fetch = fetch,
): Promise<ForkLineageUi | null> {
  const pageEnd = lineage.earlierCursor ?? 0;
  if (pageEnd <= 0) return null;
  const response = await fetcher(
    `/api/session-forks/${encodeURIComponent(lineage.forkId)}/history?direction=backward&cursor=${pageEnd}&limit=${PAGE_SIZE}`,
    { cache: 'no-store' },
  );
  const body = await response.json().catch(() => null);
  const messages = body?.messages as ChatMessage[] | undefined;
  const pageStart = body?.start;
  const nextCursor = body?.nextCursor;
  if (!response.ok || body?.forkId !== lineage.forkId || body?.direction !== 'backward'
    || body?.end !== pageEnd || !Number.isSafeInteger(pageStart) || pageStart < 0 || pageStart >= pageEnd
    || !Array.isArray(messages) || messages.length !== pageEnd - pageStart
    || nextCursor !== (pageStart > 0 ? pageStart : null)) {
    throw new Error(body?.error || 'Could not read earlier inherited history.');
  }
  return {
    ...lineage,
    inheritedMessages: [...messages, ...lineage.inheritedMessages],
    earlierCursor: nextCursor,
  };
}

export function useForkLineagePaging(
  lineage: ForkLineageUi | undefined,
  fetcher: typeof fetch = fetch,
): {
  readonly earlierCount: number;
  readonly loading: boolean;
  readonly loadEarlier: () => Promise<ForkLineageUi | null>;
} {
  const lineageRef = useRef(lineage);
  lineageRef.current = lineage;
  const requestRef = useRef(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    requestRef.current += 1;
    setLoading(false);
  }, [lineage?.forkId]);

  const loadEarlier = useCallback(async () => {
    const current = lineageRef.current;
    if (!current || forkLineageEarlierCount(current) <= 0) return null;
    const request = ++requestRef.current;
    setLoading(true);
    try {
      const next = await readEarlierForkLineagePage(current, fetcher);
      const latest = lineageRef.current;
      if (requestRef.current !== request || !latest || latest.forkId !== current.forkId
        || latest.inheritedMessages.length !== current.inheritedMessages.length
        || latest.earlierCursor !== current.earlierCursor) return null;
      return next;
    } finally {
      if (requestRef.current === request) setLoading(false);
    }
  }, [fetcher]);

  return { earlierCount: forkLineageEarlierCount(lineage), loading, loadEarlier };
}
