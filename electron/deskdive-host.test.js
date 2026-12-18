'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn: nodeSpawn } = require('node:child_process');
const { createDeskDiveHost } = require('./deskdive-host');

const FAKE = path.join(__dirname, '..', 'fixtures', 'deskdive', 'fake-deskdive.js');
const A = { provider: 'claude', slug: 'proj', sessionId: 'session-a' };
const B = { provider: 'codex', slug: 'proj', sessionId: 'session-b' };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const act = (commandId, action = { wait: { secs: 0, nanos: 1 } }) => ({ envelope: { command_id: commandId }, action });

const argsSeen = [];
function makeHost(t, { fakeArgs = [], ok = true, ...options } = {}) {
  const spawned = [];
  const host = createDeskDiveHost({
    resolveBinary: () => (ok ? { ok: true, binaryPath: process.execPath } : { ok: false, problems: ['binary_missing'] }),
    spawn: (_bin, args, spawnOptions) => {
      argsSeen.push(args);
      const child = nodeSpawn(process.execPath, [FAKE, ...fakeArgs], spawnOptions);
      spawned.push(child);
      return child;
    },
    env: { PATH: process.env.PATH, HOME: '/tmp/x', CORTEX_SECRET_TOKEN: 'must-not-leak', ELECTRON_COMPUTER_CONTROL_TOKEN: 'nope' },
    pollMs: 20,
    ...options,
  });
  t.after(() => { host.dispose(); for (const child of spawned) { try { child.kill('SIGKILL'); } catch { /* gone */ } } });
  return { host, spawned };
}
const structured = (result) => result.structuredContent;

test('the child runs headless: Cortex has its own HUD, so the Confirm gate stays unconfirmable by design', async (t) => {
  const { host } = makeHost(t);
  argsSeen.length = 0;
  await host.call(A, 'session_status', {});
  assert.deepEqual(argsSeen, [['mcp', '--headless']]);
});

test('the first call starts one child and later calls reuse it', async (t) => {
  const { host, spawned } = makeHost(t);
  const first = await host.call(A, 'session_status', {});
  assert.equal(structured(first).state, 'ready');
  const observe = await host.call(A, 'desktop_observe', {});
  assert.equal(observe.content[1].type, 'image');
  await host.call(A, 'session_status', {});
  assert.equal(spawned.length, 1);
});

test('only allowlisted tools run and a rejected tool never starts a child', async (t) => {
  const { host, spawned } = makeHost(t);
  for (const tool of ['session_resume', 'tools/list', 'rm -rf', undefined]) {
    await assert.rejects(host.call(A, tool, {}), { code: 'tool_not_allowed' });
  }
  assert.equal(spawned.length, 0);
});

test('the child never receives Cortex secrets', async (t) => {
  const { host } = makeHost(t);
  const keys = structured(await host.call(A, 'session_status', {})).envKeys;
  assert.ok(keys.includes('PATH'));
  assert.ok(!keys.some((key) => /CORTEX|ELECTRON/.test(key)), keys.join(','));
});

test('status, stop, resume and release never start a child', async (t) => {
  const { host, spawned } = makeHost(t);
  assert.deepEqual(await host.status(A), { running: false, busy: false });
  assert.deepEqual(await host.stop(A), { running: false });
  assert.deepEqual(await host.resume(A), { running: false });
  assert.deepEqual(await host.release(A), { released: false });
  assert.equal(spawned.length, 0);
});

test('a second session is refused while the owner is active, then supersedes an idle owner', async (t) => {
  let clock = 1_000;
  const { host, spawned } = makeHost(t, { now: () => clock, busyLeaseMs: 30_000 });
  await host.call(A, 'session_status', {});
  clock += 5_000;
  await assert.rejects(host.call(B, 'desktop_observe', {}), { code: 'desktop_busy' });
  assert.deepEqual(await host.status(B), { running: false, busy: true });
  clock += 31_000;
  const result = await host.call(B, 'session_status', {});
  assert.equal(spawned.length, 2);
  assert.equal(structured(result).state, 'ready');
  await sleep(50);
  assert.equal(spawned[0].exitCode !== null || spawned[0].signalCode !== null, true, 'the first owner child must be gone');
});

