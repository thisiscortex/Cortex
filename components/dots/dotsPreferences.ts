'use client';

import { useCallback, useSyncExternalStore } from 'react';

/**
 * "Show GPT Dot in side chat" lives in this window's localStorage: it only
 * decides whether the launcher item is drawn. Replies still notify (that switch is
 * in Notifications), and a notification click still opens the panel.
 */

const STORAGE_KEY = 'cortex.dots.showBubble.v1';
const CHANGE_EVENT = 'cortex:dots-preferences';

function read(): boolean {
  try { return window.localStorage.getItem(STORAGE_KEY) !== 'false'; } catch { return true; }
}

function subscribe(callback: () => void): () => void {
  const onStorage = (event: StorageEvent) => { if (event.key === STORAGE_KEY) callback(); };
  window.addEventListener('storage', onStorage);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

export function useShowDotsBubble(): [boolean, (show: boolean) => void] {
  const show = useSyncExternalStore(subscribe, read, () => true);
  const setShow = useCallback((next: boolean) => {
    try { window.localStorage.setItem(STORAGE_KEY, next ? 'true' : 'false'); } catch { /* storage disabled */ }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);
  return [show, setShow];
}
