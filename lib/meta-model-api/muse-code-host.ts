import os from 'node:os';
import { findMuseCodeBin } from './muse-code-cli';
export { findMuseCodeBin } from './muse-code-cli';
import { META_MODEL_API_SUPPORTED_MODEL_IDS } from '@/lib/agent-config';
import type { LiveQuotaSnapshot } from '@/lib/usage/live-quota-types';
import { closeMuseCodeHosts as closePooledHosts, refreshMuseModelCatalog, withDeadline, withMuseHostLease, withWarmMuseHostLease, type MuseHostLease, type MuseHostProfile } from './muse-code-pool';

export { withDeadline } from './muse-code-pool';

const PROBE_TIMEOUT_MS = 15_000;
const SUBSCRIPTION_OBSERVATION_MAX_AGE_MS = 10 * 60 * 1000;

export interface MuseSubscriptionUsage {
  tier: string;
  observedAtMs: number;
  window: { usedPercent: number; resetsAtMs: number; windowDurationMins: number };
  weekly: { usedPercent: number; resetsAtMs: number };
}

export interface MuseCodeStatus {
  installed: boolean;
  connected: boolean;
  subscription: MuseSubscriptionUsage | null;
  reason?: 'muse_not_installed' | 'muse_login_required' | 'muse_host_unavailable';
}

/** Lease the shared Muse host; session/start owns `cwd`, not the host process. */
export async function withMuseCodeHost<T>(cwd: string, run: (host: MuseHostLease) => Promise<T>, profile: MuseHostProfile = 'interactive'): Promise<T> {
  const bin = findMuseCodeBin();
  if (!bin) throw Object.assign(new Error('Install Muse Code, then sign in with your Meta Account.'), { status: 503, code: 'muse_not_installed' });
  return withMuseHostLease(bin, cwd, run, profile);
}

export async function museCodeStatus(): Promise<MuseCodeStatus> {
  const bin = findMuseCodeBin();
  if (!bin) return { installed: false, connected: false, subscription: null, reason: 'muse_not_installed' };
  try {
    const result = await connectedMuseCatalog(bin);
    const subscription = usableSubscriptionUsage(await observedSubscriptionUsage());
    return result.models.length
      ? { installed: true, connected: true, subscription }
      : { installed: true, connected: false, subscription: null, reason: 'muse_login_required' };
  } catch {
    return { installed: true, connected: false, subscription: null, reason: 'muse_host_unavailable' };
  }
}

export async function museCodeModels(): Promise<Array<{ id: string; label: string; contextWindow?: number }>> {
  const bin = findMuseCodeBin();
  if (!bin) throw Object.assign(new Error('Install Muse Code, then sign in with your Meta Account.'), { status: 503, code: 'muse_not_installed' });
  const { models } = await connectedMuseCatalog(bin);
  if (!models.length) {
    throw Object.assign(new Error('Sign in to Muse Code with your Meta Account, then check the connection.'), {
      status: 409, code: 'muse_login_required',
    });
  }
  return models;
}

async function connectedMuseCatalog(bin: string): Promise<{ models: Array<{ id: string; label: string; contextWindow?: number }> }> {
  const read = () => withMuseCodeHost(os.tmpdir(), async (host) => {
    const catalog = await withDeadline(host.connection.request('model/list', {}), PROBE_TIMEOUT_MS);
    return {
      models: reviewedMuseModels(catalog.models),
      staleAfterLogin: catalog.source === 'bundledCatalog' && Array.isArray(catalog.models) && catalog.models.length === 0,
    };
  });
  const first = await read();
  if (!first.staleAfterLogin) return first;
  await closePooledHosts();
  try { await refreshMuseModelCatalog(bin); } catch { return first; }
  return read();
}

/** Close warm hosts after sign-in/out, mode, or session-MCP changes, forgetting observed usage. */
export async function closeMuseCodeHosts(): Promise<void> {
  observed.__cortexMuseLastUsage = null;
  await closePooledHosts();
}

