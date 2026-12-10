import assert from 'node:assert/strict';
import { createQuotaLoader, earliestFutureResetMs, QUOTA_INGEST_TTL_MS, QUOTA_RESET_GRACE_MS } from '../lib/usage/quota-cache';
import {
  mergeCodexObservation, mergeQuotaObservation, normalizeQuotaWindow, parseClaudeRateLimitInfo,
  parseCodexAppServerRateLimits, plausibleResetAt, quotaResetTimes, QUOTA_RESET_SLACK_SECONDS,
} from '../lib/usage/quota-windows';
import { implausibleReset } from '../components/usage/quota-format';
import { publishLiveQuotaObservation, registerLiveQuotaSink } from '../lib/usage/live-quota-ingest';
import { createQuotaPoller } from '../lib/usage/quota-poller';
import type { UsageQuotaSnapshot } from '../lib/usage/types';

const nowSeconds = Math.floor(Date.now() / 1000);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// --- Claude CLI rate_limit_event (sample captured from claude 2026-11-06) ---
const claude = parseClaudeRateLimitInfo({
  status: 'allowed_warning', resetsAt: nowSeconds + 7000, rateLimitType: 'seven_day', utilization: 0.81,
  unifiedWindows: {
    five_hour: { utilization: 0.49, resetsAt: nowSeconds + 3000 },
    seven_day: { utilization: 0.81, resetsAt: nowSeconds + 7000 },
  },
});
assert.deepEqual(claude?.primary, { usedPercent: 49, windowMinutes: 300, resetsAt: nowSeconds + 3000 });
assert.deepEqual(claude?.secondary, { usedPercent: 81, windowMinutes: 10080, resetsAt: nowSeconds + 7000 });
const legacy = parseClaudeRateLimitInfo({ rateLimitType: 'five_hour', utilization: 0.2, resetsAt: nowSeconds + 60 });
assert.deepEqual(legacy?.primary, { usedPercent: 20, windowMinutes: 300, resetsAt: nowSeconds + 60 }, 'An older CLI reports only the named window');
assert.equal(legacy?.secondary, undefined);
assert.equal(parseClaudeRateLimitInfo({ status: 'allowed' }), null, 'No measured window is no observation');
assert.equal(parseClaudeRateLimitInfo({ rateLimitType: 'five_hour', utilization: 49, resetsAt: nowSeconds }), null, 'A percent-scaled value is rejected, not read as 4900%');

type ClaudeObservation = NonNullable<ReturnType<typeof parseClaudeRateLimitInfo>>;
const older: ClaudeObservation = { provider: 'claude', timestamp: new Date(Date.now() - 1000).toISOString(), planType: 'max',
  primary: { usedPercent: 10, windowMinutes: 300, resetsAt: nowSeconds + 100 },
  secondary: { usedPercent: 70, windowMinutes: 10080, resetsAt: nowSeconds + 9000 } };
const mergedClaude = mergeQuotaObservation(older, legacy!);
assert.equal(mergedClaude.primary?.usedPercent, 20, 'The new window wins');
assert.equal(mergedClaude.secondary?.usedPercent, 70, 'An omitted window that has not reset is kept');
assert.equal(mergedClaude.planType, 'max', 'Account metadata survives a header-only observation');
assert.equal(mergeQuotaObservation(legacy!, older), legacy, 'An older observation never replaces a newer one');
const expiredSecondary: ClaudeObservation = { ...older, secondary: { usedPercent: 70, windowMinutes: 10080, resetsAt: nowSeconds - 5 } };
assert.equal(mergeQuotaObservation(expiredSecondary, legacy!).secondary, undefined, 'A window past its reset is not carried forward');

// --- Codex app-server account/rateLimits/read (shape from codex-cli 0.166.0) ---
const window = (usedPercent: number, windowDurationMins: number, resetsAt: number) => ({ usedPercent, windowDurationMins, resetsAt });
const codex = parseCodexAppServerRateLimits({
  rateLimits: { limitId: 'codex', limitName: null, primary: window(4, 300, nowSeconds + 4000), secondary: window(7, 10080, nowSeconds + 50000), planType: 'plus' },
  rateLimitsByLimitId: {
    codex: { limitId: 'codex', limitName: null, primary: window(4, 300, nowSeconds + 4000), secondary: window(7, 10080, nowSeconds + 50000), planType: 'plus' },
    codex_bengalfox: { limitId: 'codex_bengalfox', limitName: 'GPT-5.3-Codex-Spark', primary: window(30, 300, nowSeconds + 200), secondary: null, planType: 'plus' },
  },
});
assert.equal(codex?.planType, 'plus');
assert.deepEqual(codex?.primary, { usedPercent: 4, windowMinutes: 300, resetsAt: nowSeconds + 4000 });
assert.equal(codex?.additionalLimits?.[0]?.limitId, 'codex_bengalfox');
assert.equal(codex?.additionalLimits?.[0]?.primary?.usedPercent, 30);
assert.deepEqual(quotaResetTimes(codex!).sort(), [nowSeconds + 200, nowSeconds + 4000, nowSeconds + 50000].sort());
assert.equal(parseCodexAppServerRateLimits({ rateLimits: { primary: null, secondary: null } }), null);

