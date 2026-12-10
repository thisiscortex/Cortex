'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { planStoreAppUninstalls, uninstallStoreApp, type StoreAppTarget } from '@/components/app-uninstall/storeAppUninstall';

export type AppUninstallState =
  | { phase: 'idle' }
  | { phase: 'confirm'; target: StoreAppTarget; bytes: number }
  | { phase: 'running'; target: StoreAppTarget; bytes: number; step?: string }
  | { phase: 'done'; name: string; bytes: number }
  | { phase: 'error'; name: string; message: string };

/**
 * Uninstall one App Store app from Settings > Storage. Nothing starts until the
 * user confirms; the removal itself is the Store's own lifecycle, so Storage and
 * the Store can never disagree about what "uninstall" does.
 */
export function useAppUninstall(onChanged: () => void) {
  const [state, setState] = useState<AppUninstallState>({ phase: 'idle' });
  const [names, setNames] = useState<Map<string, StoreAppTarget>>(new Map());
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  /** Names and lifecycle routes for the listed apps, fetched once per distinct list. */
  const resolve = useCallback(async (ids: string[]) => {
    const targets = await planStoreAppUninstalls(ids);
    if (alive.current) setNames(new Map(targets.map((target) => [target.id, target])));
  }, []);

  const ask = useCallback((id: string, bytes: number) => {
    const target = names.get(id) ?? { id, name: id, route: 'server' as const };
    if (target.route === 'none') return;
    setState({ phase: 'confirm', target, bytes });
  }, [names]);

  const cancel = useCallback(() => {
    setState((current) => (current.phase === 'running' ? current : { phase: 'idle' }));
  }, []);

  const confirm = useCallback(async () => {
    if (state.phase !== 'confirm') return;
    const { target, bytes } = state;
    setState({ phase: 'running', target, bytes });
    try {
      const outcome = await uninstallStoreApp(
        target,
        (step) => setState((current) => (current.phase === 'running' ? { ...current, step } : current)),
        () => alive.current,
      );
      if (!alive.current) return;
      setState(outcome === 'removed' ? { phase: 'done', name: target.name, bytes } : { phase: 'idle' });
    } catch (error) {
      if (alive.current) setState({ phase: 'error', name: target.name, message: error instanceof Error ? error.message : String(error) });
    } finally {
      if (alive.current) onChanged();
    }
  }, [onChanged, state]);

  return { state, names, resolve, ask, cancel, confirm };
}
