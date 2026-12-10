import { useEffect, useState } from 'react';

/** One latch per navigation: previews do not release optional work; later live
 * revalidation must not keep toggling metadata subscriptions on/off. */
export function useSessionAuxiliaryReady(key: string | null, canonicalReady: boolean): boolean {
  const [readyKey, setReadyKey] = useState<string | null>(null);
  useEffect(() => {
    if (!key || !canonicalReady || readyKey === key) return;
    let cancelled = false;
    let idle: number | undefined;
    let fallback: number | undefined;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const release = () => { if (!cancelled) setReadyKey(key); };
        if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(release, { timeout: 750 });
        else fallback = window.setTimeout(release, 100);
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      if (idle !== undefined) window.cancelIdleCallback(idle);
      if (fallback !== undefined) window.clearTimeout(fallback);
    };
  }, [key, canonicalReady, readyKey]);
  return key !== null && key === readyKey;
}
