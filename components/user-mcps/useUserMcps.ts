'use client';

import { useCallback, useEffect, useState } from 'react';
import { observedFetch } from '@/lib/observability/observed-fetch';
import type { UserMcp, UserMcpProvider } from './types';

async function readServers(res: Response): Promise<UserMcp[]> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return Array.isArray(data.servers) ? data.servers : [];
}

/** Loads the user-created MCP list on mount and whenever refreshKey changes; owns delete. */
export function useUserMcps(refreshKey: number, onChanged?: () => void) {
  const [servers, setServers] = useState<UserMcp[]>([]);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  // `${name}:${provider}` of the registration in flight.
  const [registering, setRegistering] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorOperationId, setErrorOperationId] = useState(() => crypto.randomUUID());
  const showError = useCallback((err: unknown) => {
    setErrorOperationId(crypto.randomUUID());
    setError(err instanceof Error ? err.message : String(err));
  }, []);

  const refresh = useCallback(async (): Promise<boolean> => {
    setLoading(true);
    try {
      setServers(await readServers(await observedFetch('/api/user-mcps')));
      setError(null);
      return true;
    } catch (err) {
      showError(err);
      return false;
    } finally {
      setLoading(false);
    }
  }, [showError]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    observedFetch('/api/user-mcps')
      .then(readServers)
      .then((next) => { if (!cancelled) setServers(next); })
      .catch((err) => { if (!cancelled) showError(err); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [refreshKey, showError]);

  const remove = useCallback(async (name: string) => {
    setDeleting(name);
    setError(null);
    try {
      setServers(await readServers(await observedFetch(`/api/user-mcps?name=${encodeURIComponent(name)}`, { method: 'DELETE' })));
      onChanged?.();
    } catch (err) {
      showError(err);
    } finally {
      setDeleting(null);
    }
  }, [onChanged, showError]);

  // Registers from the host, which can write the provider config even when the
  // agent session that created the server was sandboxed. Resolves true on success.
  const register = useCallback(async (name: string, provider: UserMcpProvider, env: Record<string, string>) => {
    setRegistering(`${name}:${provider}`);
    setError(null);
    try {
      const res = await observedFetch('/api/user-mcps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, provider, env }),
      });
      setServers(await readServers(res));
      onChanged?.();
      return true;
    } catch (err) {
      showError(err);
      return false;
    } finally {
      setRegistering(null);
    }
  }, [onChanged, showError]);

  return { servers, loading, deleting, registering, error, errorOperationId, refresh, remove, register };
}
