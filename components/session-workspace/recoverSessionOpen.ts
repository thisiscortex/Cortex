import type { EngineKind } from '@/lib/engines/types';
import { apiClient } from '@/lib/api-client';
import { readDiagnosticJson } from '@/lib/self-debug/client';

/** Refresh derived catalog state, then prove the exact session read before reopening it. */
export async function recoverSessionOpen(provider: EngineKind, sessionUrl: string, signal?: AbortSignal): Promise<void> {
  const refresh = await apiClient.fetch(`/api/session-catalog?provider=${provider}&refresh=1`, { cache: 'no-store', signal });
  const refreshValue = await readDiagnosticJson(refresh);
  if (!refresh.ok || refreshValue?.error) throw new Error(refreshValue?.error || 'Session catalog refresh failed.');
  signal?.throwIfAborted();
  const readback = await apiClient.fetch(sessionUrl, { cache: 'no-store', signal });
  const value = await readDiagnosticJson(readback);
  if (!readback.ok || value?.error) throw new Error(value?.error || 'The exact session still cannot be read.');
}
