'use client';

import { useCallback, useEffect, useState } from 'react';
import type { EngineKind } from '@/lib/engines/types';

export interface PendingMergeView {
  readonly mergeId: string;
  readonly forkId: string;
  readonly child: { readonly provider: EngineKind; readonly slug: string; readonly sessionId: string };
  readonly turnCount: number;
  readonly messages: readonly { readonly role: 'user' | 'assistant'; readonly text: string }[];
  readonly createdAt: string;
}

export interface MergeHistoryView {
  readonly mergeId: string;
  readonly child: PendingMergeView['child'];
  readonly messages: PendingMergeView['messages'];
  readonly createdAt: string;
}

/** Child→parent merges for the open session (pending and already joined); refetched whenever a turn settles. */
export function usePendingMerge(provider: EngineKind | null, sessionId: string | null, responding: boolean) {
  const [merges, setMerges] = useState<readonly PendingMergeView[]>([]);
  const [history, setHistory] = useState<readonly MergeHistoryView[]>([]);

  const refresh = useCallback(async () => {
    if (!provider || !sessionId) {
      setMerges([]);
      setHistory([]);
      return;
    }
    try {
      const response = await fetch(`/api/session-merges?provider=${encodeURIComponent(provider)}&sessionId=${encodeURIComponent(sessionId)}`, { cache: 'no-store' });
      const body = await response.json().catch(() => null);
      setMerges(response.ok && Array.isArray(body?.merges) ? body.merges : []);
      setHistory(response.ok && Array.isArray(body?.history) ? body.history : []);
    } catch {
      setMerges([]);
      setHistory([]);
    }
  }, [provider, sessionId]);

  useEffect(() => {
    if (responding) return;
    void refresh();
  }, [refresh, responding]);

  const discard = useCallback(async (forkId: string) => {
    if (!provider || !sessionId) return;
    setMerges((current) => current.filter((merge) => merge.forkId !== forkId));
    await fetch(`/api/session-merges?provider=${encodeURIComponent(provider)}&sessionId=${encodeURIComponent(sessionId)}&forkId=${encodeURIComponent(forkId)}`, { method: 'DELETE' }).catch(() => undefined);
    void refresh();
  }, [provider, refresh, sessionId]);

  return { merges, history, discard };
}
