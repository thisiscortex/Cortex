import type { UsageQuotaSnapshot, UsageQuotaWindow } from './types';

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue => value && typeof value === 'object' ? value as RecordValue : {};
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value : null;

function number(value: unknown): number | undefined {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function epoch(value: unknown): number | undefined {
  const numeric = number(value);
  if (numeric != null) return numeric > 1e12 ? Math.round(numeric / 1000) : numeric;
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? Math.round(parsed / 1000) : undefined;
}

/** Clock skew and provider rounding allowed beyond a window's own length. */
export const QUOTA_RESET_SLACK_SECONDS = 15 * 60;

/**
 * A window can never reset later than its own length after it was observed: a 5-hour
 * window reporting a reset days away is a mismatched or corrupt value. Such a reset is
 * reported as unknown (0) instead of rendering a wrong countdown.
 */
export function plausibleResetAt(resetsAt: number, windowMinutes: number, observedAtMs: number): number {
  if (!(resetsAt > 0) || !(windowMinutes > 0) || !Number.isFinite(observedAtMs)) return resetsAt > 0 ? resetsAt : 0;
  return resetsAt <= observedAtMs / 1000 + windowMinutes * 60 + QUOTA_RESET_SLACK_SECONDS ? resetsAt : 0;
}

/** All percentages are consumed percentages; missing values are never zero. */
export function normalizeQuotaWindow(value: unknown, fallbackMinutes?: number, now = Date.now()): UsageQuotaWindow | undefined {
  const data = record(value);
  const remaining = number(data.remaining_percent);
  const used = number(data.used_percent) ?? number(data.usedPercent)
    ?? (remaining == null ? undefined : 100 - remaining) ?? number(data.utilization);
  const seconds = number(data.limit_window_seconds) ?? number(data.window_seconds);
  const minutes = number(data.window_minutes) ?? number(data.windowDurationMins)
    ?? (seconds == null ? fallbackMinutes : seconds / 60);
  if (used == null || minutes == null || minutes <= 0) return undefined;
  const reset = epoch(data.reset_at) ?? epoch(data.resets_at) ?? epoch(data.resetsAt);
  const after = number(data.reset_after_seconds) ?? number(data.resets_in_seconds);
  return {
    usedPercent: Math.max(0, Math.min(100, used)),
    windowMinutes: minutes,
    resetsAt: plausibleResetAt(reset ?? (after == null ? 0 : Math.round(now / 1000 + after)), minutes, now),
  };
}

export function parseCodexLiveQuota(value: unknown, now = Date.now()): UsageQuotaSnapshot | null {
  const data = record(value);
  const timestamp = new Date(now).toISOString();
  const rate = record(data.rate_limit);
  const primary = normalizeQuotaWindow(rate.primary_window, undefined, now);
  const secondary = normalizeQuotaWindow(rate.secondary_window, undefined, now);
  const additionalLimits = (Array.isArray(data.additional_rate_limits) ? data.additional_rate_limits : []).flatMap((entry) => {
    const item = record(entry);
    const limit = record(item.rate_limit);
    const limitId = text(item.metered_feature) || text(item.limit_id) || text(item.limit_name);
    const primary = normalizeQuotaWindow(limit.primary_window, undefined, now);
    const secondary = normalizeQuotaWindow(limit.secondary_window, undefined, now);
    return limitId && (primary || secondary) ? [{ limitId, limitName: text(item.limit_name), timestamp, primary, secondary }] : [];
  });
  if (!primary && !secondary && !additionalLimits.length) return null;
  return { provider: 'codex', limitId: 'codex', timestamp, primary, secondary,
    planType: text(data.plan_type), limitName: null, additionalLimits };
}

export function parseCodexTranscriptQuota(value: unknown, timestamp: string | null): UsageQuotaSnapshot | undefined {
  if (!timestamp || !Number.isFinite(Date.parse(timestamp))) return undefined;
  const data = record(value);
  const primary = normalizeQuotaWindow(data.primary, undefined, Date.parse(timestamp));
  const secondary = normalizeQuotaWindow(data.secondary, undefined, Date.parse(timestamp));
  if (!primary && !secondary) return undefined;
  return { provider: 'codex', timestamp, primary, secondary, planType: text(data.plan_type),
    limitId: text(data.limit_id), limitName: text(data.limit_name) };
}

/** Preserve each bucket independently; a Spark event must not replace Codex. */
export function mergeCodexQuotas(snapshots: UsageQuotaSnapshot[]): UsageQuotaSnapshot | null {
  const buckets = new Map<string, UsageQuotaSnapshot>();
  for (const snapshot of snapshots) {
    const id = snapshot.limitId || (snapshot.limitName?.toLowerCase().includes('spark') ? 'codex_bengalfox' : 'codex');
    const current = buckets.get(id);
    if (!current || Date.parse(snapshot.timestamp) >= Date.parse(current.timestamp)) buckets.set(id, { ...snapshot, limitId: id });
    for (const extra of snapshot.additionalLimits || []) {
      const currentExtra = buckets.get(extra.limitId);
      if (!currentExtra || Date.parse(extra.timestamp) >= Date.parse(currentExtra.timestamp)) {
        buckets.set(extra.limitId, { ...extra, provider: 'codex', planType: snapshot.planType });
      }
    }
  }
  if (!buckets.size) return null;
  const main = buckets.get('codex');
  const latest = [...buckets.values()].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0];
  return {
    ...(main || { provider: 'codex' as const, timestamp: latest.timestamp, planType: latest.planType, limitId: 'codex' }),
    additionalLimits: [...buckets.values()].filter((bucket) => bucket.limitId !== 'codex').map((bucket) => ({
      limitId: bucket.limitId!, limitName: bucket.limitName, timestamp: bucket.timestamp,
      primary: bucket.primary, secondary: bucket.secondary,
    })),
  };
}

