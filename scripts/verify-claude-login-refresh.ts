import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CLAUDE_LOGIN_REFRESH_MARGIN_MS,
  ensureClaudeLoginFresh,
  renewClaudeLoginWithDetachedCli,
  type ClaudeLoginRefreshDependencies,
} from '../lib/claude-login-refresh';

const state = globalThis as Record<string, unknown>;
const reset = () => { delete state.__cortexClaudeLoginRefresh; delete state.__cortexClaudeLoginFreshUntil; };
let clock = 1_000_000_000_000;
function fixture(expiries: (number | null)[], renew: () => Promise<void> = async () => {}) {
  const calls = { reads: 0, renews: 0 };
  const dependencies: ClaudeLoginRefreshDependencies = {
    readExpiresAt: async () => expiries[Math.min(calls.reads++, expiries.length - 1)],
    renew: async () => { calls.renews++; await renew(); },
    now: () => clock,
  };
  return { calls, dependencies };
}

// A login with more than the margin left is not renewed, and is not re-read until the margin.
reset();
let f = fixture([clock + CLAUDE_LOGIN_REFRESH_MARGIN_MS + 60_000]);
await ensureClaudeLoginFresh(f.dependencies);
await ensureClaudeLoginFresh(f.dependencies);
assert.deepEqual(f.calls, { reads: 1, renews: 0 }, 'a fresh login is read once and never renewed');
clock += 61_000;
await ensureClaudeLoginFresh(f.dependencies);
assert.deepEqual(f.calls, { reads: 3, renews: 1 }, 'inside the margin the login is renewed, then re-read');

// An expiring login is renewed once, even with many concurrent callers.
reset();
let release!: () => void;
f = fixture([clock + 60_000, clock + 8 * 3_600_000], () => new Promise<void>((resolve) => { release = resolve; }));
const callers = Array.from({ length: 8 }, () => ensureClaudeLoginFresh(f.dependencies));
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(f.calls.renews, 1, 'concurrent callers share one renewing CLI');
release();
await Promise.all(callers);
await ensureClaudeLoginFresh(f.dependencies);
assert.deepEqual(f.calls, { reads: 2, renews: 1 }, 'the renewed expiry is cached');

// An already expired login is renewed too.
reset();
f = fixture([clock - 3_600_000, clock + 8 * 3_600_000]);
await ensureClaudeLoginFresh(f.dependencies);
assert.equal(f.calls.renews, 1);

// A renewal that leaves the login short (CLI saw no need, or failed) backs off instead of looping.
reset();
f = fixture([clock + 60_000]);
await ensureClaudeLoginFresh(f.dependencies);
await ensureClaudeLoginFresh(f.dependencies);
assert.deepEqual(f.calls, { reads: 2, renews: 1 }, 'one renewal attempt per back-off window');
clock += 61_000;
await ensureClaudeLoginFresh(f.dependencies);
assert.equal(f.calls.renews, 2, 'the next attempt waits for the back-off');

// No renewable stored login (API key, gateway, environment token, signed out): nothing to do.
reset();
f = fixture([null]);
await ensureClaudeLoginFresh(f.dependencies);
await ensureClaudeLoginFresh(f.dependencies);
assert.deepEqual(f.calls, { reads: 1, renews: 0 }, 'no stored login is re-checked only after a short delay');

// Failures never reject: the CLI work reports a login that cannot be renewed.
reset();
f = fixture([clock - 1], async () => { throw new Error('renew failed'); });
await ensureClaudeLoginFresh(f.dependencies);
reset();
await ensureClaudeLoginFresh({ readExpiresAt: async () => { throw new Error('keychain'); }, renew: async () => {}, now: () => clock });

