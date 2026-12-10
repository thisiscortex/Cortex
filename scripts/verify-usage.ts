import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { eventCostUsd, eventCostUsdExact, priceForModel } from '../lib/usage/pricing';
import { FALLBACK_AGENT_MODEL_OPTIONS, normalizeAgentModel } from '../lib/agent-config';
import { buildUsageSummary, allUsageEvents } from '../lib/usage/aggregate';
import { parseCodexUsageFile, parseMetaUsageFile } from '../lib/usage/codex-scanner';
import { parseClaudeUsageFile } from '../lib/usage/claude-scanner';
import { normalizeQuotaWindow, parseCodexLiveQuota, parseCodexTranscriptQuota, mergeCodexQuotas, quotaWindowLabel } from '../lib/usage/quota-windows';
import { createQuotaLoader } from '../lib/usage/quota-cache';
import { readUsageLines } from '../lib/usage/read-lines';
import type { UsageTokenBuckets, UsageScanIndex } from '../lib/usage/types';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-usage-'));
const tokens = (input = 0, output = 0, cacheRead = 0, cacheWrite5m = 0, cacheWrite1h = 0): UsageTokenBuckets =>
  ({ input, output, cacheRead, cacheWrite5m, cacheWrite1h });
const now = Date.parse('2026-09-10T12:00:00Z');
const timestamp = new Date(now).toISOString();
const liveWindow = (used: number, minutes: number) => ({ used_percent: used, limit_window_seconds: minutes * 60, reset_at: now / 1000 + 3600 });

