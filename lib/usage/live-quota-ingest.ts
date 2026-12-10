import type { UsageQuotaSnapshot } from './types';

/**
 * Provider quota observations pushed by running turns (Claude `rate_limit_event`,
 * Codex `account/rateLimits/updated`). Engines publish here without importing the
 * quota loaders, which avoids an engine ↔ usage import cycle. Sinks and the latest
 * unclaimed observation live on globalThis so every Next route bundle shares them.
 */
export type IngestedQuotaProvider = 'claude' | 'codex';
export type IngestedQuotaSnapshot = Omit<UsageQuotaSnapshot, 'provider'> & { provider: IngestedQuotaProvider };
type Sink = (snapshot: IngestedQuotaSnapshot) => void;

const registry = globalThis as typeof globalThis & {
  __cortexLiveQuotaIngest?: {
    sinks: Partial<Record<IngestedQuotaProvider, Sink>>;
    unclaimed: Partial<Record<IngestedQuotaProvider, IngestedQuotaSnapshot>>;
  };
};
const state = registry.__cortexLiveQuotaIngest ??= { sinks: {}, unclaimed: {} };

export function publishLiveQuotaObservation(provider: IngestedQuotaProvider, snapshot: IngestedQuotaSnapshot | null | undefined): void {
  if (!snapshot) return;
  const sink = state.sinks[provider];
  if (!sink) { state.unclaimed[provider] = snapshot; return; }
  try { sink(snapshot); } catch (error) {
    console.warn('[usage] could not apply a pushed quota observation', {
      provider,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Register the provider's loader; an observation published before registration is applied once. */
export function registerLiveQuotaSink(provider: IngestedQuotaProvider, sink: Sink): void {
  state.sinks[provider] = sink;
  const unclaimed = state.unclaimed[provider];
  delete state.unclaimed[provider];
  if (unclaimed) publishLiveQuotaObservation(provider, unclaimed);
}