// The renewing CLI runs `/config` (no model request), detached in its own process
// group, and survives its parent so a server exit cannot stop it mid-refresh.
if (process.platform !== 'win32') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-claude-login-refresh-'));
  try {
    const bin = path.join(root, 'claude');
    fs.writeFileSync(bin, `#!/bin/bash\necho "$$ $(ps -o pgid= -p $$) $*" > "${root}/started"\nsleep 2\necho done > "${root}/finished"\n`, { mode: 0o755 });
    const parent = path.join(root, 'parent.ts');
    fs.writeFileSync(parent, `import { renewClaudeLoginWithDetachedCli } from ${JSON.stringify(path.resolve('lib/claude-login-refresh.ts'))};\nvoid renewClaudeLoginWithDetachedCli();\nsetInterval(() => {}, 1000);\n`);
    const server = spawn(process.execPath, [parent], { env: { ...process.env, CLAUDE_BIN: bin }, stdio: 'ignore' });
    for (let i = 0; i < 100 && !fs.existsSync(path.join(root, 'started')); i++) await new Promise((r) => setTimeout(r, 50));
    const [pid, pgid, ...args] = fs.readFileSync(path.join(root, 'started'), 'utf8').trim().split(/\s+/);
    assert.deepEqual(args, ['--print', '--no-session-persistence', '/config']);
    assert.equal(pid, pgid, 'the renewing CLI leads its own process group');
    server.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 2_500));
    assert.equal(fs.existsSync(path.join(root, 'finished')), true, 'the renewing CLI outlives a killed server');

    process.env.CLAUDE_BIN = bin;
    fs.rmSync(path.join(root, 'finished'));
    const started = Date.now();
    await renewClaudeLoginWithDetachedCli();
    assert.ok(fs.existsSync(path.join(root, 'finished')) && Date.now() - started >= 1_900, 'callers wait for the renewing CLI to finish');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
// Each app keeps its own Claude login store (electron/claude-login-store.js).
{
  const { createRequire } = await import('node:module');
  const { createHash } = await import('node:crypto');
  const { applyClaudeLoginStore } = createRequire(import.meta.url)('../electron/claude-login-store.js');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-claude-login-store-'));
  try {
    const env: Record<string, string | undefined> = {};
    const dir = applyClaudeLoginStore(env, data);
    assert.equal(dir, path.join(data, 'claude-login'));
    assert.equal(env.CLAUDE_SECURESTORAGE_CONFIG_DIR, dir);
    if (process.platform !== 'win32') assert.equal(fs.statSync(dir).mode & 0o777, 0o700, 'the login store is owner-only');
    const chosen = { CLAUDE_SECURESTORAGE_CONFIG_DIR: '/user/choice' };
    assert.equal(applyClaudeLoginStore(chosen, data), '/user/choice', "a user's own secure-storage choice is kept");
    for (const file of ['electron/main.js', 'scripts/electron-dev.js']) {
      assert.match(fs.readFileSync(file, 'utf8'), /claude-login-store'\)\.applyClaudeLoginStore\(/, `${file} applies the app's own login store`);
    }
    // Every Claude CLI inherits it: the provider env filters keep the variable.
    const saved = process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
    process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = dir;
    const { isolatedProviderEnv } = await import('../lib/ai-trader-inference/process');
    const { scrubLocalConciergeProviderEnvironment } = await import('../lib/local-concierge/mcp');
    assert.equal(isolatedProviderEnv().CLAUDE_SECURESTORAGE_CONFIG_DIR, dir);
    assert.equal(scrubLocalConciergeProviderEnvironment({ ...process.env }).CLAUDE_SECURESTORAGE_CONFIG_DIR, dir);
    // Cortex reads the same separate Keychain item the CLI writes.
    const { claudeCredentialLocation } = await import('../lib/claude-oauth');
    assert.equal(claudeCredentialLocation().service, `Claude Code-credentials-${createHash('sha256').update(dir).digest('hex').slice(0, 8)}`);
    if (saved === undefined) delete process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR; else process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = saved;
  } finally {
    fs.rmSync(data, { recursive: true, force: true });
  }
}
console.log('Claude login refresh verification passed: margin, single renewal, caching, no-login, failures, detached /config CLI, per-app login store inherited by every CLI.');