try {
  for (const model of [
    'gemini-3.8-flash', 'Gemini 3.8 Flash (Medium)', 'Gemini 3.8 Flash (High)',
    'gemini-3.7-flash', 'Gemini 3.7 Flash (High)',
    'gemini-3.6-flash', 'Gemini 3.6 Flash (Medium)',
  ]) {
    assert.deepEqual(priceForModel(model), { input: 0.75, output: 3.75, cacheRead: 0.075, cacheWrite5m: 0, cacheWrite1h: 0 });
    assert.equal(eventCostUsd(model, tokens(1000, 1000, 1000)), 0.004575);
  }
  assert.deepEqual(priceForModel('Gemini 3.5 Flash (Medium)'), { input: 1.5, output: 9, cacheRead: 0.15, cacheWrite5m: 0, cacheWrite1h: 0 });
  assert.equal(priceForModel('unknown-antigravity-model'), null);
  assert.deepEqual(priceForModel('gpt-6-astra'), { input: 10, output: 50, cacheRead: 1, cacheWrite5m: 12.5, cacheWrite1h: 12.5 });
  assert.equal(eventCostUsd('gpt-6-astra', tokens(10_000, 1_000, 20_000, 5_000)), 0.2325);
  assert.equal(priceForModel('gpt-6-astra-2026-09-03', tokens(72_000, 0, 200_000))?.input, 10);
  assert.equal(priceForModel('gpt-6-astra', tokens(72_001, 0, 200_000))?.input, 20);
  assert.equal(priceForModel('gpt-6-astra', tokens(0, 0, 0, 272_001))?.output, 75);
  assert.deepEqual(priceForModel('gpt-6-sol'), { input: 2, output: 10, cacheRead: 0.2, cacheWrite5m: 2.5, cacheWrite1h: 2.5 });
  assert.deepEqual(priceForModel('gpt-6-luna'), { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite5m: 0.125, cacheWrite1h: 0.125 });
  assert.deepEqual(priceForModel('gpt-6-sol', tokens(72_001, 0, 200_000)), { input: 4, output: 15, cacheRead: 0.4, cacheWrite5m: 5, cacheWrite1h: 5 });
  assert.deepEqual(priceForModel('gpt-6-luna', tokens(0, 0, 0, 272_001)), { input: 0.2, output: 0.75, cacheRead: 0.02, cacheWrite5m: 0.25, cacheWrite1h: 0.25 });
  assert.equal(eventCostUsd('gpt-6-sol', tokens(1000, 1000, 1000, 1000)), 0.0147);
  assert.equal(eventCostUsd('gpt-6-luna', tokens(1000, 1000, 1000, 1000)), 0.000735);
  assert.deepEqual(priceForModel('gpt-6.1-sol'), { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 5 });
  assert.deepEqual(priceForModel('gpt-6.1-sol-2026-09-29'), { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 5 });
  assert.equal(priceForModel('gpt-6.1-sol', tokens(72_000, 0, 200_000))?.input, 2);
  assert.deepEqual(priceForModel('gpt-6.1-sol', tokens(72_001, 0, 200_000)), { input: 4, output: 15, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 10 });
  assert.equal(eventCostUsd('gpt-6.1-sol', tokens(1_000_000, 1_000_000, 1_000_000, 1_000_000, 1_000_000)), 34.2);
  assert.deepEqual(priceForModel('gpt-6.2-sol'), { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 5 });
  assert.deepEqual(priceForModel('gpt-6.2-sol-2026-11-17'), { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 5 });
  assert.deepEqual(priceForModel('gpt-6.2-sol', tokens(72_001, 0, 200_000)), { input: 4, output: 15, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 10 });
  assert.equal(eventCostUsd('gpt-6.2-sol', tokens(1_000_000, 1_000_000, 1_000_000, 1_000_000, 1_000_000)), 34.2);
  assert.deepEqual(priceForModel('Gemini 4 Argon (Medium)'), { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 0, cacheWrite1h: 0 });
  assert.deepEqual(priceForModel('gemini-4-argon-medium'), { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 0, cacheWrite1h: 0 });
  assert.equal(priceForModel('gemini-4-argonaut'), null, 'A longer unknown model must not inherit a prefix price');
  assert.equal(priceForModel('gpt-6.1-solar'), null, 'A longer unknown model must not inherit a prefix price');
  assert.deepEqual(priceForModel('claude-opus-5-5'), { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 });
  assert.equal(priceForModel('claude-opus-5.5')?.cacheRead, 0.2);
  assert.equal(eventCostUsd('claude-opus-5-5', tokens(1e6, 1e6, 1e6, 1e6, 1e6)), 37.2);
  assert.equal(FALLBACK_AGENT_MODEL_OPTIONS.claude.find((model) => model.value === 'claude-opus-5-5')?.contextWindow, 1_000_000);
  assert.equal(normalizeAgentModel('claude', 'claude-opus-5-5'), 'claude-opus-5-5');
  assert.equal(priceForModel('claude-opus-5')?.output, 25);
  assert.equal(eventCostUsd('claude-opus-5', tokens(1e6, 1e6, 1e6, 1e6, 1e6)), 46.75);
  for (const model of ['claude-fable-5-1', 'claude-fable-5.1', 'claude-mythos-5-1-20260901']) {
    assert.equal(priceForModel(model)?.cacheRead, 0.25);
    assert.equal(eventCostUsd(model, tokens(1e6, 1e6, 1e6, 1e6, 1e6)), 92.75);
  }
  assert.equal(priceForModel('claude-fable-5')?.cacheRead, 1);
  assert.equal(priceForModel('claude-sonnet-5')?.input, 2, 'Sonnet launch price is now permanent');
  const haiku55Short = { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite5m: 0.125, cacheWrite1h: 0.2 };
  const haiku55Long = { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite5m: 0.625, cacheWrite1h: 1 };
  assert.deepEqual(priceForModel('claude-haiku-5-5', tokens(25_000, 0, 25_000, 25_000, 25_000)), haiku55Short);
  assert.deepEqual(priceForModel('claude-haiku-5.5', tokens(25_001, 0, 25_000, 25_000, 25_000)), haiku55Long);
  assert.deepEqual(priceForModel('claude-haiku-5-5-20261012', tokens(1)), haiku55Short);
  assert.equal(eventCostUsd('claude-haiku-5-5', tokens(10_000, 10_000, 10_000, 10_000, 10_000)), 0.00935);
  assert.equal(eventCostUsdExact('claude-haiku-5-5', tokens(1))?.toFixed(), '0.0000001');
  assert.deepEqual(priceForModel('gpt-5.6-sol'), { input: 4, output: 20, cacheRead: 0.4, cacheWrite5m: 5, cacheWrite1h: 5 });
  assert.deepEqual(priceForModel('gpt-5.6-terra'), { input: 2, output: 12, cacheRead: 0.2, cacheWrite5m: 2.5, cacheWrite1h: 2.5 });
  assert.deepEqual(priceForModel('gpt-5.6-luna'), { input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite5m: 0.25, cacheWrite1h: 0.25 });
  assert.equal(priceForModel('gpt-5.6', tokens(0, 0, 272_001))?.output, 30);
  assert.equal(priceForModel('gpt-5.6-luna', tokens(0, 0, 0, 272_001))?.cacheWrite5m, 0.5);
  assert.equal(FALLBACK_AGENT_MODEL_OPTIONS.codex.find((model) => model.value === 'gpt-5.6-sol')?.contextWindow, 272_000);
  assert.equal(priceForModel('unreleased-model'), null);

  const plus = parseCodexLiveQuota({ plan_type: 'plus', rate_limit: {
    primary_window: liveWindow(20, 300), secondary_window: liveWindow(40, 10080),
  } }, now)!;
  assert.deepEqual([plus.primary, plus.secondary].map((w) => quotaWindowLabel(w!.windowMinutes)), ['5h', 'week']);
  for (const plan of ['pro', 'pro_5x', 'pro_20x']) {
    const pro = parseCodexLiveQuota({ plan_type: plan, rate_limit: { primary_window: liveWindow(74, 10080), secondary_window: null },
      additional_rate_limits: [{ metered_feature: 'codex_bengalfox', limit_name: 'GPT-5.3-Codex-Spark', rate_limit: {
        primary_window: liveWindow(0, 300), secondary_window: liveWindow(25, 10080),
      } }],
    }, now)!;
    assert.equal(pro.secondary, undefined);
    assert.equal(quotaWindowLabel(pro.primary!.windowMinutes), 'week');
    assert.equal(100 - pro.primary!.usedPercent, 26);
    assert.deepEqual(pro.additionalLimits?.map((b) => [b.primary!.windowMinutes, b.secondary!.windowMinutes, b.primary!.usedPercent, b.secondary!.usedPercent]), [[300, 10080, 0, 25]]);
  }
  assert.equal(normalizeQuotaWindow({ used_percent: null, limit_window_seconds: 18000 }), undefined);
  assert.equal(normalizeQuotaWindow({ used_percent: 'bad', window_minutes: 300 }), undefined);
  assert.equal(normalizeQuotaWindow({ remaining_percent: 0, window_minutes: 300 })?.usedPercent, 100);
  assert.equal(normalizeQuotaWindow({ used_percent: 0, window_minutes: 300 })?.resetsAt, 0, 'No invented reset timestamp');
  assert.equal(normalizeQuotaWindow({ used_percent: 101, window_minutes: 300 })?.usedPercent, 100);
  assert.equal(parseCodexLiveQuota({ rate_limit: { primary_window: null } }), null);

  const mainQuota = parseCodexTranscriptQuota({ limit_id: 'codex', plan_type: 'pro', primary: { used_percent: 74, window_minutes: 10080 } }, timestamp)!;
  const sparkQuota = parseCodexTranscriptQuota({ limit_id: 'codex_bengalfox', limit_name: 'Spark', primary: { used_percent: 25, window_minutes: 300 } }, timestamp)!;
  const merged = mergeCodexQuotas([mainQuota, sparkQuota, { ...mainQuota, timestamp: '2025-01-01', primary: { usedPercent: 1, windowMinutes: 300, resetsAt: 0 } }])!;
  assert.equal(merged.primary?.usedPercent, 74);
  assert.equal(merged.additionalLimits?.[0].primary?.usedPercent, 25);
  assert.equal(mergeCodexQuotas([sparkQuota])?.primary, undefined, 'Spark cannot masquerade as general quota');

  const usage = { input_tokens: 1000, cached_input_tokens: 600, cache_write_input_tokens: 100, output_tokens: 100, total_tokens: 1100 };
  const event = { type: 'event_msg', timestamp, payload: { type: 'token_count', info: { last_token_usage: usage, total_token_usage: usage }, rate_limits: { limit_id: 'codex', primary: { used_percent: 74, window_minutes: 10080 } } } };
  const rollout = [
    { type: 'session_meta', payload: { id: 'fixture', cwd: dir } },
    { type: 'turn_context', payload: { model: 'gpt-6-astra' } },
    event, event,
    { ...event, payload: { ...event.payload, info: null, rate_limits: { limit_id: 'codex_bengalfox', limit_name: 'Spark', primary: { used_percent: 25, window_minutes: 300 } } } },
  ];
  const file = path.join(dir, 'rollout-fixture.jsonl');
  fs.writeFileSync(file, rollout.map((e) => JSON.stringify(e)).join('\r\n') + '\n{"unfinished":');
  const parsed = await parseCodexUsageFile(file, fs.statSync(file));
  assert.equal(parsed.events.length, 1, 'Consecutive token_count duplicates and incomplete trailing JSON are ignored');
  assert.deepEqual(parsed.events[0].tokens, tokens(300, 100, 600, 100));
  assert.equal(parsed.quota?.primary?.windowMinutes, 10080);
  assert.equal(parsed.quota?.additionalLimits?.length, 1);
  assert.equal((await parseMetaUsageFile(file, fs.statSync(file))).quota, undefined);
  const claudeFile = path.join(dir, 'claude.jsonl');
  const claudeEvent = { type: 'assistant', timestamp, cwd: dir, sessionId: 'claude', requestId: 'request',
    message: { id: 'message', model: 'claude-opus-5', usage: { input_tokens: 300, output_tokens: 100, cache_read_input_tokens: 600, cache_creation_input_tokens: 100 } } };
  fs.writeFileSync(claudeFile, [claudeEvent, claudeEvent].map((e) => JSON.stringify(e)).join('\n'));
  const claude = await parseClaudeUsageFile(claudeFile, fs.statSync(claudeFile));
  assert.equal(claude.events.length, 1);
  assert.deepEqual(claude.events[0].tokens, tokens(300, 100, 600, 100));

  const index: UsageScanIndex = { scannedAt: timestamp, files: { rollout: parsed, claude, copy: claude } };
  assert.equal(allUsageEvents(index).length, 2, 'Claude duplicates across files are deduplicated');
  const summary = buildUsageSummary(index, { from: '2026-09-10', to: '2026-09-10' });
  assert.equal(summary.totals.tokens.total, 2200);
  assert.equal(summary.totals.unpricedTokens, 0);
  assert.ok(Math.abs(summary.totals.costUsd! - (0.00985 + 0.004925)) < 1e-10);
  assert.strictEqual(buildUsageSummary(index, { from: '2026-09-10', to: '2026-09-10' }), summary);
  const updated = { ...index, files: { ...index.files, new: { ...parsed, events: [{ ...parsed.events[0], model: 'unknown', sessionId: 'new' }] } } };
  assert.equal(buildUsageSummary(updated, { from: '2026-09-10', to: '2026-09-10' }).totals.unpricedTokens, 1100);
  const precisionIndex: UsageScanIndex = { scannedAt: timestamp, files: { precision: { ...parsed, events: [
    { ...parsed.events[0], model: 'gpt-6.1-sol', sessionId: 'precision-a', tokens: tokens(50_000) },
    { ...parsed.events[0], model: 'gpt-6.1-sol', sessionId: 'precision-b', tokens: tokens(100_000) },
    { ...parsed.events[0], model: 'unknown-codex-model', sessionId: 'precision-unknown', tokens: tokens(7) },
  ] } } };
  const precisionSummary = buildUsageSummary(precisionIndex, { from: '2026-09-10', to: '2026-09-10' });
  assert.equal(precisionSummary.totals.costUsd, 0.3, 'BigNumber aggregation must not emit a binary decimal tail');
  assert.equal(precisionSummary.totals.unpricedTokens, 7, 'Unknown models remain unpriced');

  let requests = 0;
  let release!: (value: number) => void;
  const cached = createQuotaLoader(() => { requests++; return new Promise<number>((resolve) => { release = resolve; }); });
  const first = cached();
  const concurrent = cached({ refresh: true });
  assert.equal(requests, 1);
  release(42);
  assert.deepEqual(await Promise.all([first, concurrent, cached()]), [42, 42, 42]);
  assert.equal(requests, 1);
  let failures = 0;
  const failed = createQuotaLoader(async () => { failures++; throw new Error('offline'); });
  assert.equal(await failed(), null);
  assert.equal(await failed(), null);
  assert.equal(failures, 1, 'Failure TTL prevents retry storms');
  let flaky = 0;
  const lastKnown = createQuotaLoader(async () => { if (++flaky > 1) throw new Error('HTTP 429'); return { usedPercent: 39 }; });
  assert.equal(lastKnown.lastKnown(), null);
  await lastKnown();
  assert.equal(await lastKnown({ refresh: true }), null, 'A failed read still reports failure');
  assert.deepEqual(lastKnown.lastKnown(), { usedPercent: 39 }, 'The last good snapshot survives a transient failure');

  await assert.rejects(async () => { for await (const _ of readUsageLines(path.join(dir, 'missing'))) { /* empty */ } });
  try {
    execFileSync('zstd', ['--version'], { stdio: 'ignore' });
    const compressed = `${file}.zst`;
    execFileSync('zstd', ['-q', file, '-o', compressed]);
    assert.deepEqual((await parseCodexUsageFile(compressed, fs.statSync(compressed))).events, parsed.events);
    fs.writeFileSync(compressed, 'corrupt zstd');
    await assert.rejects(async () => { for await (const _ of readUsageLines(compressed)) { /* empty */ } });
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    console.log('zstd not installed: compressed fixture skipped');
  }
  console.log('Usage pricing, quota windows/buckets, cache coalescing, streaming scanners and aggregation passed.');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
