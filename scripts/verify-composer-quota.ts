import assert from 'node:assert/strict';
import { createTranslator } from 'next-intl';
import { createQuotaPoller } from '../lib/usage/quota-poller';
import { composerQuotaHidden, composerQuotaPending, composerQuotaProvider, lowComposerQuota, quotaRemaining, selectComposerQuota } from '../components/composer-quota/quota-model';
import { QUOTA_ALTERNATIVE_PROVIDERS } from '../components/composer-quota/alternative-providers';
import type { LiveQuotaResponse } from '../lib/usage/live-quota-types';
import en from '../messages/en.json';
import vi from '../messages/vi.json';
import fr from '../messages/fr.json';

const original = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, now: Date.now };
let clock = 1_000_000;
let sequence = 0;
const timers = new Map<number, { at: number; run: () => void }>();
globalThis.setTimeout = ((run: () => void, ms = 0) => {
  const id = ++sequence; timers.set(id, { at: clock + ms, run }); return id;
}) as unknown as typeof setTimeout;
globalThis.clearTimeout = ((id: number) => { timers.delete(id); }) as unknown as typeof clearTimeout;
Date.now = () => clock;
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
async function tick(ms: number) {
  const until = clock + ms;
  while (true) {
    const next = [...timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
    if (!next) break;
    clock = next[1].at; timers.delete(next[0]); next[1].run(); await flush();
  }
  clock = until; await flush();
}
const response = (used = 20): LiveQuotaResponse => ({ provider: 'codex', quota: {
  asOf: new Date(clock).toISOString(), primary: { usedPercent: used, windowMinutes: 10080, resetsAt: clock / 1000 + 5000 },
} });

try {
  const requests: { signal: AbortSignal; resolve: (data: LiveQuotaResponse) => void; reject: (error: Error) => void }[] = [];
  const resource = createQuotaPoller((signal) => new Promise((resolve, reject) => { requests.push({ signal, resolve, reject }); }));
  const strictCleanup = resource.subscribe(() => {}); strictCleanup();
  let cleanupA = resource.subscribe(() => {});
  const cleanupB = resource.subscribe(() => {});
  await tick(0);
  assert.equal(requests.length, 1, 'Strict Mode and simultaneous consumers share the first request');
  for (let i = 0; i < 10; i++) resource.refresh();
  await tick(1000);
  assert.equal(requests.length, 1, 'No overlapping requests');
  requests[0].resolve(response()); await flush();
  assert.equal(resource.getSnapshot().quota?.primary?.usedPercent, 20);
  resource.refresh(); await tick(29_999);
  assert.equal(requests.length, 1, 'Refresh respects the successful-read TTL');
  await tick(1); assert.equal(requests.length, 2);
  cleanupA(); assert.equal(requests[1].signal.aborted, false, 'Another visible subscriber retains the request');
  cleanupB(); assert.equal(requests[1].signal.aborted, true);
  assert.equal(timers.size, 0, 'Last unsubscribe clears polling and request timeout');
  cleanupA = resource.subscribe(() => {}); await tick(0);
  requests[2].resolve(response(30)); await flush();
  requests[1].resolve(response(99)); await flush();
  assert.equal(resource.getSnapshot().quota?.primary?.usedPercent, 30, 'Ignored-abort late response cannot overwrite the new read');
  await tick(30_000); requests[3].reject(new Error('offline')); await flush();
  assert.equal(resource.getSnapshot().failed, true);
  assert.equal(resource.getSnapshot().quota?.primary?.usedPercent, 30, 'Network failure preserves visibly stale data');
  await tick(59_999); assert.equal(requests.length, 4, 'Failure polling backs off');
  await tick(1); assert.equal(requests.length, 5);
  requests[4].resolve({ provider: 'codex', quota: null }); await flush();
  assert.equal(resource.getSnapshot().quota, null, 'Unavailable provider limits are not fabricated');
  cleanupA(); assert.equal(timers.size, 0);

  const timeout = createQuotaPoller((signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))));
  const stop = timeout.subscribe(() => {}); await tick(12_000);
  assert.equal(timeout.getSnapshot().failed, true, 'A hung request aborts and becomes a retryable failure');
  stop(); assert.equal(timers.size, 0);
} finally {
  globalThis.setTimeout = original.setTimeout;
  globalThis.clearTimeout = original.clearTimeout;
  Date.now = original.now;
}

