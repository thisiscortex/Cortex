import type { EngineKind } from '@/lib/engines/types';
import type { LiveQuotaProvider, LiveQuotaSnapshot } from '@/lib/usage/live-quota-types';
import type { UsageQuotaWindow } from '@/lib/usage/types';
import { isChatGptWebModel } from '@/lib/chatgpt-web-app/model-slug';

const PROVIDERS: Record<EngineKind, LiveQuotaProvider | null> = {
  claude: 'claude', codex: 'codex', meta: 'meta', local: null, antigravity: null, grok: null, kimi: null,
};

/** Meta reports windows only in Muse Code subscription mode; say nothing otherwise. */
const HIDE_WITHOUT_WINDOWS: Record<LiveQuotaProvider, boolean> = { claude: false, codex: false, meta: true };

export function composerQuotaHidden(provider: LiveQuotaProvider, windowCount: number): boolean {
  return HIDE_WITHOUT_WINDOWS[provider] && windowCount === 0;
}

export function composerQuotaProvider(provider?: EngineKind, model?: string): LiveQuotaProvider | null {
  if (!provider || !model || isChatGptWebModel(model)) return null;
  return PROVIDERS[provider];
}

export function selectComposerQuota(quota: LiveQuotaSnapshot | null, model: string) {
  const spark = /(?:^|-)codex-spark(?:-|$)/i.test(model);
  const bucket = spark
    ? quota?.additionalLimits?.find((entry) => entry.limitId === 'codex_bengalfox' || /spark/i.test(entry.limitName || ''))
    : quota;
  const windows = [bucket?.primary, bucket?.secondary].filter((window): window is UsageQuotaWindow =>
    !!window && Number.isFinite(window.usedPercent) && Number.isFinite(window.windowMinutes) && window.windowMinutes > 0);
  return { windows, asOf: bucket && 'timestamp' in bucket ? bucket.timestamp : quota?.asOf, spark };
}

export function quotaRemaining(window: UsageQuotaWindow): number {
  return Math.max(0, Math.min(100, 100 - window.usedPercent));
}

export function composerQuotaStale({ quota, windows, asOf, now, failed, visible }: {
  quota: LiveQuotaSnapshot | null; windows: UsageQuotaWindow[]; asOf?: string;
  now: number; failed: boolean; visible: boolean;
}): boolean {
  const observedAt = asOf ? Date.parse(asOf) : NaN;
  return !quota || failed || !visible || !Number.isFinite(observedAt) || now - observedAt > 90_000
    || windows.some((window) => window.resetsAt > 0 && window.resetsAt * 1000 <= now);
}

/**
 * Old readings about to be replaced are shown as loading rather than as current values:
 * the observation is older than the live window (the footer was hidden for a while) or a
 * window passed its reset, AND a read is in flight or none has completed recently
 * (`snapshotAt` is the poller's last publish). A failed read, or a provider whose
 * successful polls keep returning the same old observation, still shows the last
 * measurement marked stale.
 */
export function composerQuotaPending({ quota, windows, asOf, now, failed, loading, snapshotAt }: {
  quota: LiveQuotaSnapshot | null; windows: UsageQuotaWindow[]; asOf?: string; now: number;
  failed: boolean; loading: boolean; snapshotAt: number;
}): boolean {
  if (!quota || failed) return false;
  const observedAt = asOf ? Date.parse(asOf) : NaN;
  const outdated = !Number.isFinite(observedAt) || now - observedAt > 90_000
    || windows.some((window) => window.resetsAt > 0 && window.resetsAt * 1000 <= now);
  const awaitingRead = loading || now - snapshotAt > 45_000;
  return outdated && awaitingRead;
}

export function lowComposerQuota({ quota, model, now, failed, visible }: {
  quota: LiveQuotaSnapshot | null; model: string; now: number; failed: boolean; visible: boolean;
}): number | null {
  const { windows, asOf } = selectComposerQuota(quota, model);
  if (!windows.length || composerQuotaStale({ quota, windows, asOf, now, failed, visible })) return null;
  const remaining = Math.min(...windows.map(quotaRemaining));
  return remaining <= 10 ? remaining : null;
}

export function quotaTone(remaining: number): 'normal' | 'warning' | 'danger' {
  return remaining <= 10 ? 'danger' : remaining <= 30 ? 'warning' : 'normal';
}
