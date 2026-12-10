'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { UsageSummaryResponse } from '@/lib/usage/types';
import type { UsageQuotaProvider, UsageQuotaResponse } from '@/lib/usage/quota';
import { earliestFutureResetMs, QUOTA_RESET_GRACE_MS } from '@/lib/usage/quota-cache';
import { quotaResetTimes } from '@/lib/usage/quota-windows';

const QUOTA_PROVIDERS: UsageQuotaProvider[] = ['codex', 'claude', 'antigravity'];

export function useUsageData(open: boolean, range: { from: string; to: string }, groupBy: string) {
  const [summary, setSummary] = useState<UsageSummaryResponse | null>(null);
  const [quota, setQuota] = useState<UsageQuotaResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const summaryRequest = useRef<AbortController | null>(null);
  const quotaRequests = useRef(new Map<UsageQuotaProvider, AbortController>());

  const loadSummary = useCallback(async (refresh = false) => {
    if (!open) return;
    summaryRequest.current?.abort();
    const controller = new AbortController();
    summaryRequest.current = controller;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ from: range.from, to: range.to, groupBy });
    if (refresh) params.set('refresh', '1');
    try {
      const response = await fetch(`/api/usage/summary?${params}`, { signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load usage');
      if (!controller.signal.aborted) setSummary(data);
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(error instanceof Error ? error.message : 'Could not load usage');
        setSummary((current) => current ? { ...current, scanning: undefined } : current);
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [open, range.from, range.to, groupBy]);

  const loadQuota = useCallback((refresh = false) => {
    if (!open) return;
    for (const provider of QUOTA_PROVIDERS) {
      const previous = quotaRequests.current.get(provider);
      if (previous && !refresh) continue;
      previous?.abort();
      const controller = new AbortController();
      quotaRequests.current.set(provider, controller);
      const params = new URLSearchParams({ provider });
      if (refresh) params.set('refresh', '1');
      void fetch(`/api/usage/quota?${params}`, { signal: controller.signal })
        .then(async (response) => {
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || 'Could not load quota');
          if (!controller.signal.aborted) {
            setQuota((current) => ({ ...current, [provider]: data[provider] }));
          }
        })
        .catch((error) => {
          if (!controller.signal.aborted) setQuota((current) => {
            const previous = current?.[provider];
            const reason = error instanceof Error ? error.message : 'Could not load quota';
            return { ...current, [provider]: previous && !('unavailable' in previous)
              ? { ...previous, stale: true, reason }
              : { unavailable: true, reason } };
          });
        })
        .finally(() => {
          if (quotaRequests.current.get(provider) === controller) quotaRequests.current.delete(provider);
        });
    }
  }, [open]);

  useEffect(() => {
    if (open) void loadSummary();
    return () => summaryRequest.current?.abort();
  }, [open, loadSummary]);

  useEffect(() => {
    if (!open) return;
    // Never show the previous opening's limits as current: each provider shows a loading
    // state until its first reading of this opening arrives.
    setQuota(null);
    loadQuota();
    const timer = setInterval(() => loadQuota(), 30_000);
    const requests = quotaRequests.current;
    return () => {
      clearInterval(timer);
      for (const controller of requests.values()) controller.abort();
      requests.clear();
    };
  }, [open, loadQuota]);

  // Re-read right after the earliest window reset instead of waiting for the next poll.
  useEffect(() => {
    if (!open || !quota) return;
    const resets = QUOTA_PROVIDERS.flatMap((provider) => {
      const value = quota[provider];
      return value && !('unavailable' in value) ? quotaResetTimes(value) : [];
    });
    const reset = earliestFutureResetMs(resets);
    if (reset == null) return;
    const delay = Math.min(2 ** 31 - 1, reset - Date.now() + QUOTA_RESET_GRACE_MS + 500);
    const timer = setTimeout(() => loadQuota(), delay);
    return () => clearTimeout(timer);
  }, [open, quota, loadQuota]);

  useEffect(() => {
    if (!open || !summary?.scanning) return;
    const timer = setTimeout(() => void loadSummary(), summary.scanning.total ? 1000 : 250);
    return () => clearTimeout(timer);
  }, [open, summary, loadSummary]);

  const loadUsage = useCallback((refresh = false) => {
    void loadSummary(refresh);
    loadQuota(refresh);
  }, [loadSummary, loadQuota]);

  return { summary, quota, loading, error, setError, loadUsage };
}