const quota = response().quota!;
assert.equal(composerQuotaProvider('codex', 'gpt-6-sol'), 'codex');
assert.equal(composerQuotaProvider('codex', 'chatgpt-web/gpt-6-sol'), null);
assert.equal(composerQuotaProvider('meta', 'muse-spark-1.3'), 'meta');
assert.equal(composerQuotaHidden('meta', 0), true, 'API-key Meta has no account windows, so the footer says nothing');
assert.equal(composerQuotaHidden('meta', 2), false);
assert.equal(composerQuotaHidden('codex', 0), false, 'Codex/Claude keep their loading/unavailable text');
assert.equal(composerQuotaProvider('claude'), null, 'Wait for model/account controls before displaying a bucket');
assert.equal(selectComposerQuota(quota, 'gpt-6-sol').windows[0].windowMinutes, 10080);
assert.equal(selectComposerQuota(quota, 'gpt-5.3-codex-spark').windows.length, 0, 'Missing Spark quota never falls back to general limits');
const spark = { ...quota, additionalLimits: [{ limitId: 'codex_bengalfox', timestamp: quota.asOf, primary: { usedPercent: 100, windowMinutes: 300, resetsAt: 0 } }] };
assert.equal(quotaRemaining(selectComposerQuota(spark, 'gpt-5.3-codex-spark').windows[0]), 0);
assert.equal(quotaRemaining({ usedPercent: -1, windowMinutes: 300, resetsAt: 0 }), 100);
assert.equal(quotaRemaining({ usedPercent: 150, windowMinutes: 300, resetsAt: 0 }), 0);

for (const [locale, messages] of Object.entries({ en, vi, fr })) {
  assert.deepEqual(Object.keys(messages.composerQuota).sort(), Object.keys(en.composerQuota).sort());
  const t = createTranslator({ locale, messages, namespace: 'composerQuota' });
  assert.ok(t('sendHint').includes('Enter') || locale === 'fr');
  assert.ok(t('detailsLabel', { summary: '42%' }).includes('42%'));
  assert.ok(t('resetsIn', { duration: t('daysHours', { days: 2, hours: 3 }) }).includes('2'));
  assert.ok(t('switchAdvice', { provider: 'Codex', percent: '10%', alternatives: 'Claude' }).includes('Claude'));
  assert.ok(t('dismissSwitchAdvice'));
}

const current = Date.now();
const low = { asOf: new Date(current).toISOString(), primary: { usedPercent: 90, windowMinutes: 300, resetsAt: current / 1000 + 1000 } };
const options = { quota: low, model: 'gpt-6-sol', now: current, failed: false, visible: true };
assert.equal(lowComposerQuota(options), 10);
assert.equal(lowComposerQuota({ ...options, quota: { ...low, primary: { ...low.primary, usedPercent: 89 } } }), null);
assert.equal(lowComposerQuota({ ...options, quota: { ...low, secondary: { ...low.primary, usedPercent: 100 } } }), 0);
assert.equal(lowComposerQuota({ ...options, now: current + 90001 }), null);
assert.equal(lowComposerQuota({ ...options, quota: { ...low, primary: { ...low.primary, resetsAt: current / 1000 } } }), null);
assert.equal(lowComposerQuota({ ...options, failed: true }), null);
assert.equal(lowComposerQuota({ ...options, visible: false }), null);
assert.equal(lowComposerQuota({ ...options, quota: null }), null);
assert.equal(lowComposerQuota({ ...options, model: 'gpt-5.3-codex-spark' }), null);
for (const provider of ['claude', 'codex', 'antigravity', 'grok', 'kimi'] as const) {
  assert.equal(QUOTA_ALTERNATIVE_PROVIDERS[provider].ready({ loggedIn: true }), true);
  assert.equal(QUOTA_ALTERNATIVE_PROVIDERS[provider].ready({}), false);
  assert.equal(QUOTA_ALTERNATIVE_PROVIDERS[provider].ready({ loggedIn: 'true' }), false);
  assert.equal(QUOTA_ALTERNATIVE_PROVIDERS[provider].ready({ loggedIn: true, installed: false }), false);
  assert.equal(QUOTA_ALTERNATIVE_PROVIDERS[provider].ready({ loggedIn: true, purchaseRequired: true }), false);
}
assert.equal(QUOTA_ALTERNATIVE_PROVIDERS.meta.ready({ enabled: true, mode: 'subscription', configured: true }), true);
assert.equal(QUOTA_ALTERNATIVE_PROVIDERS.meta.ready({ enabled: true, mode: 'api-key', configured: true }), false);
assert.equal(QUOTA_ALTERNATIVE_PROVIDERS.local.ready({ loggedIn: true }), false);