// Survives Next dev module reloads, like the host pool.
const observed = globalThis as typeof globalThis & { __cortexMuseLastUsage?: MuseSubscriptionUsage | null };

/**
 * Read the shared host's last observation without starting it or extending
 * its idle lifetime. The cached reading outlives the host; the composer labels
 * it stale. A fresh host has observed nothing.
 */
export async function observedSubscriptionUsage(): Promise<MuseSubscriptionUsage | null> {
  const bin = findMuseCodeBin();
  if (!bin) return null;
  const usage = await withWarmMuseHostLease(bin, async (host) =>
    validSubscriptionUsage((await withDeadline(host.connection.request('usage/read', {}), PROBE_TIMEOUT_MS)).usage))
    .catch(() => null);
  if (usage && usage.observedAtMs > (observed.__cortexMuseLastUsage?.observedAtMs ?? -Infinity)) observed.__cortexMuseLastUsage = usage;
  return observed.__cortexMuseLastUsage ?? null;
}

/** Muse's last-observed subscription windows for the composer quota. */
export async function museSubscriptionQuota(): Promise<LiveQuotaSnapshot | null> {
  const usage = await observedSubscriptionUsage();
  return usage ? museUsageToLiveQuota(usage) : null;
}

/** The composer marks an old observation or a passed reset as stale itself. */
export function museUsageToLiveQuota(usage: MuseSubscriptionUsage): LiveQuotaSnapshot {
  return {
    asOf: new Date(usage.observedAtMs).toISOString(),
    primary: {
      usedPercent: usage.window.usedPercent,
      windowMinutes: usage.window.windowDurationMins,
      resetsAt: Math.floor(usage.window.resetsAtMs / 1000),
    },
    secondary: { usedPercent: usage.weekly.usedPercent, windowMinutes: 7 * 24 * 60, resetsAt: Math.floor(usage.weekly.resetsAtMs / 1000) },
  };
}

export function reviewedMuseModels(value: unknown): Array<{ id: string; label: string; contextWindow?: number }> {
  const known = new Set<string>(META_MODEL_API_SUPPORTED_MODEL_IDS);
  const rows = Array.isArray(value) ? value as Array<Record<string, unknown>> : [];
  return rows.flatMap((model) => {
      if (model.providerId !== 'meta' || typeof model.modelId !== 'string' || !known.has(model.modelId)) return [];
      return [{
        id: model.modelId as string,
        label: typeof model.displayLabel === 'string' ? model.displayLabel : model.modelId as string,
        ...(typeof model.contextLimit === 'number' && model.contextLimit > 0
          ? { contextWindow: model.contextLimit } : {}),
      }];
  });
}

export function validSubscriptionUsage(value: unknown): MuseSubscriptionUsage | null {
  if (!value || typeof value !== 'object') return null;
  const usage = value as Partial<MuseSubscriptionUsage>;
  if (typeof usage.tier !== 'string' || !usage.tier || !Number.isFinite(usage.observedAtMs)
    || !usage.window || !Number.isFinite(usage.window.usedPercent) || !Number.isFinite(usage.window.resetsAtMs)
    || !Number.isFinite(usage.window.windowDurationMins) || !usage.weekly
    || !Number.isFinite(usage.weekly.usedPercent) || !Number.isFinite(usage.weekly.resetsAtMs)) return null;
  return usage as MuseSubscriptionUsage;
}

/** MSP usage/read is a last-observed fact, so old quota data cannot unlock a turn. */
export function usableSubscriptionUsage(value: unknown): MuseSubscriptionUsage | null {
  const usage = validSubscriptionUsage(value);
  if (!usage) return null;
  const now = Date.now();
  return usage.observedAtMs <= now + 30_000
    && now - usage.observedAtMs <= SUBSCRIPTION_OBSERVATION_MAX_AGE_MS
    && usage.window.resetsAtMs > now
    && usage.weekly.resetsAtMs > now
    ? usage : null;
}