test('stop halts actions at once and only the user-intent resume restores them', async (t) => {
  const { host } = makeHost(t);
  await host.call(A, 'desktop_act', act('a1'));
  const stopped = await host.stop(A);
  assert.equal(stopped.state, 'terminated');
  await assert.rejects(host.call(A, 'desktop_act', act('a2')), { code: 'session_not_active', data: { state: 'terminated' } });
  await assert.rejects(host.call(A, 'session_resume', {}), { code: 'tool_not_allowed' });
  assert.equal((await host.resume(A)).state, 'ready');
  const again = await host.call(A, 'desktop_act', act('a3'));
  assert.equal(structured(again).status, 'executed');
});

test('a user takeover is detected by polling and reported to listeners', async (t) => {
  const { host } = makeHost(t);
  const events = [];
  host.onState((event) => events.push(event));
  await host.call(A, 'desktop_act', act('a1'));
  await host.call(A, 'desktop_act', act('pause-me'));
  const deadline = Date.now() + 1000;
  while (!events.some((e) => e.type === 'state' && e.state === 'paused') && Date.now() < deadline) await sleep(10);
  const paused = events.find((e) => e.type === 'state' && e.state === 'paused');
  assert.ok(paused, JSON.stringify(events));
  assert.ok(['ready', 'running'].includes(paused.previous), paused.previous);
  assert.equal(paused.identity.sessionId, 'session-a');
  await assert.rejects(host.call(A, 'desktop_observe', {}), { code: 'session_not_active', data: { state: 'paused' } });
});

test('release stops then kills the child and tells listeners', async (t) => {
  const { host, spawned } = makeHost(t);
  const events = [];
  host.onState((event) => events.push(event.type));
  await host.call(A, 'session_status', {});
  assert.deepEqual(await host.release(A), { released: true });
  await sleep(100);
  assert.ok(spawned[0].exitCode !== null || spawned[0].signalCode !== null);
  assert.ok(events.includes('released'));
  assert.deepEqual(await host.status(A), { running: false, busy: false });
});

test('an idle owner is released automatically', async (t) => {
  const { host, spawned } = makeHost(t, { idleMs: 60 });
  const events = [];
  host.onState((event) => events.push(event.type === 'released' ? event.reason : event.type));
  await host.call(A, 'session_status', {});
  await sleep(250);
  assert.ok(events.includes('idle'), events.join(','));
  assert.ok(spawned[0].exitCode !== null || spawned[0].signalCode !== null);
});

test('a crashing child fails the call, can be restarted, and a crash loop is cut off', async (t) => {
  const { host, spawned } = makeHost(t);
  await assert.rejects(host.call(A, 'desktop_act', act('crash-me')), { code: 'deskdive_exited' });
  await host.call(A, 'session_status', {}); // restart #2
  await assert.rejects(host.call(A, 'desktop_act', act('crash-me')), { code: 'deskdive_exited' });
  await host.call(A, 'session_status', {}); // restart #3
  await assert.rejects(host.call(A, 'desktop_act', act('crash-me')), { code: 'deskdive_exited' });
  await assert.rejects(host.call(A, 'session_status', {}), { code: 'deskdive_crash_loop' });
  assert.equal(spawned.length, 3);
});

test('permission failures become actionable codes', async (t) => {
  const screen = makeHost(t, { fakeArgs: ['--deny-screen'] });
  await assert.rejects(screen.host.call(A, 'desktop_observe', {}), { code: 'screen_recording_denied' });
  const input = makeHost(t, { fakeArgs: ['--no-input'] });
  await assert.rejects(input.host.call(A, 'desktop_act', act('x')), { code: 'input_control_unavailable' });
});

test('an unusable bundled binary is reported without spawning', async (t) => {
  const { host, spawned } = makeHost(t, { ok: false });
  await assert.rejects(host.call(A, 'session_status', {}), { code: 'deskdive_unavailable', data: { problems: ['binary_missing'] } });
  assert.equal(spawned.length, 0);
});

test('a slow tool call times out with a clear code', async (t) => {
  const { host } = makeHost(t, { fakeArgs: ['--slow=500'], callTimeoutMs: 100 });
  await assert.rejects(host.call(A, 'desktop_observe', {}), { code: 'deskdive_call_timeout' });
});

test('dispose kills the child and refuses new calls', async (t) => {
  const { host, spawned } = makeHost(t);
  await host.call(A, 'session_status', {});
  host.dispose();
  await sleep(100);
  assert.ok(spawned[0].exitCode !== null || spawned[0].signalCode !== null);
  await assert.rejects(host.call(A, 'session_status', {}), { code: 'host_disposed' });
});
