import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-meta-usage-'));

try {
  const { eventCostUsd, priceForModel } = await import('../lib/usage/pricing');
  const { parseMetaUsageFile } = await import('../lib/usage/codex-scanner');

  assert.deepEqual(priceForModel('muse-spark-1.2'), {
    input: 1.25,
    cacheRead: 0.15,
    output: 4.25,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
  });
  assert.deepEqual(priceForModel('muse-spark-1.1'), priceForModel('muse-spark-1.2'));
  assert.deepEqual(priceForModel('muse-spark-1.3'), priceForModel('muse-spark-1.2'));
  assert.deepEqual(priceForModel('muse-spark-1.2-contributor'), {
    input: 0.10,
    cacheRead: 0.002,
    output: 0.20,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
  });
  assert.deepEqual(priceForModel('muse-spark-1.3-contributor'), priceForModel('muse-spark-1.2-contributor'));
  assert.equal(eventCostUsd('muse-spark-1.2-contributor', {
    input: 1_000_000,
    cacheRead: 1_000_000,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
    output: 1_000_000,
  }), 0.302);

  const fixturePath = path.join(fixtureDir, 'rollout-2026-08-12T18-34-19-meta-usage.jsonl');
  fs.writeFileSync(fixturePath, [
    JSON.stringify({ type: 'session_meta', payload: { session_id: 'meta-usage', cwd: fixtureDir } }),
    JSON.stringify({ type: 'turn_context', payload: { model: 'muse-spark-1.1' } }),
    JSON.stringify({
      type: 'event_msg',
      timestamp: '2026-08-12T18:34:27.132Z',
      payload: {
        type: 'token_count',
        info: {
          last_token_usage: {
            input_tokens: 1_000_000,
            cached_input_tokens: 200_000,
            output_tokens: 1_000_000,
            total_tokens: 2_000_000,
          },
        },
      },
    }),
  ].join('\n'));

  const parsed = await parseMetaUsageFile(fixturePath, fs.statSync(fixturePath));
  assert.equal(parsed.provider, 'meta');
  assert.equal(parsed.quota, undefined, 'Meta usage must not be treated as a Codex subscription quota');
  assert.equal(parsed.events.length, 1);
  assert.deepEqual(parsed.events[0], {
    provider: 'meta',
    model: 'muse-spark-1.1',
    timestamp: '2026-08-12T18:34:27.132Z',
    cwd: fixtureDir,
    sessionId: 'meta-usage',
    tokens: {
      input: 800_000,
      cacheRead: 200_000,
      cacheWrite5m: 0,
      cacheWrite1h: 0,
      output: 1_000_000,
    },
  });
  assert.equal(eventCostUsd(parsed.events[0].model, parsed.events[0].tokens), 5.28);

  console.log('Meta Model API pricing and usage scanner verification passed.');
} finally {
  fs.rmSync(fixtureDir, { recursive: true, force: true });
}