export function quotaWindowLabel(windowMinutes: number): string {
  if (windowMinutes === 10080) return 'week';
  if (windowMinutes % 1440 === 0) return `${windowMinutes / 1440}d`;
  if (windowMinutes % 60 === 0) return `${windowMinutes / 60}h`;
  return `${windowMinutes}m`;
}

type QuotaWindowHolder = Pick<UsageQuotaSnapshot, 'primary' | 'secondary' | 'additionalLimits'>;

/** Every provider-reported reset time (epoch seconds) in a snapshot, including extra buckets. */
export function quotaResetTimes(snapshot: QuotaWindowHolder): number[] {
  return [snapshot.primary, snapshot.secondary, ...(snapshot.additionalLimits || []).flatMap((bucket) => [bucket.primary, bucket.secondary])]
    .flatMap((window) => window && window.resetsAt > 0 ? [window.resetsAt] : []);
}

/** Claude windows keyed by the CLI's `rateLimitType` / `unifiedWindows` names. */
const CLAUDE_EVENT_WINDOWS = { five_hour: { key: 'primary', minutes: 300 }, seven_day: { key: 'secondary', minutes: 10080 } } as const;

function claudeEventWindow(value: unknown, minutes: number, now: number): UsageQuotaWindow | undefined {
  const data = record(value);
  const utilization = number(data.utilization);
  const resetsAt = epoch(data.resetsAt) ?? epoch(data.resets_at);
  // The CLI reports a 0–1 fraction (0.81), unlike the usage endpoint's 0–100 percent.
  if (utilization == null || utilization < 0 || utilization > 1 || !resetsAt) return undefined;
  return { usedPercent: Math.round(utilization * 10_000) / 100, windowMinutes: minutes, resetsAt: plausibleResetAt(resetsAt, minutes, now) };
}

/**
 * Parse a Claude CLI `rate_limit_event.rate_limit_info`. Its values come from the
 * provider's response headers on the turn that just ran, so they are live. Newer CLIs
 * carry both windows in `unifiedWindows`; older ones only the window named by `rateLimitType`.
 */
export function parseClaudeRateLimitInfo(value: unknown, now = Date.now()): (Omit<UsageQuotaSnapshot, 'provider'> & { provider: 'claude' }) | null {
  const info = record(value);
  const unified = record(info.unifiedWindows);
  const windows: Partial<Record<'primary' | 'secondary', UsageQuotaWindow>> = {};
  for (const [name, { key, minutes }] of Object.entries(CLAUDE_EVENT_WINDOWS)) {
    const window = claudeEventWindow(unified[name], minutes, now)
      ?? (info.rateLimitType === name ? claudeEventWindow(info, minutes, now) : undefined);
    if (window) windows[key] = window;
  }
  if (!windows.primary && !windows.secondary) return null;
  return { provider: 'claude', timestamp: new Date(now).toISOString(), ...windows };
}

