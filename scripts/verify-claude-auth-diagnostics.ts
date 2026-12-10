import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createNodeCliFixture } from './lib/verification-platform.mjs';

// App-side Claude sign-in diagnostics: secret-free, classifies cleared logins,
// records renewals with a debug log, and never fails the caller.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-claude-auth-diag-'));
const configDir = path.join(root, 'claude-config');
fs.mkdirSync(configDir);
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = configDir;
process.env.CORTEX_CLAUDE_AUTH_WATCH_MS = '200';
process.env.CORTEX_CLAUDE_AUTH_LOCK_POLL_MS = '100';
process.env.CORTEX_CLAUDE_AUTH_HEARTBEAT_MS = '300';
process.env.CORTEX_CLAUDE_AUTH_PROBE_MS = '300';
// The server probe is stubbed: a verifier never sends even a fake token to the network.
let probeStatus = 200;
const probedWith: string[] = [];
const replayed: string[] = [];
globalThis.fetch = (async (url: unknown, init?: { headers?: Record<string, string>; body?: string }) => {
  if (String(url).includes('/v1/oauth/token')) {
    replayed.push(String(init?.body));
    return new Response(JSON.stringify({ error: { type: 'invalid_grant', message: 'Refresh token not found or invalid sk-ant-ort01-ECHOED' } }),
      { status: 400, headers: { 'request-id': 'req_verify' } });
  }
  probedWith.push(init?.headers?.authorization || '');
  return new Response('{}', { status: probeStatus });
}) as typeof fetch;
delete process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
const access = 'sk-ant-oat01-DIAG-ACCESS-SECRET';
const refresh = 'sk-ant-ort01-DIAG-REFRESH-SECRET';
const service = `Claude Code-credentials-${createHash('sha256').update(configDir).digest('hex').slice(0, 8)}`;
const credential = (oauth: Record<string, unknown>) => JSON.stringify({ claudeAiOauth: { scopes: ['user:inference'], ...oauth } });
function store(json: string | null) {
  if (process.platform === 'darwin') {
    try { execFileSync('security', ['delete-generic-password', '-s', service], { stdio: 'ignore' }); } catch { /* absent */ }
    if (json !== null) execFileSync('security', ['add-generic-password', '-U', '-a', os.userInfo().username, '-s', service, '-w', json]);
  } else {
    const file = path.join(configDir, '.credentials.json');
    if (json === null) fs.rmSync(file, { force: true }); else fs.writeFileSync(file, json, { mode: 0o600 });
  }
}
const fingerprint = (value: string) => `${value.length}/${createHash('sha256').update(value).digest('hex').slice(0, 8)}`;

