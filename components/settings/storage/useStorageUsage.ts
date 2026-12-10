'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isStorageUsage, type StorageUsage } from '@/lib/storage/types';

export type StorageUsageState =
  | { status: 'loading'; usage?: undefined; refreshing: boolean }
  | { status: 'ready'; usage: StorageUsage; refreshing: boolean }
  | { status: 'error'; usage?: StorageUsage; refreshing: boolean };

/** Loads `/api/storage` on mount and on demand; a failed refresh keeps the last good numbers. */
export function useStorageUsage() {
  const [state, setState] = useState<StorageUsageState>({ status: 'loading', refreshing: true });
  const request = useRef(0);

  const load = useCallback(async (refresh: boolean) => {
    const id = ++request.current;
    setState((prev) => ({ ...prev, refreshing: true }));
    try {
      const response = await fetch(refresh ? '/api/storage?refresh=1' : '/api/storage', { cache: 'no-store' });
      const body: unknown = await response.json();
      if (id !== request.current) return;
      if (!response.ok || !isStorageUsage(body)) throw new Error('storage_unavailable');
      setState({ status: 'ready', usage: body, refreshing: false });
    } catch {
      if (id !== request.current) return;
      setState((prev) => ({ status: 'error', usage: prev.usage, refreshing: false }));
    }
  }, []);

  useEffect(() => {
    void load(false);
    return () => { request.current += 1; };
  }, [load]);

  const refresh = useCallback(() => load(true), [load]);
  return { state, refresh };
}
