import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';
import type { ResponseStyleProviderStatus } from './types';

const PROVIDER_STATUS: Record<EngineKind, Omit<ResponseStyleProviderStatus, 'id'>> = {
  claude: { name: 'Claude', supported: true },
  codex: { name: 'Codex', supported: true },
  meta: { name: 'Meta', supported: false, reason: 'Response styles have not been evaluated on the isolated Meta harness.' },
  local: { name: 'Local', supported: false, reason: 'Response styles have not been evaluated for Local sessions.' },
  antigravity: { name: 'Antigravity', supported: false, reason: 'Response styles have not been evaluated for Antigravity sessions.' },
  grok: { name: 'Grok', supported: false, reason: 'Response styles have not been evaluated for Grok sessions.' },
  kimi: { name: 'Kimi', supported: false, reason: 'Kimi cannot reliably replace instructions for resumed sessions yet.' },
};

export function responseStyleProviderStatus(provider: EngineKind): ResponseStyleProviderStatus {
  return { id: provider, ...PROVIDER_STATUS[provider] };
}

export function responseStyleProviderStatuses(): ResponseStyleProviderStatus[] {
  return ENGINE_KINDS.map(responseStyleProviderStatus);
}
