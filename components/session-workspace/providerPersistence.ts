import type { EngineKind } from '@/lib/engines/types';
import type { MetaModelApiStatus } from './types';

export type ProviderPersistenceFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export async function persistDefaultProvider(
  provider: EngineKind,
  request: ProviderPersistenceFetch = fetch,
): Promise<void> {
  const response = await request('/api/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ defaultProvider: provider }),
  });
  if (response.ok) return;
  const payload = await response.json().catch(() => ({}));
  throw new Error(typeof payload?.error === 'string' && payload.error.trim()
    ? payload.error
    : `Could not save ${provider} as the default provider.`);
}

export function metaReadyForDefault(status: MetaModelApiStatus | null | undefined): boolean {
  return status?.enabled === true && status.configured === true;
}
