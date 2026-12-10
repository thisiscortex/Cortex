'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { createQuotaPoller, EMPTY_QUOTA_SNAPSHOT } from '@/lib/usage/quota-poller';
import type { LiveQuotaProvider, LiveQuotaResponse } from '@/lib/usage/live-quota-types';

const resources = new Map<LiveQuotaProvider, ReturnType<typeof createQuotaPoller>>();
function getResource(provider: LiveQuotaProvider) {
  let resource = resources.get(provider);
  if (!resource) {
    resource = createQuotaPoller(async (signal) => {
      const response = await fetch(`/api/usage/quota/live?provider=${provider}`, { signal, cache: 'no-store' });
      if (!response.ok) throw new Error('Quota request failed');
      const data = await response.json() as LiveQuotaResponse;
      if (data.provider !== provider || !('quota' in data)) throw new Error('Invalid quota response');
      return data;
    });
    resources.set(provider, resource);
  }
  return resource;
}
const emptySnapshot = () => EMPTY_QUOTA_SNAPSHOT;
const noop = () => {};

export function useComposerQuota(provider: LiveQuotaProvider | null, host: RefObject<HTMLElement | null>, responding: boolean) {
  const [visible, setVisible] = useState(false);
  const resource = provider ? getResource(provider) : null;

  useEffect(() => {
    const element = host.current;
    if (!element || !provider) { setVisible(false); return; }
    let intersecting = typeof IntersectionObserver === 'undefined';
    const update = () => setVisible(intersecting && document.visibilityState === 'visible' && navigator.onLine);
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
      intersecting = entry.isIntersecting;
      update();
    });
    observer?.observe(element);
    document.addEventListener('visibilitychange', update);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    update();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, [provider, host]);

  const subscribe = useCallback((listener: () => void) => visible && resource ? resource.subscribe(listener) : noop, [visible, resource]);
  const snapshot = useSyncExternalStore(subscribe, resource?.getSnapshot ?? emptySnapshot, emptySnapshot);
  const previousTurn = useRef({ provider, responding });
  useEffect(() => {
    const previous = previousTurn.current;
    previousTurn.current = { provider, responding };
    if (previous.provider === provider && previous.responding && !responding) resource?.refresh();
  }, [provider, responding, resource]);

  return { ...snapshot, visible, refresh: resource?.refresh ?? noop };
}
