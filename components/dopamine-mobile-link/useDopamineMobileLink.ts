'use client';

import { useCallback, useEffect, useState } from 'react';

export interface LinkStatus {
  paired: boolean;
  accountLabel: string | null;
  pairedAt: string | null;
  webhookHost: string | null;
  lastTest: { at: string; ok: boolean; status: string } | null;
}

type Action = { action: 'pair'; payload: string } | { action: 'test' } | { action: 'unpair' };

const ENDPOINT = '/api/dopamine-mobile-link';

/** Feature-panel hook: owns every call to the Dopamine Mobile link route. */
export function useDopamineMobileLink(active: boolean) {
  const [status, setStatus] = useState<LinkStatus | null>(null);
  // True once the first status read finished (even if it failed), so the dialog does not start the
  // camera before it knows whether a phone is already paired.
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    fetch(ENDPOINT, { cache: 'no-store', signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: LinkStatus | null) => { if (body) setStatus(body); })
      .catch(() => undefined)
      .finally(() => { if (!controller.signal.aborted) setLoaded(true); });
    return () => controller.abort();
  }, [active]);

  const run = useCallback(async (body: Action, fallbackError: string): Promise<LinkStatus | null> => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => null) as (LinkStatus & { error?: string }) | null;
      if (!response.ok || !result) {
        setError(result?.error || fallbackError);
        return null;
      }
      setStatus(result);
      return result;
    } catch {
      setError(fallbackError);
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    status,
    loaded,
    busy,
    error,
    clearError: () => setError(null),
    pair: (payload: string, fallbackError: string) => run({ action: 'pair', payload }, fallbackError),
    sendTest: (fallbackError: string) => run({ action: 'test' }, fallbackError),
    unpair: (fallbackError: string) => run({ action: 'unpair' }, fallbackError),
  };
}
