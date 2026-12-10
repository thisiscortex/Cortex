'use client';

import { useEffect, useRef, useState } from 'react';
import type { GitReviewData } from './types';

const MAX_CACHE_ENTRIES = 80;
const reviewCache = new Map<string, GitReviewData>();
const pendingReads = new Map<string, Promise<GitReviewData>>();

function remember(key: string, value: GitReviewData) {
  reviewCache.delete(key);
  reviewCache.set(key, value);
  while (reviewCache.size > MAX_CACHE_ENTRIES) {
    const oldest = reviewCache.keys().next().value;
    if (typeof oldest !== 'string') break;
    reviewCache.delete(oldest);
  }
}

async function readReview(url: string): Promise<GitReviewData> {
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(body.error || 'Could not load changes');
  return body as GitReviewData;
}

export function clearLiveGitReviewCache(reviewUrl: string) {
  for (const key of reviewCache.keys()) {
    if (key.startsWith(`${reviewUrl}|live|`)) reviewCache.delete(key);
  }
}

export function useGitReviewData({
  reviewUrl,
  scope,
  baselineId,
  file,
  freshnessToken,
  enabled = true,
}: {
  reviewUrl: string;
  scope: 'git' | 'turn';
  baselineId?: string;
  file?: string;
  freshnessToken: string;
  enabled?: boolean;
}) {
  const immutable = scope === 'turn' && !!baselineId;
  const params = new URLSearchParams();
  if (baselineId) params.set('baselineId', baselineId);
  if (file) params.set('file', file);
  const requestUrl = params.size ? `${reviewUrl}${reviewUrl.includes('?') ? '&' : '?'}${params}` : reviewUrl;
  const cacheKey = `${reviewUrl}|${immutable ? `turn:${baselineId}` : `live:${freshnessToken}`}|${file || ''}`;
  const [data, setData] = useState<GitReviewData | null>(() => reviewCache.get(cacheKey) || null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSequence = useRef(0);

  useEffect(() => {
    if (!enabled) {
      requestSequence.current += 1;
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    const sequence = ++requestSequence.current;
    const cached = reviewCache.get(cacheKey);
    const cachedIsFinal = !!cached?.baselineFinalizedAt && cached.baselineLegacy !== true;
    setData(cached || null);
    setError(null);
    if (cached && immutable && cachedIsFinal) {
      setLoading(false);
      return;
    }

    setLoading(true);
    let pending = pendingReads.get(cacheKey);
    if (!pending) {
      pending = readReview(requestUrl);
      pendingReads.set(cacheKey, pending);
      pending.finally(() => {
        if (pendingReads.get(cacheKey) === pending) pendingReads.delete(cacheKey);
      }).catch(() => undefined);
    }
    pending
      .then((next) => {
        remember(cacheKey, next);
        if (requestSequence.current === sequence) setData(next);
      })
      .catch((value) => {
        if (value?.name === 'AbortError' || requestSequence.current !== sequence) return;
        setError(value?.message || 'Could not load changes');
      })
      .finally(() => {
        if (requestSequence.current === sequence) setLoading(false);
      });
  }, [cacheKey, enabled, immutable, requestUrl]);

  return { data, loading, error };
}
