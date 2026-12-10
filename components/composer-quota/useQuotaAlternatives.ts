'use client';

import { useEffect, useState } from 'react';
import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';
import { QUOTA_ALTERNATIVE_PROVIDERS, quotaAlternativeState } from './alternative-providers';

export function useQuotaAlternatives(current: EngineKind | undefined, enabled: boolean, observation?: string, refresh = 0) {
  const [result, setResult] = useState<{ provider?: EngineKind; checkedAt: number; alternatives: EngineKind[]; login: EngineKind[] }>({ checkedAt: 0, alternatives: [], login: [] });
  useEffect(() => {
    if (!enabled || !current) return;
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(); setResult({ provider: current, checkedAt: Date.now(), alternatives: [], login: [] }); }, 10_000);
    void Promise.all(ENGINE_KINDS.filter((provider) => provider !== current && QUOTA_ALTERNATIVE_PROVIDERS[provider].route).map(async (provider) => {
      return { provider, state: await quotaAlternativeState(provider, controller.signal) };
    })).then((providers) => {
      if (!controller.signal.aborted) setResult({
        provider: current,
        checkedAt: Date.now(),
        alternatives: providers.filter(({ state }) => state === 'ready').map(({ provider }) => provider),
        login: providers.filter(({ state }) => state === 'login').map(({ provider }) => provider),
      });
    }).finally(() => clearTimeout(timer));
    return () => { controller.abort(); clearTimeout(timer); };
  }, [current, enabled, observation, refresh]);
  return enabled && result.provider === current && Date.now() - result.checkedAt < 60_000
    ? { alternatives: result.alternatives, login: result.login }
    : { alternatives: [], login: [] };
}