try {
  const diagnostics = await import('../lib/claude-auth-diagnostics');
  const { renewClaudeLoginWithDetachedCli } = await import('../lib/claude-login-refresh');
  const log = diagnostics.CLAUDE_AUTH_DIAGNOSTICS_LOG;
  assert.equal(log, path.join(root, 'data', 'claude-auth-diagnostics.log'), 'the app log shares the installer file in the data dir');

  // Flag names only: values, prompts and anything after `--` are dropped.
  assert.equal(
    diagnostics.claudeArgumentSummary('/bin/claude -p --model sonnet --system-prompt secret words --mcp-config={"a":1} auth status -- prompt -x'),
    '-p --model --system-prompt --mcp-config auth status',
  );

  store(credential({ accessToken: access, refreshToken: refresh, expiresAt: Date.now() + 3_600_000 }));
  let shape = await diagnostics.readClaudeCredentialShape();
  assert.deepEqual([shape.state, shape.access, shape.refresh], ['present', fingerprint(access), fingerprint(refresh)]);
  store(credential({ accessToken: '', refreshToken: '', expiresAt: 0 }));
  assert.equal((await diagnostics.readClaudeCredentialShape()).state, 'cleared', 'the CLI invalid_grant wipe is recognised');
  store(null);
  assert.equal((await diagnostics.readClaudeCredentialShape()).state, 'missing');

  // A renewal is recorded before and after, with a redacting CLI debug log path.
  store(credential({ accessToken: access, refreshToken: refresh, expiresAt: Date.now() - 1000 }));
  const renewed = credential({ accessToken: `${access}-NEW`, refreshToken: `${refresh}-NEW`, expiresAt: Date.now() + 8 * 3_600_000 });
  const renewalControl = path.join(root, 'renewal-control');
  let renewalOptions: { binPath?: string; binArgsPrefix?: readonly string[]; unref?: boolean } = {};
  let bin = path.join(root, 'claude');
  if (process.platform === 'darwin') {
    fs.writeFileSync(bin, `#!/bin/bash\nprintf '%s\\n' "$@" > "${root}/args"\nsecurity add-generic-password -U -a "$USER" -s '${service}' -w '${renewed}'\n`, { mode: 0o755 });
    process.env.CLAUDE_BIN = bin;
  } else {
    fs.writeFileSync(renewalControl, 'renew');
    const fixture = createNodeCliFixture(root, 'claude-auth-renew', `
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(path.join(root, 'args'))}, process.argv.slice(2).join('\\n') + '\\n');
if (fs.readFileSync(${JSON.stringify(renewalControl)}, 'utf8') !== 'renew') process.exit(1);
fs.writeFileSync(${JSON.stringify(path.join(configDir, '.credentials.json'))}, ${JSON.stringify(renewed)});
`);
    bin = fixture.binPath;
    renewalOptions = { binPath: fixture.binPath, binArgsPrefix: fixture.binArgsPrefix, unref: false };
  }
  await renewClaudeLoginWithDetachedCli(renewalOptions);
  const args = fs.readFileSync(path.join(root, 'args'), 'utf8').trim().split('\n');
  assert.deepEqual(args.slice(0, 3), ['--print', '--no-session-persistence', '/config']);
  assert.equal(args[3], '--debug-file');
  assert.ok(args[4].startsWith(diagnostics.CLAUDE_AUTH_DEBUG_DIR), 'the renewing CLI writes its debug log under the data dir');
  let text = fs.readFileSync(log, 'utf8');
  assert.ok(text.includes('renewing expiring Claude login') && text.includes('Claude login renewed'), text);

  // A renewal that does not rotate the login is flagged with the live CLI processes.
  if (process.platform === 'darwin') fs.writeFileSync(bin, '#!/bin/bash\nexit 1\n', { mode: 0o755 });
  else fs.writeFileSync(renewalControl, 'fail');
  await renewClaudeLoginWithDetachedCli(renewalOptions);
  text = fs.readFileSync(log, 'utf8');
  assert.ok(text.includes('Claude login NOT renewed (present)') && /"code":1/.test(text), text);

  // The debug directory keeps only the newest logs.
  for (let i = 0; i < 15; i++) diagnostics.claudeAuthDebugFile(`n${i}`) && fs.writeFileSync(diagnostics.claudeAuthDebugFile(`n${i}`)!, 'x');
  assert.ok(fs.readdirSync(diagnostics.CLAUDE_AUTH_DEBUG_DIR).length <= 10, 'debug logs are bounded');

  // The watcher records a cleared login together with the CLIs alive at that moment.
  store(credential({ accessToken: access, refreshToken: refresh, expiresAt: Date.now() + 3_600_000 }));
  diagnostics.startClaudeAuthWatcher();
  await new Promise((resolve) => setTimeout(resolve, 600));
  store(credential({ accessToken: '', refreshToken: '', expiresAt: 0 }));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  text = fs.readFileSync(log, 'utf8');
  assert.ok(text.includes('Claude login watcher started') && text.includes('stored Claude login changed (cleared)'), text.slice(-1500));
  assert.ok(/stored Claude login changed \(cleared\)[^\n]*\n {2}(pid=|\(no Claude CLI|\(process snapshot)/.test(text), 'the change carries a process snapshot');

  // The refresh-lock tracer names each CLI that held the refresh lock, and flags
  // one that let go without saving a new login (the lost-rotation case).
  const lockPath = path.join(configDir, '.oauth_refresh.lock');
  const ownerPath = path.join(configDir, '.oauth_refresh.lock.owner');
  const hold = async (pid: number, change: (() => void) | null) => {
    fs.mkdirSync(lockPath);
    fs.writeFileSync(ownerPath, JSON.stringify({ pid, lockBirthtimeMs: Date.now() }));
    await new Promise((resolve) => setTimeout(resolve, 400));
    change?.();
    fs.rmSync(ownerPath, { force: true }); fs.rmSync(lockPath, { recursive: true, force: true });
    await new Promise((resolve) => setTimeout(resolve, 600));
  };
  store(credential({ accessToken: access, refreshToken: refresh, expiresAt: Date.now() - 1000 }));
  await new Promise((resolve) => setTimeout(resolve, 400));
  await hold(process.pid, () => store(credential({ accessToken: `${access}-2`, refreshToken: `${refresh}-2`, expiresAt: Date.now() + 8 * 3_600_000 })));
  text = fs.readFileSync(log, 'utf8');
  assert.ok(new RegExp(`Claude CLI refreshed the login \\{"pid":${process.pid}`).test(text), text.slice(-800));
  assert.ok(
    process.platform === 'win32'
      ? text.includes('(process snapshot unavailable on Windows)')
      : text.includes(`pid=${process.pid} `),
    'the holder process line or explicit platform limitation is recorded',
  );
  store(credential({ accessToken: access, refreshToken: refresh, expiresAt: Date.now() - 1000 }));
  await new Promise((resolve) => setTimeout(resolve, 400));
  await hold(process.pid, null);
  assert.ok(fs.readFileSync(log, 'utf8').includes('held the refresh lock but saved NO new login'), 'a lost rotation is flagged');
  const quiet = fs.readFileSync(log, 'utf8').length;
  store(credential({ accessToken: access, refreshToken: refresh, expiresAt: Date.now() + 3_600_000 }));
  await new Promise((resolve) => setTimeout(resolve, 400));
  await hold(process.pid, null);
  assert.equal(fs.readFileSync(log, 'utf8').includes('saved NO new login', quiet), false, 'a holder that found a valid login is not reported');
  // While the stored login awaits renewal, the live Claude processes are recorded once per change.
  store(credential({ accessToken: access, refreshToken: refresh, expiresAt: Date.now() - 1000 }));
  await new Promise((resolve) => setTimeout(resolve, 900));
  const windowText = fs.readFileSync(log, 'utf8');
  const windowEvents = windowText.split('Claude processes alive while the stored login awaits renewal').length - 1;
  assert.ok(windowEvents >= 1, 'processes alive in the renewal window are recorded');
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(fs.readFileSync(log, 'utf8').split('Claude processes alive while the stored login awaits renewal').length - 1, windowEvents,
    'an unchanged process set is not logged again');
  clearInterval((globalThis as any).__cortexClaudeRefreshTracer);

  // Heartbeats and every event carry both stores; a probe records server-side rejection.
  text = fs.readFileSync(log, 'utf8');
  assert.ok(text.includes('Claude login heartbeat') && text.includes('"stores":{"app":{"service":"Claude Code-credentials'), 'heartbeat lists the stores');
  assert.ok(text.includes('stored Claude login changed (cleared)') && /changed \(cleared\)[^\n]*"stores"/.test(text), 'changes carry the stores');
  assert.ok(text.includes('Claude access token accepted by the server') || text.includes('Claude access token REJECTED'), 'the first probe is recorded');
  store(credential({ accessToken: access, refreshToken: refresh, expiresAt: Date.now() + 3_600_000 }));
  probeStatus = 401;
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.ok(fs.readFileSync(log, 'utf8').includes('Claude access token REJECTED by the server before it expired'), 'a 401 on an unexpired token is flagged');
  assert.ok(probedWith.length > 0 && probedWith.every((header) => header.startsWith('Bearer sk-ant-oat') && !header.includes('ort01')), 'only an access token is ever sent');
  probeStatus = 200;

  // Another tool rotating the shared login is recorded next to the app's own store.
  const appDir = path.join(root, 'app-login');
  process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = appDir;
  store(credential({ accessToken: access, refreshToken: refresh, expiresAt: Date.now() + 3_600_000 }));
  await new Promise((resolve) => setTimeout(resolve, 700));
  store(credential({ accessToken: `${access}-shared`, refreshToken: `${refresh}-shared`, expiresAt: Date.now() + 3_600_000 }));
  await new Promise((resolve) => setTimeout(resolve, 900));
  text = fs.readFileSync(log, 'utf8');
  assert.ok(text.includes('shared Claude login changed (present)'), text.slice(-1200));
  const stores = await diagnostics.describeClaudeLoginStores();
  assert.notEqual(stores.app.service, stores.shared?.service, 'the isolated app store and the shared one are told apart');
  delete process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR;

  // A failed renewal quotes the CLI debug log, tokens redacted.
  const debugFile = path.join(root, 'excerpt.log');
  fs.writeFileSync(debugFile, 'noise\n[ERROR] OAuth refresh failed (expected): Request failed with status code 400\nsent sk-ant-ort01-LEAK-ME\n');
  const excerpt = diagnostics.claudeAuthDebugExcerpt(debugFile).join('\n');
  assert.ok(excerpt.includes('status code 400') && !excerpt.includes('LEAK-ME') && !excerpt.includes('noise'), excerpt);

  // When a CLI clears the login, the server is asked why with the token that was rejected.
  store(credential({ accessToken: access, refreshToken: refresh, expiresAt: Date.now() + 3_600_000 }));
  await new Promise((resolve) => setTimeout(resolve, 700));
  replayed.length = 0;
  store(credential({ accessToken: '', refreshToken: '', expiresAt: 0 }));
  await new Promise((resolve) => setTimeout(resolve, 900));
  text = fs.readFileSync(log, 'utf8');
  assert.ok(replayed.length === 1 && replayed[0].includes(refresh), 'the rejected refresh token is replayed once');
  assert.ok(/"serverReply":\{"status":400,"requestId":"req_verify","errorType":"invalid_grant","errorMessage":"Refresh token not found or invalid \[token\]"/.test(text), text.slice(-1500));

  // Opt-out writes nothing.
  process.env.CORTEX_CLAUDE_AUTH_DIAG = '0';
  const before = fs.readFileSync(log, 'utf8').length;
  diagnostics.logClaudeAuthEvent('should not appear');
  assert.equal(fs.readFileSync(log, 'utf8').length, before);
  delete process.env.CORTEX_CLAUDE_AUTH_DIAG;
  // Only app-launched servers (Electron passes CORTEX_DATA_DIR) write; scripts never do.
  const dataDir = process.env.CORTEX_DATA_DIR;
  delete process.env.CORTEX_DATA_DIR;
  diagnostics.logClaudeAuthEvent('should not appear either');
  assert.equal(fs.readFileSync(log, 'utf8').length, before, 'a server not launched by the app writes nothing');
  process.env.CORTEX_DATA_DIR = dataDir;

  assert.equal(/DIAG-(ACCESS|REFRESH)-SECRET/.test(fs.readFileSync(log, 'utf8')), false, 'no token ever reaches the log');
  clearInterval((globalThis as any).__cortexClaudeAuthWatcher);
  console.log('Claude auth diagnostics verification passed: watcher catches a cleared login, refresh-lock tracer names holders and flags a lost rotation, renewal-window process record, flag-only processes, present/cleared/missing, renewal before/after with debug log, NOT-renewed flag, bounded debug logs, opt-out, no secrets.');
} finally {
  store(null);
  fs.rmSync(root, { recursive: true, force: true });
}
