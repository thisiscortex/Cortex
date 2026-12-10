import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchAntigravityQuota, parseAntigravityQuota } from '../lib/usage/antigravity-quota';
import type { UsageScanIndex } from '../lib/usage/types';

const now = Date.parse('2026-10-06T03:57:12Z');
// Real resets lie within each window's length from the observation (5h → +5h, weekly → +7d).
const window = (window: string, fraction: unknown) => ({ window, remaining_fraction: fraction,
  reset_time: window === '5h' ? '2026-10-06T08:57:12Z' : '2026-10-13T03:57:12Z' });
const native = (groups: unknown[]) => ({ status: 'SUCCESS', conversation_id: '', num_turns: 0, command: { name: 'usage', data: { groups } } });
const fixture = native([
  { name: 'Gemini Models', buckets: [window('weekly', 0.87), window('5h', 1)] },
  { name: 'Claude and GPT models', buckets: [window('weekly', 0), window('5h', 0.3)] },
]);
const parsed = parseAntigravityQuota(fixture, now)!;
assert.equal(parsed.groups.length, 2);
assert.equal(parsed.groups[0].primary?.usedPercent, 0, 'Measured 100% remaining is valid');
assert.equal(parsed.groups[0].secondary?.usedPercent, 13);
assert.equal(parsed.groups[1].secondary?.usedPercent, 100, 'Measured 0% remaining is exhausted');
assert.equal(parsed.groups[1].primary?.usedPercent, 70);
assert.equal(parsed.groups[0].primary?.resetsAt, Date.parse('2026-10-06T08:57:12Z') / 1000);
assert.equal(parsed.groups[0].secondary?.resetsAt, Date.parse('2026-10-13T03:57:12Z') / 1000);
const impossible = parseAntigravityQuota(native([{ name: 'Gemini Models', buckets: [
  { window: '5h', remaining_fraction: 0.5, reset_time: '2026-10-12T03:57:12Z' }] }]), now)!;
assert.equal(impossible.groups[0].primary?.resetsAt, 0, 'A 5h window reporting a reset days away is shown as unknown, not as days');
assert.equal(impossible.groups[0].primary?.usedPercent, 50, 'The measured usage is kept');
for (const bad of [null, '1', NaN, -0.1, 1.1, undefined]) {
  assert.equal(parseAntigravityQuota(native([{ name: 'Missing measurement', buckets: [window('5h', bad)] }])), null);
}
for (const bad of ['constructor', '__proto__', 'unknown']) {
  assert.equal(parseAntigravityQuota(native([{ name: 'Unknown duration', buckets: [window(bad, 1)] }])), null);
}
assert.equal(parseAntigravityQuota({ ...fixture, num_turns: 1 }), null);
assert.equal(parseAntigravityQuota({ ...fixture, conversation_id: 'model-session' }), null);
assert.equal(parseAntigravityQuota({ ...fixture, status: 'ERROR' }), null);
assert.equal(parseAntigravityQuota({ ...fixture, command: { name: 'prompt', data: fixture.command.data } }), null);
assert.equal(parseAntigravityQuota(native([{ name: 'Ambiguous', buckets: [window('5h', 0), window('5h', 1)] }])), null);
const weeklyOnly = parseAntigravityQuota(native([{ name: 'Weekly only', buckets: [window('weekly', 0.4)] }]))!;
assert.equal(weeklyOnly.groups[0].primary, undefined);
assert.equal(weeklyOnly.groups[0].secondary?.windowMinutes, 10080);
const unknownReset = parseAntigravityQuota(native([{ name: 'No reset', buckets: [{ ...window('5h', 0.5), reset_time: 'bad' }] }]))!;
assert.equal(unknownReset.groups[0].primary?.resetsAt, 0);

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-agy-quota-test-'));
const previousBin = process.env.AGY_BIN;
const warnings: string[] = [];
const warn = console.warn;
try {
  const modeFile = path.join(scratch, 'mode');
  const callsFile = path.join(scratch, 'calls.jsonl');
  const binary = path.join(scratch, 'agy');
  fs.writeFileSync(binary, `#!/usr/bin/env node
const fs = require('fs');
fs.appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify({args:process.argv.slice(2), cwd:process.cwd(), updates:process.env.AGY_CLI_DISABLE_AUTO_UPDATE})+'\\n');
const mode=fs.readFileSync(${JSON.stringify(modeFile)},'utf8');
if(mode==='hang') setTimeout(()=>{},60000);
else if(mode==='failure') { console.error('private-fixture-token'); process.exit(1); }
else if(mode==='invalid') console.log('private-fixture-token');
else console.log(${JSON.stringify(JSON.stringify(fixture))});
`, { mode: 0o700 });
  process.env.AGY_BIN = binary;
  console.warn = (...args) => { warnings.push(args.map(String).join(' ')); };
  const calls = () => fs.readFileSync(callsFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const mode = (value: string) => fs.writeFileSync(modeFile, value);
  mode('success');
  assert.equal((await fetchAntigravityQuota()).groups.length, 2);
  assert.deepEqual(calls()[0].args, ['-p', '/usage', '--output-format', 'json', '--print-timeout', '5s']);
  assert.equal(fs.realpathSync(calls()[0].cwd), fs.realpathSync(os.tmpdir()));
  assert.equal(calls()[0].updates, 'true');
  const { buildUsageQuota } = await import('../lib/usage/quota');
  const index: UsageScanIndex = { scannedAt: new Date(now).toISOString(), files: {} };
  mode('failure');
  const fallback = (await buildUsageQuota(index, { provider: 'antigravity', refresh: true })).antigravity!;
  assert.ok('unavailable' in fallback, 'A failed read never falls back to local token estimates');
  assert.ok(!('primary' in fallback) && !('estimate' in fallback), 'No rolling/estimate windows are produced');
  assert.match(fallback.reason, /Could not read Antigravity/);
  mode('success');
  const before = calls().length;
  const snapshots = await Promise.all(Array.from({ length: 4 }, () => buildUsageQuota(index, { provider: 'antigravity', refresh: true })));
  assert.equal(calls().length - before, 1, 'Concurrent routes share one native quota command');
  const live = snapshots[0].antigravity!;
  assert.ok(!('unavailable' in live));
  assert.equal(live.source, 'live');
  assert.equal(live.additionalLimits?.length, 2);
  assert.equal(live.stale, false);
  mode('invalid');
  const stale = (await buildUsageQuota(index, { provider: 'antigravity', refresh: true })).antigravity!;
  assert.ok(!('unavailable' in stale));
  assert.equal(stale.stale, true);
  assert.equal(stale.asOf, live.asOf, 'Failed read keeps the original observation time');
  assert.deepEqual(stale.additionalLimits, live.additionalLimits);
  assert.ok(!warnings.join('\n').includes('private-fixture-token'));
  mode('hang');
  const started = Date.now();
  await assert.rejects(fetchAntigravityQuota(), /Could not read Antigravity/);
  assert.ok(Date.now() - started < 11_000, 'Native quota command has a bounded deadline');
  console.log('Antigravity quota verified: native groups, zero-turn command, missing/zero data, coalescing, stale recovery, timeout and private errors.');
} finally {
  console.warn = warn;
  if (previousBin == null) delete process.env.AGY_BIN; else process.env.AGY_BIN = previousBin;
  fs.rmSync(scratch, { recursive: true, force: true });
}
