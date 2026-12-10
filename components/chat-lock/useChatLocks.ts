'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatLockStatus } from './types';

export function useChatLocks(enabled = true) {
  const [locks, setLocks] = useState<ChatLockStatus[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const refreshQueuedRef = useRef(false);
  const load = useCallback(async () => {
    const api = window.claudeSessions?.chatLock;
    if (!enabled || !api) { setLocks([]); setLoading(false); return; }
    try { setLocks(await api.status()); setError(null); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Chat lock is unavailable.'); }
    finally { setLoading(false); }
  }, [enabled]);
  const refresh = useCallback(() => {
    if (inFlightRef.current) {
      refreshQueuedRef.current = true;
      return inFlightRef.current;
    }
    const pending = (async () => {
      do {
        refreshQueuedRef.current = false;
        await load();
      } while (refreshQueuedRef.current);
    })();
    inFlightRef.current = pending;
    void pending.finally(() => {
      if (inFlightRef.current === pending) inFlightRef.current = null;
    });
    return pending;
  }, [load]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => window.claudeSessions?.chatLock?.onChanged(() => void refresh()), [refresh]);
  return { locks, loading, error, refresh };
}
