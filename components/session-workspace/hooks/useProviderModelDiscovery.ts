import { useEffect, useRef } from 'react';
import type { EngineKind } from '@/lib/engines/types';

interface ProviderModelDiscoveryOptions {
  provider: EngineKind;
  catalogReady: boolean;
  activeKey: string | null;
  cliConversation: boolean;
  historyReady: boolean;
  historyError: boolean;
  refresh: (provider: EngineKind) => Promise<void>;
}

/** Keep existing picker choices while the selected conversation gets priority. */
export function useProviderModelDiscovery(options: ProviderModelDiscoveryOptions): void {
  const started = useRef(false);
  const draft = options.activeKey?.startsWith(`draft:${options.provider}:`) === true;
  const providerMatches = !options.cliConversation || !options.activeKey
    || draft || options.activeKey.startsWith(`${options.provider}:`);
  const ready = options.catalogReady && providerMatches
    && (!options.activeKey || draft || options.historyReady || options.historyError);

  useEffect(() => { started.current = false; }, [options.provider]);
  useEffect(() => {
    if (!ready || started.current) return;
    // A provider reset briefly has no active key before its remembered chat
    // is restored. Let that transition commit before starting optional work.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        started.current = true;
        void options.refresh(options.provider).catch(() => {});
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [options.provider, options.refresh, ready]);
}
