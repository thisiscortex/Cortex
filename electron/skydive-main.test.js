'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawn } = require('node:child_process');
const { createSkydiveController, launcherState } = require('./skydive-main');

// A stand-in Skydive that speaks the host protocol: token first, then state.
function fakeBundle() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-skydive-'));
  const exe = path.join(dir, 'Skydive.app', 'Contents', 'MacOS', 'Skydive');
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.writeFileSync(exe, `#!/usr/bin/env node
const net = require('node:net');
const c = net.connect(process.env.SKYDIVE_SETTINGS_SOCKET, () => {
  c.write(process.env.SKYDIVE_SETTINGS_TOKEN + '\\n');
  c.write(JSON.stringify({ sequence: -1, visible: true, working: true }) + '\\n');
});
c.on('data', (d) => { if (String(d).includes('"stop":true')) { c.write(JSON.stringify({ sequence: -1, visible: false }) + '\\n'); } });
c.on('close', () => process.exit(0));
`);
  fs.chmodSync(exe, 0o755);
  return path.join(dir, 'Skydive.app');
}

function harness(overrides = {}) {
  const events = [];
  const bundle = fakeBundle();
  const controller = createSkydiveController({
    ipcMain: { handle() {} },
    getAppUrl: () => 'http://localhost:3100/',
    platform: 'darwin',
    findSkydiveBundle: () => bundle,
    runningPids: async () => [],
    notify: (channel, payload) => events.push([channel, payload]),
    ...overrides,
  });
  return { controller, events };
}

const until = async (fn) => { for (let i = 0; i < 100; i += 1) { if (fn()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail('timeout'); };

test('launcherState follows ChatGPT precedence', () => {
  assert.equal(launcherState({ working: true, visible: true }), 'working');
  assert.equal(launcherState({ visible: true }), 'visible');
  assert.equal(launcherState({ returning: true }), 'returning');
  assert.equal(launcherState({}), 'closed');
});

test('launch hosts Skydive, tracks state, stop works, exit cleans up', async () => {
  const { controller, events } = harness();
  const result = await controller.launch({ host: true });
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'owned');
  await until(() => events.some(([, p]) => p.state === 'working'));
  assert.deepEqual(controller.stop(), { ok: true });
  await until(() => events.some(([, p]) => p.state === 'closed' && p.owned));
  controller.dispose();
  await until(() => !(events.at(-1)[1].owned));
});

test('a running external instance is re-opened, never double-spawned', async () => {
  let opened = 0;
  const { controller } = harness({ runningPids: async () => [4242], openBundle: async () => { opened += 1; } });
  const result = await controller.launch();
  assert.deepEqual([result.ok, result.mode, result.external], [true, 'external', true]);
  assert.equal(opened, 1);
});

test('missing install and non-mac fail closed', async () => {
  assert.equal((await harness({ findSkydiveBundle: () => null }).controller.launch()).reason, 'not_installed');
  assert.equal((await harness({ platform: 'win32' }).controller.launch()).reason, 'unsupported');
});

test('a peer that does not send the token is dropped and launch fails', async () => {
  const bundle = fakeBundle();
  fs.writeFileSync(path.join(bundle, 'Contents/MacOS/Skydive'), `#!/usr/bin/env node
const c = require('node:net').connect(process.env.SKYDIVE_SETTINGS_SOCKET, () => c.write('wrong\\n'));
setTimeout(() => {}, 20000);
`);
  const { controller } = harness({ findSkydiveBundle: () => bundle });
  const result = await controller.launch({ host: true });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'launch_failed');
});

test('default launch opens Skydive through LaunchServices without hosting', async () => {
  let opened = 0;
  const { controller } = harness({ openBundle: async () => { opened += 1; } });
  const result = await controller.launch();
  assert.deepEqual([result.ok, result.mode], [true, 'opened']);
  assert.equal(opened, 1);
});
