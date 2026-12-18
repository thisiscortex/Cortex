'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn: nodeSpawn } = require('node:child_process');
const { createComputerControlBridge } = require('./computer-control-main');
const { createDeskDiveHost } = require('./deskdive-host');

const FAKE = path.join(__dirname, '..', 'fixtures', 'deskdive', 'fake-deskdive.js');
const SECRET = 'bridge-test-secret';
const LAUNCH = 'launch-token-for-tests';
const RESUME = 'resume-token-for-tests';

function sessionKey(sessionId, { exp = Date.now() + 60_000 } = {}) {
  const encoded = Buffer.from(JSON.stringify({ provider: 'claude', slug: 'proj', sessionId, nonce: 'n1', exp })).toString('base64url');
  const signature = crypto.createHmac('sha256', SECRET).update(`v1.${encoded}`).digest('base64url');
  return `v1.${encoded}.${signature}`;
}

async function start(t, { withHost = true, withResume = true, binaryOk = true } = {}) {
  process.env.CORTEX_CUA_MCP_SECRET = SECRET;
  const children = [];
  const host = withHost ? createDeskDiveHost({
    resolveBinary: () => ({ ok: true, binaryPath: process.execPath }),
    spawn: (_bin, _args, options) => { const child = nodeSpawn(process.execPath, [FAKE], options); children.push(child); return child; },
    pollMs: 20,
  }) : null;
  const recordingsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskdive-bridge-'));
  const bridge = createComputerControlBridge({
    recordingsDir, preferredPort: 0, launchToken: LAUNCH, deskDiveHost: host,
    deskDiveResumeToken: withResume ? RESUME : null,
    resolveDeskDiveBinary: () => (binaryOk ? { ok: true, version: '0.3.0', verification: 'runtime-verified' } : { ok: false, problems: ['binary_missing'] }),
  });
  const base = (await bridge.start()).replace(/\/api\/computer-control$/, '');
  t.after(async () => {
    host?.dispose();
    for (const child of children) { try { child.kill('SIGKILL'); } catch { /* gone */ } }
    await bridge.stop();
    fs.rmSync(recordingsDir, { recursive: true, force: true });
  });
  async function post(route, body, { token = LAUNCH, headers = {} } = {}) {
    const response = await fetch(`${base}/api/computer-control/deskdive/${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      body: JSON.stringify(body),
    });
    return { status: response.status, json: await response.json() };
  }
  return { post, base };
}
const act = (commandId, action = { wait: { secs: 0, nanos: 1 } }) => ({ envelope: { command_id: commandId }, action });

test('rejects missing or wrong bearer tokens and bad session keys', async (t) => {
  const { post } = await start(t);
  assert.equal((await post('status', { sessionKey: sessionKey('s1') }, { token: null })).status, 401);
  assert.equal((await post('status', { sessionKey: sessionKey('s1') }, { token: 'nope' })).status, 401);
  assert.equal((await post('status', {})).status, 400);
  assert.equal((await post('status', { sessionKey: 'v1.garbage.sig' })).status, 401);
  assert.equal((await post('status', { sessionKey: sessionKey('s1', { exp: Date.now() - 1 }) })).status, 401);
});

test('a GET and an unknown route are refused', async (t) => {
  const { post, base } = await start(t);
  const get = await fetch(`${base}/api/computer-control/deskdive/status`);
  assert.equal(get.status, 405);
  assert.equal((await post('nope', { sessionKey: sessionKey('s1') })).status, 404);
});

test('answers 503 when no DeskDive host is configured', async (t) => {
  const { post } = await start(t, { withHost: false });
  const r = await post('status', { sessionKey: sessionKey('s1') });
  assert.equal(r.status, 503);
  assert.equal(r.json.code, 'deskdive_service_unavailable');
});

test('status reports the binary and does not start a child', async (t) => {
  const { post } = await start(t);
  const r = await post('status', { sessionKey: sessionKey('s1') });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.binary, { ok: true, version: '0.3.0', verification: 'runtime-verified', problems: [] });
  assert.equal(r.json.session.running, false);
  const unusable = await start(t, { binaryOk: false });
  const bad = await unusable.post('status', { sessionKey: sessionKey('s1') });
  assert.deepEqual(bad.json.binary.problems, ['binary_missing']);
});

test('call runs an allowlisted tool, validates input and maps errors to statuses', async (t) => {
  const { post } = await start(t);
  const key = sessionKey('s1');
  const ok = await post('call', { sessionKey: key, tool: 'desktop_observe', args: {} });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.content[1].type, 'image');
  assert.equal((await post('call', { sessionKey: key, tool: 'session_resume', args: {} })).status, 403);
  assert.equal((await post('call', { sessionKey: key })).status, 400);
  assert.equal((await post('call', { sessionKey: key, tool: 'desktop_act', args: [] })).status, 400);
  const other = await post('call', { sessionKey: sessionKey('s2'), tool: 'desktop_observe', args: {} });
  assert.equal(other.status, 409);
  assert.equal(other.json.code, 'desktop_busy');
});

test('stop is immediate and agents cannot resume; the user-intent token can', async (t) => {
  const { post } = await start(t);
  const key = sessionKey('s1');
  await post('call', { sessionKey: key, tool: 'desktop_act', args: act('a1') });
  const stop = await post('stop', { sessionKey: key });
  assert.equal(stop.json.state, 'terminated');
  const refused = await post('call', { sessionKey: key, tool: 'desktop_act', args: act('a2') });
  assert.equal(refused.status, 409);
  assert.equal(refused.json.code, 'session_not_active');
  assert.equal((await post('resume', { sessionKey: key })).status, 403);
  assert.equal((await post('resume', { sessionKey: key }, { headers: { 'x-cortex-deskdive-resume': LAUNCH } })).status, 403);
  const resumed = await post('resume', { sessionKey: key }, { headers: { 'x-cortex-deskdive-resume': RESUME } });
  assert.equal(resumed.status, 200);
  assert.equal(resumed.json.state, 'ready');
  assert.equal((await post('call', { sessionKey: key, tool: 'desktop_act', args: act('a3') })).status, 200);
});

test('resume is unavailable when no user-intent token is configured', async (t) => {
  const { post } = await start(t, { withResume: false });
  const key = sessionKey('s1');
  await post('call', { sessionKey: key, tool: 'session_status', args: {} });
  const r = await post('resume', { sessionKey: key }, { headers: { 'x-cortex-deskdive-resume': RESUME } });
  assert.equal(r.status, 503);
});

test('release kills this session child and frees the desktop for another session', async (t) => {
  const { post } = await start(t);
  const a = sessionKey('s1');
  await post('call', { sessionKey: a, tool: 'session_status', args: {} });
  assert.equal((await post('call', { sessionKey: sessionKey('s2'), tool: 'session_status', args: {} })).status, 409);
  assert.deepEqual((await post('release', { sessionKey: a })).json, { released: true });
  assert.equal((await post('call', { sessionKey: sessionKey('s2'), tool: 'session_status', args: {} })).status, 200);
});