// Old readings awaiting a read are shown as loading, never as current values.
{
  const t0 = Date.parse('2026-11-09T10:00:00Z');
  const q = { asOf: new Date(t0).toISOString(), primary: { usedPercent: 8, windowMinutes: 300, resetsAt: t0 / 1000 + 7200 } };
  const w = [q.primary];
  const base = { quota: q, windows: w, asOf: q.asOf, failed: false, loading: false };
  assert.equal(composerQuotaPending({ ...base, now: t0 + 10_000, snapshotAt: t0 }), false, 'A fresh reading is shown');
  assert.equal(composerQuotaPending({ ...base, now: t0 + 2 * 86400_000, snapshotAt: t0 }), true, 'A footer shown again days later waits for a read');
  assert.equal(composerQuotaPending({ ...base, now: t0 + 120_000, snapshotAt: t0 + 110_000, loading: true }), true, 'An old reading during a read is loading');
  assert.equal(composerQuotaPending({ ...base, now: t0 + 120_000, snapshotAt: t0 + 110_000 }), false, 'Polls that return the same old observation keep it, marked stale');
  assert.equal(composerQuotaPending({ ...base, now: t0 + 7300_000, snapshotAt: t0 + 7290_000, loading: true }), true, 'A window past its reset waits for the re-read');
  assert.equal(composerQuotaPending({ ...base, now: t0 + 2 * 86400_000, snapshotAt: t0, failed: true }), false, 'A failed read keeps the last measurement');
  assert.equal(composerQuotaPending({ ...base, quota: null, now: t0, snapshotAt: t0 }), false);
}

// Execute the real route without credentials/network or any transcript scan.
const registry = globalThis as typeof globalThis & { __cortexLiveQuotaLoaders?: unknown; __cortexLiveQuotaLoaderVersion?: number };
registry.__cortexLiveQuotaLoaderVersion = 4;
registry.__cortexLiveQuotaLoaders = {
  codex: async () => ({ provider: 'codex', timestamp: quota.asOf, primary: quota.primary }),
  claude: async () => null,
  antigravity: Object.assign(async () => null, { lastKnown: () => null, lastError: () => null }),
};
// Meta reads its access mode from state; keep it off the developer's real state.
process.env.CORTEX_PROJECT_DIR = (await import('node:fs')).mkdtempSync(
  (await import('node:path')).join((await import('node:os')).tmpdir(), 'cortex-composer-quota-'));
const { GET } = await import('../app/api/usage/quota/live/route');
assert.equal((await GET(new Request('http://localhost/api/usage/quota/live?provider=grok'))).status, 400);
assert.deepEqual(await (await GET(new Request('http://localhost/api/usage/quota/live?provider=meta'))).json(), { provider: 'meta', quota: null },
  'API-key Meta answers without starting Muse Code');
const live = await GET(new Request('http://localhost/api/usage/quota/live?provider=codex'));
assert.equal(live.headers.get('cache-control'), 'no-store');
assert.equal((await live.json()).quota.primary.windowMinutes, 10080);
assert.deepEqual(await (await GET(new Request('http://localhost/api/usage/quota/live?provider=claude'))).json(), { provider: 'claude', quota: null });
assert.equal('__cortexUsageScans' in globalThis, false, 'Live composer reads never initialize the transcript scan');
console.log('Composer quota: polling lifecycle, abort fencing, TTL/backoff, model buckets, translations and live route passed.');
