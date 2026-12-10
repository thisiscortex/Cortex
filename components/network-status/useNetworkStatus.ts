'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

/** How long the "Back online" confirmation stays up after a reconnect. */
export const RESTORED_VISIBLE_MS = 4000;

function subscribe(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

const getSnapshot = () => navigator.onLine;
// The server render has no network signal; assume online so nothing flashes.
const getServerSnapshot = () => true;

/** The OS-level link state Chromium reports (false = no usable network interface). */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export type NetworkBannerPhase = 'hidden' | 'offline' | 'restored';

/**
 * Banner lifecycle: shown while offline (until dismissed for this outage),
 * then a short "Back online" confirmation only if the user saw it go offline.
 */
export function useNetworkBannerState(): { phase: NetworkBannerPhase; dismiss: () => void } {
  const online = useOnline();
  const [dismissed, setDismissed] = useState(false);
  const [restored, setRestored] = useState(false);
  const wasOffline = useRef(false);

  useEffect(() => {
    if (!online) {
      wasOffline.current = true;
      setDismissed(false);
      setRestored(false);
      return;
    }
    if (!wasOffline.current) return;
    wasOffline.current = false;
    setRestored(true);
    const timer = window.setTimeout(() => setRestored(false), RESTORED_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [online]);

  const phase: NetworkBannerPhase = !online
    ? (dismissed ? 'hidden' : 'offline')
    : (restored && !dismissed ? 'restored' : 'hidden');
  return { phase, dismiss: () => setDismissed(true) };
}
