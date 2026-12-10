'use client';

import { useCallback, useEffect, useState } from 'react';
import { builderApi } from '@/components/cortex-builder/builderApi';
import { BUILDER_PASS_CHANGED_EVENT, type BuilderPassStatus } from '@/components/cortex-builder/mini-app/useBuilderPass';
import { announcePassRemoved } from '@/components/appstore/passActivated';
import { hasActiveAppStoreSubscription } from '@/components/appstore/subscriptionUi';
import type { AppStoreSubscription } from '@/components/session-workspace/types';

export type LicenseKind = 'cortex' | 'builder';

export interface LicenseView {
  /** The service accepted the saved key. */
  active: boolean;
  hasKey: boolean;
  maskedKey: string | null;
  /** False when the service could not be reached, so `active` is unknown. */
  authoritative: boolean;
  error?: string;
}

type CortexLicense = AppStoreSubscription & { hasKey?: boolean; maskedKey?: string | null };

const UI_HEADERS = { 'Content-Type': 'application/json', 'x-cortex-builder-ui': '1' };

async function cortexRequest(init?: { body: Record<string, string> }, refresh = false): Promise<CortexLicense> {
  const url = `/api/appstore/subscription${init ? '' : `?scope=cortex${refresh ? '&refresh=1' : ''}`}`;
  const res = await fetch(url, {
    cache: 'no-store',
    ...(init ? { method: 'POST', headers: UI_HEADERS, body: JSON.stringify(init.body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'The license request failed.');
  return data as CortexLicense;
}

function fromCortex(status: CortexLicense): LicenseView {
  return {
    active: hasActiveAppStoreSubscription(status),
    hasKey: status.hasKey ?? false,
    maskedKey: status.maskedKey ?? null,
    authoritative: status.authoritative,
    ...(status.error ? { error: status.error } : {}),
  };
}

/** One pass license: its status here, and the three things a user can do to it. */
export function useLicenseState(kind: LicenseKind) {
  const [view, setView] = useState<LicenseView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setView(kind === 'cortex'
        ? fromCortex(await cortexRequest(undefined, true))
        : await builderApi<BuilderPassStatus>('pass?refresh=1'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [kind]);

  useEffect(() => {
    void load();
    const onChanged = () => void load();
    window.addEventListener(BUILDER_PASS_CHANGED_EVENT, onChanged);
    window.addEventListener('focus', onChanged);
    return () => {
      window.removeEventListener(BUILDER_PASS_CHANGED_EVENT, onChanged);
      window.removeEventListener('focus', onChanged);
    };
  }, [load]);

  const mutate = useCallback(async (run: () => Promise<LicenseView>, removed: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const next = await run();
      setView(next);
      // Every gate that holds a pass verdict (access gate, App Store, Builder bar) re-reads on this.
      window.dispatchEvent(new CustomEvent(BUILDER_PASS_CHANGED_EVENT, kind === 'builder' ? { detail: next } : undefined));
      if (removed) announcePassRemoved(kind);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  }, [kind]);

  const remove = useCallback(() => mutate(async () => {
    if (kind === 'builder') return builderApi<BuilderPassStatus>('pass', { method: 'POST', body: JSON.stringify({ action: 'remove' }) });
    await cortexRequest({ body: { action: 'remove' } });
    return fromCortex(await cortexRequest(undefined, true));
  }, true), [kind, mutate]);

  return { view, busy, error, remove };
}
