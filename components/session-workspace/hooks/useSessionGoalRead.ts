import { useEffect, useRef } from 'react';
import apiClient from '@/lib/api-client';
import type { EngineKind } from '@/lib/engines/types';

/** Optional goal metadata follows canonical history, not the display preview. */
export function useSessionGoalRead(input: {
  enabled: boolean; key: string | null; sessionId: string | null; provider: EngineKind | null;
  onRead: (key: string, goal: unknown) => void;
}): void {
  const callback = useRef(input.onRead);
  callback.current = input.onRead;
  useEffect(() => {
    if (!input.enabled || !input.key) return;
    const key = input.key;
    if (!input.sessionId || !input.provider) { callback.current(key, null); return; }
    const controller = new AbortController();
    void apiClient.fetch(`/api/goal?sessionId=${encodeURIComponent(input.sessionId)}&provider=${input.provider}`, { signal: controller.signal })
      .then(response => response.json())
      .then(data => { if (!controller.signal.aborted) callback.current(key, data); })
      .catch(() => { if (!controller.signal.aborted) callback.current(key, null); });
    return () => controller.abort();
  }, [input.enabled, input.key, input.sessionId, input.provider]);
}
