'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import type { GitReviewData, TurnBaseline } from './types';
import { withGitReviewQuery } from './turnChanges';

type TurnChangesStatus = 'unavailable' | 'loading' | 'ready' | 'error';

interface TurnChangesSnapshot {
  authority: string | null;
  status: 'loading' | 'ready' | 'error';
  baselines: TurnBaseline[];
  refreshing: boolean;
}

export interface TurnChangesState {
  status: TurnChangesStatus;
  baselines: TurnBaseline[];
  refreshing: boolean;
  refresh: () => void;
  markUndone: (baselineId: string) => void;
}

async function readJson(response: Response): Promise<GitReviewData> {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || typeof body !== 'object' || body.error) {
    throw new Error('Could not read durable turn changes');
  }
  return body as GitReviewData;
}

export async function loadTurnChanges(
  reviewUrl: string,
  historySince?: number | null,
  signal?: AbortSignal,
): Promise<TurnBaseline[]> {
  const baselines: TurnBaseline[] = [];
  let offset = 0;
  while (true) {
    const history = await readJson(await apiClient.fetch(withGitReviewQuery(reviewUrl, {
      diff: '0',
      historyLimit: '100',
      historyOffset: String(offset),
      historyFiles: '1',
    }), { signal }));
    const page = history.turnBaselines || [];
    baselines.push(...page);
    const oldest = page.reduce<number | null>((selected, baseline) => {
      const parsed = Date.parse(baseline.createdAt);
      return Number.isFinite(parsed) && (selected === null || parsed < selected) ? parsed : selected;
    }, null);
    if (
      !history.turnBaselinesHasMore
      || page.length === 0
      || (historySince != null && oldest != null && oldest <= historySince)
    ) break;
    offset += page.length;
  }
  return baselines;
}

export function useTurnChanges({
  reviewUrl,
  authorityKey,
  reloadKey,
  historySince,
}: {
  reviewUrl: string | null;
  authorityKey: string;
  reloadKey: string | number;
  historySince?: number | null;
}): TurnChangesState {
  const requestSequence = useRef(0);
  const locallyUndone = useRef(new Set<string>());
  const [manualReload, setManualReload] = useState(0);
  const [snapshot, setSnapshot] = useState<TurnChangesSnapshot>({
    authority: null,
    status: 'loading',
    baselines: [],
    refreshing: false,
  });
  const authority = reviewUrl ? `${reviewUrl}\u0000${authorityKey}` : null;

  useEffect(() => {
    const sequence = ++requestSequence.current;
    if (!reviewUrl || !authority) return;
    const controller = new AbortController();
    setSnapshot((current) => current.authority === authority && current.status === 'ready'
      ? { ...current, refreshing: true }
      : { authority, status: 'loading', baselines: [], refreshing: false });
    void loadTurnChanges(reviewUrl, historySince, controller.signal)
      .then((baselines) => {
        if (requestSequence.current !== sequence) return;
        const resolved = baselines.map((baseline) => (
          locallyUndone.current.has(`${reviewUrl}\u0000${baseline.baselineId}`)
            ? { ...baseline, undoneAt: baseline.undoneAt || new Date().toISOString() }
            : baseline
        ));
        resolved.forEach((baseline) => {
          if (baseline.undoneAt) locallyUndone.current.delete(`${reviewUrl}\u0000${baseline.baselineId}`);
        });
        setSnapshot({ authority, status: 'ready', baselines: resolved, refreshing: false });
      })
      .catch((error) => {
        if (error?.name === 'AbortError' || requestSequence.current !== sequence) return;
        setSnapshot((current) => current.authority === authority && current.status === 'ready'
          ? { ...current, refreshing: false }
          : { authority, status: 'error', baselines: [], refreshing: false });
      });
    return () => controller.abort();
  }, [authority, historySince, manualReload, reloadKey, reviewUrl]);

  const refresh = useCallback(() => setManualReload((value) => value + 1), []);
  const markUndone = useCallback((baselineId: string) => {
    if (!reviewUrl) return;
    locallyUndone.current.add(`${reviewUrl}\u0000${baselineId}`);
    setSnapshot((current) => current.authority === authority
      ? {
        ...current,
        baselines: current.baselines.map((baseline) => baseline.baselineId === baselineId
          ? { ...baseline, undoneAt: baseline.undoneAt || new Date().toISOString() }
          : baseline),
      }
      : current);
  }, [authority, reviewUrl]);

  if (!reviewUrl || !authority) {
    return { status: 'unavailable', baselines: [], refreshing: false, refresh, markUndone };
  }
  if (snapshot.authority !== authority) {
    return { status: 'loading', baselines: [], refreshing: false, refresh, markUndone };
  }
  return {
    status: snapshot.status,
    baselines: snapshot.status === 'ready' ? snapshot.baselines : [],
    refreshing: snapshot.refreshing,
    refresh,
    markUndone,
  };
}