// Sparse account/rateLimits/updated: one window of one bucket; the rest is kept.
const sparse = parseCodexAppServerRateLimits({ rateLimits: { limitId: 'codex', primary: window(9, 300, nowSeconds + 4000), secondary: null, planType: null } }, Date.now() + 10);
const mergedCodex = mergeCodexObservation(codex, sparse!);
assert.equal(mergedCodex.primary?.usedPercent, 9);
assert.equal(mergedCodex.secondary?.usedPercent, 7, 'A window the sparse update omits keeps its value');
assert.equal(mergedCodex.planType, 'plus', 'A null planType in a rolling update does not clear it');
assert.equal(mergedCodex.additionalLimits?.[0]?.primary?.usedPercent, 30, 'Other buckets are untouched');
const sparkOnly = parseCodexAppServerRateLimits({ rateLimits: { limitId: 'codex_bengalfox', limitName: 'GPT-5.3-Codex-Spark', primary: window(60, 300, nowSeconds + 200) } }, Date.now() + 20);
const mergedSpark = mergeCodexObservation(mergedCodex, sparkOnly!);
assert.equal(mergedSpark.primary?.usedPercent, 9, 'A Spark-only update never blanks the main Codex bucket');
assert.equal(mergedSpark.additionalLimits?.find((bucket) => bucket.limitId === 'codex_bengalfox')?.primary?.usedPercent, 60);

// --- Reset-aware cache expiry and ingest ---
assert.equal(earliestFutureResetMs([nowSeconds - 10, 0, nowSeconds + 30, nowSeconds + 5], nowSeconds * 1000), (nowSeconds + 5) * 1000);
assert.equal(earliestFutureResetMs([nowSeconds - 10], nowSeconds * 1000), null, 'A past reset never pins the cache to now');

type Snap = Omit<UsageQuotaSnapshot, 'provider'> & { provider: 'claude' };
const snap = (used: number, resetsAt: number, at = Date.now()): Snap => ({ provider: 'claude', timestamp: new Date(at).toISOString(),
  primary: { usedPercent: used, windowMinutes: 300, resetsAt } });
{
  let reads = 0;
  const resetInMs = 600;
  const resetsAt = (Date.now() + resetInMs) / 1000;
  const loader = createQuotaLoader<Snap>(async () => { reads++; return snap(reads === 1 ? 95 : 0, reads === 1 ? resetsAt : nowSeconds + 18000); }, 30_000, 'test', { resetTimes: quotaResetTimes });
  assert.equal((await loader())?.primary?.usedPercent, 95);
  assert.equal((await loader())?.primary?.usedPercent, 95, 'Cached before the reset');
  assert.equal(reads, 1);
  await sleep(resetInMs + QUOTA_RESET_GRACE_MS + 100);
  assert.equal((await loader())?.primary?.usedPercent, 0, 'The cache expires at the reported reset, not after the 30s TTL');
  assert.equal(reads, 2);
}
{
  let reads = 0;
  const loader = createQuotaLoader<Snap>(async () => { reads++; return snap(40, nowSeconds + 3600); }, 30_000, 'test', {
    resetTimes: quotaResetTimes, merge: (previous, next) => mergeQuotaObservation(previous, next),
  });
  await loader();
  loader.ingest(snap(55, nowSeconds + 3600));
  assert.equal((await loader())?.primary?.usedPercent, 55, 'An ingested observation is served from cache');
  assert.equal(reads, 1, 'Ingest needs no provider request');
  assert.equal(loader.lastKnown()?.primary?.usedPercent, 55);
  // The pushed value predates its own call's usage: after a short TTL the next read fetches.
  await sleep(QUOTA_INGEST_TTL_MS + 100);
  assert.equal((await loader())?.primary?.usedPercent, 40, 'A pushed observation is not served past the ingest TTL');
  assert.equal(reads, 2);

  // A turn pushes a newer value while a slower request is in flight: the push wins.
  let release!: (value: Snap) => void;
  const slow = createQuotaLoader<Snap>(() => new Promise<Snap>((resolve) => { release = resolve; }), 30_000, 'test', {
    resetTimes: quotaResetTimes, merge: (previous, next) => mergeQuotaObservation(previous, next),
  });
  const inFlight = slow();
  await sleep(5);
  slow.ingest(snap(77, nowSeconds + 3600));
  release(snap(20, nowSeconds + 3600, Date.now() - 1000));
  assert.equal((await inFlight)?.primary?.usedPercent, 77, 'A response older than an ingested push does not overwrite it');

  // A failing request does not erase an observation pushed during it.
  const failing = createQuotaLoader<Snap>(async () => { await sleep(5); return null; }, 30_000, 'test');
  const failingRead = failing();
  failing.ingest(snap(33, nowSeconds + 3600));
  await failingRead;
  assert.equal(failing.lastKnown()?.primary?.usedPercent, 33);
}