/**
 * Overlay a newer observation on the last known one. A window the new reading omits is
 * kept only while it has not reset; an older observation never replaces a newer one.
 */
export function mergeQuotaObservation<T extends Omit<UsageQuotaSnapshot, 'provider'>>(previous: T | null, next: T, now = Date.now()): T {
  if (!previous) return next;
  if (Date.parse(previous.timestamp) > Date.parse(next.timestamp)) return previous;
  const keep = (window?: UsageQuotaWindow) => window && window.resetsAt * 1000 > now ? window : undefined;
  return {
    ...previous,
    ...next,
    primary: next.primary ?? keep(previous.primary),
    secondary: next.secondary ?? keep(previous.secondary),
    planType: next.planType ?? previous.planType,
    limitName: next.limitName ?? previous.limitName,
  };
}

function codexAppServerWindow(value: unknown): UsageQuotaWindow | undefined {
  const data = record(value);
  if (data.windowDurationMins == null) return undefined;
  return normalizeQuotaWindow(data);
}

function codexAppServerBucket(value: unknown) {
  const data = record(value);
  return {
    limitId: text(data.limitId),
    limitName: text(data.limitName),
    planType: text(data.planType),
    primary: codexAppServerWindow(data.primary),
    secondary: codexAppServerWindow(data.secondary),
  };
}

/**
 * Parse `codex app-server` rate limits: the `account/rateLimits/read` result
 * (`rateLimits` + `rateLimitsByLimitId`) or an `account/rateLimits/updated` notification
 * (`rateLimits` for one bucket). Buckets other than `codex` become additional limits.
 */
export function parseCodexAppServerRateLimits(value: unknown, now = Date.now()): UsageQuotaSnapshot | null {
  const data = record(value);
  const timestamp = new Date(now).toISOString();
  const byId = record(data.rateLimitsByLimitId);
  const buckets = Object.keys(byId).length ? Object.values(byId) : [data.rateLimits];
  const snapshots = buckets.flatMap((entry): UsageQuotaSnapshot[] => {
    const bucket = codexAppServerBucket(entry);
    if (!bucket.primary && !bucket.secondary) return [];
    const limitId = bucket.limitId || (bucket.limitName?.toLowerCase().includes('spark') ? 'codex_bengalfox' : 'codex');
    return [{ provider: 'codex', timestamp, limitId, limitName: bucket.limitName,
      planType: bucket.planType, primary: bucket.primary, secondary: bucket.secondary }];
  });
  const merged = mergeCodexQuotas(snapshots);
  if (!merged) return null;
  return { ...merged, planType: merged.planType ?? snapshots.find((snapshot) => snapshot.planType)?.planType ?? null };
}

/**
 * Merge a pushed Codex observation per bucket. `account/rateLimits/updated` is sparse:
 * a window or bucket it omits keeps its last value while that value has not reset.
 */
export function mergeCodexObservation(previous: UsageQuotaSnapshot | null, next: UsageQuotaSnapshot, now = Date.now()): UsageQuotaSnapshot {
  if (!previous) return next;
  const live = (window?: UsageQuotaWindow) => window && window.resetsAt * 1000 > now ? window : undefined;
  const previousBuckets = new Map<string, Pick<UsageQuotaSnapshot, 'primary' | 'secondary'>>([
    ['codex', previous],
    ...(previous.additionalLimits || []).map((bucket) => [bucket.limitId, bucket] as const),
  ]);
  const fill = <B extends Pick<UsageQuotaSnapshot, 'primary' | 'secondary'>>(id: string, bucket: B): B => ({
    ...bucket,
    primary: bucket.primary ?? live(previousBuckets.get(id)?.primary),
    secondary: bucket.secondary ?? live(previousBuckets.get(id)?.secondary),
  });
  const incoming: UsageQuotaSnapshot[] = [
    ...(next.primary || next.secondary ? [fill('codex', { ...next, additionalLimits: [] })] : []),
    ...(next.additionalLimits || []).map((bucket) => fill(bucket.limitId, { ...bucket, provider: 'codex' as const, planType: next.planType })),
  ];
  const merged = mergeCodexQuotas([previous, ...incoming]) ?? previous;
  return { ...merged, planType: next.planType ?? previous.planType };
}
