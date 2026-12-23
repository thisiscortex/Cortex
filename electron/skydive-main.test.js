'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawn } = require('node:child_process');
const { createSkydiveController, launcherState, openWindowsSkydive, WINDOWS_SKYDIVE_APP_ID } = require('./skydive-main');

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
    // Run the protocol stand-in through Node so the simulated macOS bundle is
    // executable on the physical Windows verification host too.
    spawn: (command, args, options) => spawn(process.execPath, [command, ...args], options),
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

test('the trusted renderer receives the Skydive bridge on Windows and macOS', () => {
  const preload = fs.readFileSync(path.join(__dirname, 'preload.js'), 'utf8');
  assert.match(preload, /process\.platform === 'darwin' \|\| process\.platform === 'win32'/);
  assert.match(preload, /status: \(\) => ipcRenderer\.invoke\('skydive:status'\)/);
  assert.match(preload, /launch: \(\) => ipcRenderer\.invoke\('skydive:launch'\)/);
});

test('launch hosts Skydive, tracks state, stop works, exit cleans up', {
  skip: process.platform === 'win32' && 'macOS unix-socket host protocol',
}, async () => {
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

test('missing macOS install and unsupported platforms fail closed', async () => {
  assert.equal((await harness({ findSkydiveBundle: () => null }).controller.launch()).reason, 'not_installed');
  assert.equal((await harness({ platform: 'linux' }).controller.launch()).reason, 'unsupported');
});

test('Windows status and launch target the installed Skydive app instead of Jarvis', async () => {
  let opened = null;
  const { controller } = harness({
    platform: 'win32',
    findWindowsSkydive: async () => WINDOWS_SKYDIVE_APP_ID,
    openWindowsApp: async (appId) => { opened = appId; },
  });
  const status = await controller.status();
  assert.deepEqual([status.supported, status.installed, status.external], [true, true, true]);
  const result = await controller.launch();
  assert.deepEqual([result.ok, result.mode, result.external], [true, 'windows-app', true]);
  assert.equal(opened, WINDOWS_SKYDIVE_APP_ID);
});

test('Windows without the Skydive package does not claim it is installed', async () => {
  const { controller } = harness({ platform: 'win32', findWindowsSkydive: async () => null });
  assert.equal((await controller.status()).installed, false);
  assert.equal((await controller.launch()).reason, 'not_installed');
});

test('Windows uses the host activation route instead of the shortcut-setup Start app', async () => {
  const opened = [];
  const { controller } = harness({
    platform: 'win32',
    findWindowsSkydive: async () => WINDOWS_SKYDIVE_APP_ID,
    openWindowsApp: (appId) => openWindowsSkydive(appId, {
      openExternal: async (url) => { opened.push(url); },
    }),
  });
  assert.equal((await controller.launch()).ok, true);
  assert.deepEqual(opened, ['codex://skydive']);
  await assert.rejects(openWindowsSkydive('unrelated-app', {
    openExternal: async (url) => { opened.push(url); },
  }), /Unrecognized Skydive application/);
  assert.equal(opened.length, 1);
});

test('Windows activation errors are reported as launch failures', async () => {
  const { controller } = harness({
    platform: 'win32',
    findWindowsSkydive: async () => WINDOWS_SKYDIVE_APP_ID,
    openWindowsApp: (appId) => openWindowsSkydive(appId, {
      openExternal: async () => { throw new Error('Protocol handler unavailable'); },
    }),
  });
  const result = await controller.launch();
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'launch_failed');
  assert.equal(result.message, 'Protocol handler unavailable');
});

test('a peer that does not send the token is dropped and launch fails', {
  skip: process.platform === 'win32' && 'macOS unix-socket host protocol',
}, async () => {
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
