'use client';

import { useEffect } from 'react';
import type { EngineKind } from '@/lib/engines/types';
import { useAppStore } from '@/lib/stores/app-store';
import { refreshCliUpdateBusy } from './cliUpdateBusyCache';

/** Mirrors cliUpdateProviderForEngine() in lib/cli-update-manager.ts, which
 *  cannot be imported here: that module pulls in node:fs and child_process.
 *  Local turns run through the Codex binary, so they share its update. */
function cliProviderForEngine(engine: EngineKind): string | null {
  if (engine === 'local') return 'codex';
  return ['claude', 'codex', 'antigravity', 'grok', 'kimi'].includes(engine) ? engine : null;
}

/**
 * Whether the CLI behind this conversation is being replaced right now.
 *
 * Session start already refuses a turn with `cli_update_in_progress` while a
 * CLI is being replaced. This is the same fact, read early enough for the
 * composer to say so before someone types a message that cannot be sent.
 *
 * The value comes from the shared store, so opening ten conversations costs one
 * cached read rather than ten pollers; this only asks for a refresh when a
 * conversation appears and when the window regains focus.
 */
export function useCliUpdateBusy(engine: EngineKind | null | undefined): boolean {
  const provider = engine ? cliProviderForEngine(engine) : null;
  const busy = useAppStore((state) => (provider ? state.cliUpdateBusy.includes(provider) : false));

  useEffect(() => {
    if (!provider) return;
    void refreshCliUpdateBusy();
    const onFocus = () => {
      if (document.visibilityState !== 'hidden') void refreshCliUpdateBusy();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [provider]);

  return busy;
}

export default useCliUpdateBusy;
