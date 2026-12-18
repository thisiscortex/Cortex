'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { registerDeskDiveIpc } = require('./deskdive-ipc');

function rig(trusted = true) {
  const handlers = new Map();
  const calls = [];
  const host = { status: async (i) => (calls.push(['status', i]), { running: true }), stop: async (i) => (calls.push(['stop', i]), { state: 'terminated' }), resume: async (i) => (calls.push(['resume', i]), { state: 'ready' }) };
  const unregister = registerDeskDiveIpc({ ipcMain: { handle: (c, f) => handlers.set(c, f), removeHandler: (c) => handlers.delete(c) }, host, isTrustedSender: () => trusted });
  return { handlers, calls, unregister };
}

test('a trusted renderer can check, stop and resume its session', async () => {
  const { handlers, calls } = rig();
  assert.deepEqual(await handlers.get('deskdive:resume')({}, { provider: 'claude', sessionId: 's1', extra: 'ignored' }), { state: 'ready' });
  await handlers.get('deskdive:stop')({}, { provider: 'codex', sessionId: 's2' });
  await handlers.get('deskdive:status')({}, { provider: 'codex', sessionId: 's2' });
  assert.deepEqual(calls.map((c) => c[0]), ['resume', 'stop', 'status']);
  assert.deepEqual(calls[0][1], { provider: 'claude', sessionId: 's1' });
});

test('an untrusted sender or a malformed identity is refused before the host', async () => {
  const untrusted = rig(false);
  await assert.rejects(untrusted.handlers.get('deskdive:resume')({}, { provider: 'claude', sessionId: 's1' }), /only available/);
  const trusted = rig();
  for (const bad of [null, {}, { provider: 'claude' }, { provider: 'claude', sessionId: '../x y' }, { provider: 5, sessionId: 's' }]) {
    await assert.rejects(trusted.handlers.get('deskdive:resume')({}, bad), /required/);
  }
  assert.equal(untrusted.calls.length + trusted.calls.length, 0);
});

test('unregister removes every channel', () => {
  const { handlers, unregister } = rig();
  unregister();
  assert.equal(handlers.size, 0);
});

test('setup reports binary, permissions and doctor; reveal opens only the input-monitoring pane', async () => {
  const handlers = new Map();
  let opened = 0;
  registerDeskDiveIpc({
    ipcMain: { handle: (c, f) => handlers.set(c, f), removeHandler: () => {} },
    host: {}, isTrustedSender: (e) => e.ok === true,
    resolveBinary: () => ({ ok: true, version: '0.3.0', problems: [], binaryPath: '/secret/path' }),
    permissionStatus: () => ({ accessibility: 'granted', screenRecording: 'denied' }),
    runDoctor: async () => ({ inputMonitoring: { ok: true } }),
    openInputMonitoring: async () => { opened += 1; return true; },
  });
  const setup = await handlers.get('deskdive:setup')({ ok: true });
  assert.deepEqual(setup, {
    binary: { ok: true, version: '0.3.0', problems: [] },
    permissions: { accessibility: 'granted', screenRecording: 'denied' },
    doctor: { inputMonitoring: { ok: true } },
  });
  assert.ok(!JSON.stringify(setup).includes('/secret/path'), 'the binary path must not reach the renderer');
  assert.equal(await handlers.get('deskdive:reveal-input-monitoring')({ ok: true }, 'ignored-arg'), true);
  assert.equal(opened, 1);
  await assert.rejects(handlers.get('deskdive:setup')({ ok: false }), /only available/);
  await assert.rejects(handlers.get('deskdive:reveal-input-monitoring')({ ok: false }), /only available/);
  assert.equal(opened, 1);
});

test('an unusable binary skips the doctor', async () => {
  const handlers = new Map();
  let doctorRuns = 0;
  registerDeskDiveIpc({
    ipcMain: { handle: (c, f) => handlers.set(c, f), removeHandler: () => {} },
    host: {}, isTrustedSender: () => true,
    resolveBinary: () => ({ ok: false, problems: ['binary_missing'] }),
    runDoctor: async () => { doctorRuns += 1; return {}; },
  });
  const setup = await handlers.get('deskdive:setup')({});
  assert.deepEqual(setup.binary, { ok: false, version: null, problems: ['binary_missing'] });
  assert.equal(setup.doctor, null);
  assert.equal(doctorRuns, 0);
});
