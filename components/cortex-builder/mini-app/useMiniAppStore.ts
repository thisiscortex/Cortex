'use client';

// The selected mini app's Cortex App Store state: its last release, the saved
// Store preflight of that release and the submission under review.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { MiniAppStoreState } from '@/lib/builder/miniapps/store/submission';

const URL_BASE = '/api/builder/miniapps/store';
const HEADERS = { 'x-cortex-builder-ui': '1', 'Content-Type': 'application/json' };

export interface StoreListingInput {
  tagline: string;
  shortDescription: string;
  description: string;
  category: string;
  free: boolean;
  priceUsd: string | null;
  contactEmail: string;
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: HEADERS, cache: 'no-store' });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
  return body as T;
}

export function useMiniAppStore(sourceKey: string, releaseTag: string | null) {
  const [state, setState] = useState<MiniAppStoreState | null>(null);
  const [busy, setBusy] = useState<'preflight' | 'submit' | 'status' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(sourceKey);
  keyRef.current = sourceKey;

  const load = useCallback(async (force = false) => {
    const key = keyRef.current;
    const next = await call<MiniAppStoreState>(`${URL_BASE}?key=${encodeURIComponent(key)}${force ? '&refresh=1' : ''}`);
    if (keyRef.current === key) setState(next);
  }, []);

  useEffect(() => { setState(null); setError(null); }, [sourceKey]);
  // Reloaded when a release finishes: the saved preflight then describes an older one.
  useEffect(() => {
    load().catch((cause: Error) => setError(cause.message));
  }, [sourceKey, releaseTag, load]);

  const act = useCallback(async (kind: 'preflight' | 'submit' | 'status', run: () => Promise<unknown>) => {
    setBusy(kind);
    setError(null);
    try {
      await run();
      await load(kind === 'status');
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      setBusy(null);
    }
  }, [load]);

  const post = (body: Record<string, unknown>) => call(URL_BASE, { method: 'POST', body: JSON.stringify({ key: keyRef.current, ...body }) });

  return {
    state, busy, error,
    preflight: () => act('preflight', () => post({ action: 'preflight' })),
    submit: (listing: StoreListingInput) => act('submit', () => post({ action: 'submit', listing })),
    checkStatus: () => act('status', async () => {}),
  };
}
