import type { EngineKind } from '@/lib/engines/types';
import type { LiveQuotaSnapshot } from '@/lib/usage/live-quota-types';
import { composerQuotaProvider, lowComposerQuota } from './quota-model';

const cliReady = (status: Record<string, unknown>) => status.loggedIn === true && status.installed !== false && status.purchaseRequired !== true;
/** Local has no account sign-in; account providers are either ready or explicitly login-capable. */
export const QUOTA_ALTERNATIVE_PROVIDERS: Record<EngineKind, {
  label: string;
  route: string | null;
  ready: (status: Record<string, unknown>) => boolean;
  canLogin: (status: Record<string, unknown>) => boolean;
}> = {
  claude: { label: 'Claude', route: '/api/claude-cli/status', ready: cliReady, canLogin: (status) => status.installed === true },
  codex: { label: 'Codex', route: '/api/codex-cli/status', ready: cliReady, canLogin: (status) => status.installed === true },
  meta: { label: 'Meta', route: '/api/meta-model-api/status', ready: (status) => status.enabled === true && status.mode === 'subscription' && status.configured === true, canLogin: () => false },
  antigravity: { label: 'Antigravity', route: '/api/antigravity-cli/status', ready: cliReady, canLogin: (status) => status.installed === true },
  grok: { label: 'Grok', route: '/api/grok-cli/status', ready: cliReady, canLogin: (status) => status.installed === true },
  kimi: { label: 'Kimi', route: '/api/kimi-cli/status', ready: cliReady, canLogin: (status) => status.installed === true && status.purchaseRequired !== true },
  local: { label: 'Local', route: null, ready: () => false, canLogin: () => false },
};

export type QuotaAlternativeState = 'ready' | 'login' | 'unavailable';

export async function quotaAlternativeState(provider: EngineKind, signal: AbortSignal): Promise<QuotaAlternativeState> {
  const definition = QUOTA_ALTERNATIVE_PROVIDERS[provider];
  if (!definition.route) return 'unavailable';
  try {
    const response = await fetch(definition.route, { signal, cache: 'no-store', headers: { 'x-cortex-meta-model-api': '1' } });
    const status = await response.json();
    if (!response.ok || !status || typeof status !== 'object') return 'unavailable';
    if (!definition.ready(status)) return definition.canLogin(status) ? 'login' : 'unavailable';
    const quotaProvider = composerQuotaProvider(provider, 'general');
    if (quotaProvider) {
      const quotaResponse = await fetch(`/api/usage/quota/live?provider=${quotaProvider}`, { signal, cache: 'no-store' }).catch(() => null);
      const data = await quotaResponse?.json().catch(() => null);
      if (quotaResponse?.ok && data?.provider === quotaProvider && lowComposerQuota({ quota: data.quota as LiveQuotaSnapshot | null,
        model: 'general', now: Date.now(), failed: false, visible: true }) !== null) return 'unavailable';
    }
    return signal.aborted ? 'unavailable' : 'ready';
  } catch { return 'unavailable'; }
}

export async function quotaAlternativeAvailable(provider: EngineKind, signal: AbortSignal): Promise<boolean> {
  return await quotaAlternativeState(provider, signal) === 'ready';
}
