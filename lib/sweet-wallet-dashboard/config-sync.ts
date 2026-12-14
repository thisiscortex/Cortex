/** Client-safe configuration contract; credentials never cross this boundary. */
export type SweetDashboardConfig = {
  configured: boolean;
  solanaRpcUrl: string;
  evmRpcUrls: Record<string, string>;
  managedRpc: { provider: 'Alchemy'; solana: true; evmChainIds: string[]; keyConfigured?: boolean };
  security: { readOnly: true; profitWalletSettingsWritable: true; claimsEnabled: false; privateKeysAccepted: false; managedRpcCredentialsExposed: false };
};

/** One reconciliation lifetime. Aborting it also rejects late fetch completions. */
export async function reconcileSweetConfig({ signedIn, signal, commit, fetcher = fetch, retryDelayMs = 1_500, timeoutMs = 15_000 }: {
  signedIn: boolean;
  signal: AbortSignal;
  commit: (config: SweetDashboardConfig) => void;
  fetcher?: typeof fetch;
  retryDelayMs?: number;
  timeoutMs?: number;
}): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    signal.throwIfAborted();
    try {
      const response = await fetcher('/api/appstore/sweet-wallet-dashboard/config', {
        cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      });
      const next = await response.json() as SweetDashboardConfig;
      signal.throwIfAborted();
      if (!response.ok || typeof next?.configured !== 'boolean'
        || typeof next.solanaRpcUrl !== 'string' || !next.evmRpcUrls
        || !Array.isArray(next.managedRpc?.evmChainIds) || !next.security) {
        throw new Error('Could not load dashboard settings.');
      }
      if (next.configured !== signedIn) throw new Error('Account settings are still syncing.');
      commit(next);
      return;
    } catch (error) {
      signal.throwIfAborted();
      if (attempt === 2) throw error;
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, retryDelayMs);
        signal.addEventListener('abort', onAbort, { once: true });
      });
    }
  }
}
