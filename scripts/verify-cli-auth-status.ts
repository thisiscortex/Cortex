import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Real, delayed local CLI fixtures: no provider credentials or model calls.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-auth-status-'));
const bin = path.join(root, 'auth-fixture');
const modeFile = path.join(root, 'mode.json');
const callsFile = path.join(root, 'calls.jsonl');
const saved = { ...process.env };
const originalNow = Date.now;
let now = originalNow();
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const mode = (value: string, ms = 0) => fs.writeFileSync(modeFile, JSON.stringify({ value, ms }));
const calls = () => fs.existsSync(callsFile)
  ? fs.readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  : [];

fs.writeFileSync(bin, `#!${process.execPath}
const fs = require('node:fs');
const provider = process.argv[2] === 'auth' ? 'claude' : 'codex';
const mode = JSON.parse(fs.readFileSync(process.env.AUTH_FIXTURE_MODE, 'utf8'));
fs.appendFileSync(process.env.AUTH_FIXTURE_CALLS, JSON.stringify({
  provider,
  pid: process.pid,
  codexHome: process.env.CODEX_HOME ?? null,
  codexHomeKeys: Object.keys(process.env).filter((key) => key.toUpperCase() === 'CODEX_HOME'),
}) + '\\n');
if (mode.value === 'hang') setInterval(() => {}, 1000);
else setTimeout(() => {
  const loggedIn = mode.value === 'in';
  if (provider === 'claude') process.stdout.write(JSON.stringify({ loggedIn, authMethod: loggedIn ? 'oauth' : 'none', apiProvider: 'firstParty' }));
  else process.stderr.write(loggedIn ? 'Logged in using ChatGPT' : 'Not logged in');
  process.exit(loggedIn ? 0 : 1);
}, mode.ms);
`, { mode: 0o700 });

try {
  process.env.CORTEX_PROJECT_DIR = root;
  process.env.CLAUDE_BIN = bin;
  process.env.CODEX_BIN = bin;
  process.env.CODEX_HOME = path.join(root, 'ignored-shell-codex-home');
  process.env.Codex_Home = path.join(root, 'ignored-mixed-case-codex-home');
  process.env.AUTH_FIXTURE_MODE = modeFile;
  process.env.AUTH_FIXTURE_CALLS = callsFile;
  Date.now = () => now;
  const claude = await import('../lib/claude-cli-auth');
  const codex = await import('../lib/codex-cli-auth');
  const { CODEX_HOME_DIR } = await import('../lib/paths');
  const claudeRoute = await import('../app/api/claude-cli/status/route');
  const codexRoute = await import('../app/api/codex-cli/status/route');
  const providers = [
    { name: 'claude', env: 'CLAUDE_BIN', get: claudeRoute.GET, ensure: claude.ensureClaudeCliLoggedIn, code: claude.CLAUDE_CLI_LOGIN_REQUIRED_CODE },
    { name: 'codex', env: 'CODEX_BIN', get: codexRoute.GET, ensure: codex.ensureCodexCliLoggedIn, code: codex.CODEX_CLI_LOGIN_REQUIRED_CODE },
  ];

  mode('in', 300);
  let ticks = 0;
  const heartbeat = setInterval(() => { ticks++; }, 20);
  try {
    const responses = await Promise.all(providers.flatMap(p => Array.from({ length: 6 }, () => p.get())));
    for (const response of responses) {
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { loggedIn: true });
    }
  } finally { clearInterval(heartbeat); }
  assert(ticks >= 3, 'the event loop must remain responsive while auth CLIs are slow');
  for (const p of providers) assert.equal(calls().filter(c => c.provider === p.name).length, 1, 'concurrent status requests share one CLI');
  assert(calls().filter(c => c.provider === 'codex').every(c => c.codexHome === CODEX_HOME_DIR),
    'Codex auth checks must use the same canonical home as session readers');
  assert(calls().filter(c => c.provider === 'codex').every(c => JSON.stringify(c.codexHomeKeys) === '["CODEX_HOME"]'),
    'Codex auth checks must pass exactly one canonical CODEX_HOME key');
  const cachedCount = calls().length;
  for (const p of providers) await p.get();
  assert.equal(calls().length, cachedCount, 'successful status is cached');

  // Advisory success must never bypass the fresh check used to start a turn.
  mode('out');
  for (const p of providers) assert.throws(() => p.ensure(), { code: p.code });
  now += 60_001;
  for (const p of providers) {
    const response = await p.get();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { loggedIn: false });
  }
  mode('in');
  for (const p of providers) assert.deepEqual(await (await p.get()).json(), { loggedIn: true }, 'new login is visible immediately after a negative probe');

  now += 60_001;
  for (const p of providers) {
    process.env[p.env] = path.join(root, 'missing-cli');
    const response = await p.get();
    assert.equal(response.status, 500);
    const result = await response.json();
    assert.equal(result.loggedIn, false);
    assert.equal(typeof result.error, 'string');
    process.env[p.env] = bin;
    assert.deepEqual(await (await p.get()).json(), { loggedIn: true }, 'spawn errors are retryable without waiting for cache expiry');
  }

  now += 60_001;
  mode('hang');
  const timeoutStart = performance.now();
  const timedOut = await Promise.all(providers.map(p => p.get()));
  for (const response of timedOut) assert.equal(response.status, 500, 'hung CLI probes retain the bounded timeout/error contract');
  assert(performance.now() - timeoutStart < 15_000, 'both timeouts run concurrently');
  await delay(100);
  for (const call of calls()) assert.throws(() => process.kill(call.pid, 0), 'fixture subprocess must be reaped');
  mode('in');
  for (const p of providers) assert.deepEqual(await (await p.get()).json(), { loggedIn: true }, 'timeout cannot poison later status reads');
  console.log('CLI auth status: async responsiveness, coalescing, cache expiry, login recovery, errors, timeout cleanup and fresh turn checks passed.');
} finally {
  Date.now = originalNow;
  for (const key of ['CORTEX_PROJECT_DIR', 'CLAUDE_BIN', 'CODEX_BIN', 'CODEX_HOME', 'Codex_Home', 'AUTH_FIXTURE_MODE', 'AUTH_FIXTURE_CALLS']) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  fs.rmSync(root, { recursive: true, force: true });
}
