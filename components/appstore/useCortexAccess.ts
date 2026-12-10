'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import apiClient from '@/lib/api-client';
import { BUILDER_PASS_CHANGED_EVENT } from '../cortex-builder/mini-app/useBuilderPass';
import type { AppStoreSubscription } from '../session-workspace/types';
import { PASS_ACTIVATED_EVENT, PASS_REMOVED_EVENT } from './passActivated';
import { hasActiveAppStoreSubscription } from './subscriptionUi';

const ACCESS_URL = '/api/appstore/subscription?scope=access';

/**
 * Whether the user holds Cortex access (a Cortex Pass, or a Builder Pass which
 * includes it). `null` until a verdict arrives; an unverified or failed check
 * stays `null` rather than reading as "no pass", so the store never tells a
 * paying user they are locked out because the service was unreachable.
 */
export function useCortexAccess(): { access: boolean | null; refresh: () => Promise<boolean | null> } {
  const [access, setAccess] = useState<boolean | null>(null);
  const mounted = useRef(true);

  const load = useCallback(async (force: boolean): Promise<boolean | null> => {
    try {
      const res = await apiClient.fetch(force ? `${ACCESS_URL}&refresh=1` : ACCESS_URL);
      if (!res.ok) return null;
      const status = (await res.json()) as AppStoreSubscription;
      if (!status.authoritative) return null;
      const active = hasActiveAppStoreSubscription(status);
      if (mounted.current) setAccess(active);
      return active;
    } catch {
      // Leave the last known answer in place.
      return null;
    }
  }, []);
  const refresh = useCallback(() => load(true), [load]);

  useEffect(() => {
    mounted.current = true;
    void load(false);
    const onChanged = () => void load(true);
    window.addEventListener(BUILDER_PASS_CHANGED_EVENT, onChanged);
    window.addEventListener(PASS_ACTIVATED_EVENT, onChanged);
    window.addEventListener(PASS_REMOVED_EVENT, onChanged);
    window.addEventListener('focus', onChanged);
    return () => {
      mounted.current = false;
      window.removeEventListener(BUILDER_PASS_CHANGED_EVENT, onChanged);
      window.removeEventListener(PASS_ACTIVATED_EVENT, onChanged);
      window.removeEventListener(PASS_REMOVED_EVENT, onChanged);
      window.removeEventListener('focus', onChanged);
    };
  }, [load]);

  return { access, refresh };
}
