'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { formatBytes } from './formatBytes';
import type { ModelConsumer, ModelInventory } from '@/lib/models/types';

export type ModelDeleteOutcome =
  | { status: 'deleted'; freedBytes: number; skippedPaths: string[] }
  | { status: 'in-use'; consumers: ModelConsumer[] }
  | { status: 'error'; message: string };

/** Loads the machine-wide model inventory from `/api/models`. */
export function useModels(onChanged?: () => void) {
  const [inventory, setInventory] = useState<ModelInventory | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Last completed delete, shown at panel level because the row itself disappears on refresh. */
  const [notice, setNotice] = useState<string | null>(null);
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/models', { cache: 'no-store' });
      const body = await response.json();
      if (id !== requestId.current) return;
      if (!response.ok) throw new Error(body?.error || `Scan failed (${response.status})`);
      setInventory(body as ModelInventory);
    } catch (e: any) {
      if (id === requestId.current) setError(e?.message || 'Could not scan local models');
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Delete from the shared stores. `force` only after the user saw who still uses it. */
  const remove = useCallback(async (key: string, force: boolean): Promise<ModelDeleteOutcome> => {
    try {
      const response = await fetch('/api/models', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', 'x-cortex-models': '1' },
        body: JSON.stringify({ key, force }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.status === 409 && body?.code === 'model_in_use') return { status: 'in-use', consumers: body.consumers ?? [] };
      if (!response.ok) return { status: 'error', message: body?.error || `Delete failed (${response.status})` };
      setNotice(`Deleted ${key.slice(key.indexOf(':') + 1)} and freed ${formatBytes(body.freedBytes ?? 0)}.`);
      void refresh();
      onChanged?.();
      return { status: 'deleted', freedBytes: body.freedBytes ?? 0, skippedPaths: body.skippedPaths ?? [] };
    } catch (e: any) {
      return { status: 'error', message: e?.message || 'Delete failed' };
    }
  }, [refresh, onChanged]);

  return { inventory, loading, error, notice, refresh, remove };
}
