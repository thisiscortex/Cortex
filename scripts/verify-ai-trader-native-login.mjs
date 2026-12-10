import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import electronPath from 'electron';
import { requireAiTraderPayloadSource } from './ai-trader-payload-source.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-ai-trader-native-login-'));
fs.mkdirSync(path.join(root, 'user-data'));
fs.mkdirSync(path.join(root, 'session-data'));
try {
  const env = { ...process.env, AI_TRADER_LOGIN_FIXTURE_ROOT: root, AI_TRADER_LOGIN_FIXTURE_RUNTIME: requireAiTraderPayloadSource() };
  delete env.ELECTRON_RUN_AS_NODE;
  const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ai-trader-native-login-fixture.cjs');
  const result = spawnSync(electronPath, [fixture], { env, encoding: 'utf8', timeout: 20_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'result.json'), 'utf8')).ok, true);
  console.log('AI Trader native login passed: reviewed payload, real preload/IPC, no account, Login renders and each field keeps its own label.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
