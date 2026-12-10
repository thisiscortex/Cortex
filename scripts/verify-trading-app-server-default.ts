import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createNodeCliFixture, removeVerifierTempDir } from './lib/verification-platform.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-trading-app-server-'));
const { mock } = require('bun:test') as { mock: { module(id: string, factory: () => unknown): void } };
const isolatedOs = { ...os, homedir: () => root };
mock.module('os', () => ({ ...isolatedOs, default: isolatedOs }));
mock.module('node:os', () => ({ ...isolatedOs, default: isolatedOs }));
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_DOPAMINE_ADDON_ROOT = path.join(root, 'addons/dopamine-hyperliquid');
const { AppServerClient } = await import('../lib/engines/codex-app-server');
const { codexTradingSkillConfig } = await import('../lib/trading-skill-activation');

const fake = createNodeCliFixture(root, 'app-server', `
const readline = require('node:readline');
const args = process.argv.slice(2);
const prefix = 'plugins.dopamine-hyperliquid@dopamine-trading.enabled=';
const configs = args.filter((value, index) => args[index - 1] === '-c');
const last = configs.filter(value => value.startsWith(prefix)).at(-1);
readline.createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line);
  if (request.id !== undefined) process.stdout.write(JSON.stringify({ id: request.id, result: { args, enabled: last === prefix + 'true' } }) + '\\n');
});
`);
try {
  // Every auxiliary client (model listing, compaction, goal RPC, realtime) uses
  // the same constructor. It must disable a globally enabled stale plugin even
  // when the caller supplies no trading configuration at all.
  for (const config of [undefined, codexTradingSkillConfig('ordinary chat'), codexTradingSkillConfig('/dopamine-trading chart')]) {
    const client = new AppServerClient(fake.binPath, root, undefined, { binArgsPrefix: fake.binArgsPrefix, extraConfig: config });
    try {
      const actual = await client.request('fixture/check', {});
      assert.equal(actual.enabled, config?.some((entry) => entry.endsWith('.enabled=true')) ?? false);
      assert(actual.args.includes('plugins.dopamine-hyperliquid@dopamine-trading.enabled=false'));
    } finally { client.close(); await client.whenTerminated(); }
  }
  console.log('Trading app-server defaults passed: auxiliary clients disabled, verified named activation overrides, process trees reaped.');
} finally { removeVerifierTempDir(root); }