// --- Ingest bridge: observations published before a sink registers are applied once ---
{
  const seen: number[] = [];
  publishLiveQuotaObservation('codex', { ...codex!, provider: 'codex' });
  registerLiveQuotaSink('codex', (value) => seen.push(value.primary?.usedPercent ?? -1));
  publishLiveQuotaObservation('codex', null);
  publishLiveQuotaObservation('codex', { ...sparse!, provider: 'codex' });
  assert.deepEqual(seen, [4, 9]);
  registerLiveQuotaSink('codex', () => { throw new Error('sink failure'); });
  publishLiveQuotaObservation('codex', { ...sparse!, provider: 'codex' }); // logged, never thrown
}

// --- Composer poller re-reads just after a window reset ---
{
  let loads = 0;
  const resetsAt = (Date.now() + 300) / 1000;
  const poller = createQuotaPoller(async () => {
    loads++;
    return { provider: 'claude', quota: { asOf: new Date().toISOString(),
      primary: { usedPercent: 99, windowMinutes: 300, resetsAt: loads === 1 ? resetsAt : nowSeconds + 18000 } } };
  }, 60_000);
  const unsubscribe = poller.subscribe(() => {});
  await sleep(50);
  assert.equal(loads, 1);
  await sleep(300 + QUOTA_RESET_GRACE_MS + 700);
  assert.equal(loads, 2, 'The poller re-reads after the reset instead of waiting a full interval');
  unsubscribe();
}

// --- A reset can never lie further away than the window is long ---
{
  const at = nowSeconds * 1000;
  assert.equal(plausibleResetAt(nowSeconds + 5 * 3600, 300, at), nowSeconds + 5 * 3600, 'A full 5h window is plausible');
  assert.equal(plausibleResetAt(nowSeconds + 5 * 3600 + QUOTA_RESET_SLACK_SECONDS, 300, at), nowSeconds + 5 * 3600 + QUOTA_RESET_SLACK_SECONDS, 'Slack absorbs clock skew/rounding');
  assert.equal(plausibleResetAt(nowSeconds + 3 * 86400, 300, at), 0, 'A 5h window resetting in 3 days is rejected');
  assert.equal(plausibleResetAt(nowSeconds + 3 * 86400, 10080, at), nowSeconds + 3 * 86400, 'The same reset is fine for a weekly window');
  assert.equal(plausibleResetAt(0, 300, at), 0);
  // Every live parser applies it, so a swapped/corrupt reset never reaches a route.
  assert.equal(normalizeQuotaWindow({ used_percent: 8, limit_window_seconds: 18000, reset_at: nowSeconds + 3 * 86400 }, undefined, at)?.resetsAt, 0);
  assert.equal(normalizeQuotaWindow({ used_percent: 8, limit_window_seconds: 18000, reset_at: nowSeconds + 3 * 86400 }, undefined, at)?.usedPercent, 8, 'Usage survives a rejected reset');
  assert.equal(parseCodexAppServerRateLimits({ rateLimits: { limitId: 'codex', primary: window(8, 300, nowSeconds + 3 * 86400), secondary: window(32, 10080, nowSeconds + 3600) } }, at)?.primary?.resetsAt, 0);
  assert.equal(parseClaudeRateLimitInfo({ unifiedWindows: { five_hour: { utilization: 0.1, resetsAt: nowSeconds + 3 * 86400 } } }, at)?.primary?.resetsAt, 0);
  // The renderer checks the countdown against its own clock (catches a stale clock too).
  const fiveHour = { usedPercent: 8, windowMinutes: 300, resetsAt: nowSeconds + 2 * 3600 };
  assert.equal(implausibleReset(fiveHour, at), false);
  assert.equal(implausibleReset(fiveHour, at - 3 * 86400 * 1000), true, 'A clock three days old makes a 5h countdown impossible');
}

console.log('Live quota freshness passed: reset-aware expiry, Claude rate_limit_event, Codex app-server limits, sparse merges, ingest bridge, poller reset re-read and implausible-reset rejection.');
