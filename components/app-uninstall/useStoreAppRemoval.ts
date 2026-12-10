'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { planStoreAppUninstalls, uninstallStoreApp, type StoreAppTarget } from './storeAppUninstall';

export type StoreAppRowState = 'pending' | 'running' | 'removed' | 'skipped' | 'failed';

export interface StoreAppRow extends StoreAppTarget {
  state: StoreAppRowState;
  phase?: string;
  error?: string;
}

/** 'done' — every app is removed or skipped; 'failed' — one failed and the run stopped there; 'cancelled' — the user declined a confirmation. */
export type StoreAppRunResult = 'done' | 'failed' | 'cancelled';

/**
 * Sequential removal of installed App Store apps for Settings → Uninstall.
 * One app at a time, in catalog order, stopping at the first failure so the
 * user decides whether to retry, skip it, or stop.
 */
export function useStoreAppRemoval(installedIds: string[]) {
  const [rows, setRows] = useState<StoreAppRow[] | null>(null);
  const rowsRef = useRef<StoreAppRow[] | null>(null);
  const alive = useRef(true);
  const key = installedIds.join(',');

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const publish = useCallback((next: StoreAppRow[]) => {
    rowsRef.current = next;
    if (alive.current) setRows(next);
  }, []);

  useEffect(() => {
    if (!key) { publish([]); return; }
    const controller = new AbortController();
    void planStoreAppUninstalls(key.split(','), controller.signal).then((targets) => {
      if (!controller.signal.aborted) publish(targets.map((target) => ({ ...target, state: target.route === 'none' ? 'skipped' : 'pending' })));
    });
    return () => controller.abort();
  }, [key, publish]);

  const patch = useCallback((id: string, change: Partial<StoreAppRow>) => {
    publish((rowsRef.current ?? []).map((row) => (row.id === id ? { ...row, ...change } : row)));
  }, [publish]);

  const run = useCallback(async (): Promise<StoreAppRunResult> => {
    for (const row of rowsRef.current ?? []) {
      if (row.state === 'removed' || row.state === 'skipped') continue;
      patch(row.id, { state: 'running', phase: undefined, error: undefined });
      try {
        const outcome = await uninstallStoreApp(row, (phase) => patch(row.id, { phase }), () => alive.current);
        if (outcome === 'cancelled') {
          patch(row.id, { state: 'pending', phase: undefined });
          return 'cancelled';
        }
        patch(row.id, { state: outcome, phase: undefined });
      } catch (error) {
        patch(row.id, { state: 'failed', phase: undefined, error: error instanceof Error ? error.message : String(error) });
        return 'failed';
      }
    }
    return 'done';
  }, [patch]);

  /** Leaves the failed app installed and lets the run continue past it. */
  const skipFailed = useCallback(() => {
    publish((rowsRef.current ?? []).map((row) => (row.state === 'failed' ? { ...row, state: 'skipped' } : row)));
  }, [publish]);

  const pendingCount = (rows ?? []).filter((row) => row.state !== 'removed' && row.state !== 'skipped').length;
  return { rows, ready: rows !== null, pendingCount, run, skipFailed };
}
