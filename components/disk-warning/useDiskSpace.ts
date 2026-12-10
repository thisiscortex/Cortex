'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { diskStore, type DiskState } from './disk-store';

const SERVER: DiskState = { level: 'unknown', freeBytes: null, dismissedRank: null };
const noop = () => {};

/** Polls only while the composer host is on screen, the tab is visible and the machine is online. */
export function useDiskSpace(enabled: boolean, host: RefObject<HTMLElement | null>, responding: boolean) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const element = host.current;
    if (!element || !enabled) { setVisible(false); return; }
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
  }, [enabled, host]);

  const subscribe = useCallback((listener: () => void) => visible ? diskStore.subscribe(listener) : noop, [visible]);
  const state = useSyncExternalStore(subscribe, diskStore.getSnapshot, () => SERVER);

  const previous = useRef(responding);
  useEffect(() => {
    const was = previous.current;
    previous.current = responding;
    if (enabled && was && !responding) diskStore.refresh();
  }, [responding, enabled]);

  return state;
}
