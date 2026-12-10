'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  createIosSimulatorController,
  parseAvailableDevices,
  parsePointSize,
  resolveAxeBinary,
} = require('./ios-simulator-main');

const UDID = '862CE249-F137-447D-AFB6-5B758665638B';

function inventory(state = 'Shutdown', devices = [{ udid: UDID, name: 'iPhone 18 Pro' }]) {
  return JSON.stringify({
    devices: {
      'com.apple.CoreSimulator.SimRuntime.iOS-27-0': devices.map((device) => ({
        udid: device.udid,
        name: device.name,
        state,
        isAvailable: true,
        dataPath: '/must-not-cross-the-boundary',
      })),
    },
  });
}

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = { end(value) { child.stdinValue = value; } };
  child.killed = false;
  child.kill = () => { child.killed = true; child.emit('exit', null, 'SIGTERM'); };
  return child;
}

function harness({ initialState = 'Shutdown', platform = 'darwin', axePath = '/fixed/axe', devices, extraExec } = {}) {
  const handlers = new Map();
  const calls = [];
  const children = [];
  const sent = [];
  let state = initialState;
  const main = { isDestroyed: () => false, webContents: { id: 7, send: (channel, payload) => sent.push({ channel, payload }) } };
  const exec = async (command, args, options = {}) => {
    calls.push({ command, args });
    if (command === '/usr/bin/xcrun' && args.join(' ') === 'simctl list devices available --json') {
      return { stdout: inventory(state, devices), stderr: '' };
    }
    if (command === '/usr/bin/xcrun' && args[1] === 'boot') state = 'Booted';
    if (command === '/fixed/axe' && args[0] === 'describe-ui') {
      return { stdout: JSON.stringify([{ frame: { width: 402, height: 874 } }]), stderr: '' };
    }
    if (extraExec) {
      const result = await extraExec(command, args, options);
      if (result) return result;
    }
    return { stdout: '', stderr: '' };
  };
  const controller = createIosSimulatorController({
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    getMainWindow: () => main,
    platform,
    axePath,
    exec,
    spawnProcess: (command, args) => {
      calls.push({ command: command === '/fixed/axe' ? '/fixed/axe:spawn' : command, args, spawned: true });
      const child = fakeChild();
      children.push(child);
      return child;
    },
    setTimer: (callback) => ({ callback }),
    clearTimer: () => undefined,
  });
  return { controller, handlers, calls, children, sent, event: { sender: { id: 7 } } };
}

test('device parsing exposes only bounded display facts', () => {
  assert.deepEqual(parseAvailableDevices(inventory('Booted')), [{
    udid: UDID,
    name: 'iPhone 18 Pro',
    runtime: 'iOS 27.0',
    state: 'Booted',
  }]);
  assert.deepEqual(parsePointSize(JSON.stringify([{ frame: { width: 402, height: 874 } }])), { width: 402, height: 874 });
  assert.equal(parsePointSize('not json'), null);
});

test('attach boots only a shutdown device and starts a session-bound stream', async () => {
  const h = harness();
  const status = await h.handlers.get('ios-simulator:attach')(h.event, { owner: 'session:codex:session-1', udid: UDID });
  assert.equal(status.attachment.device.state, 'Booted');
  assert.equal(status.attachment.bootedByCortex, true);
  assert.equal(status.attachment.interactive, true);
  assert.deepEqual(status.attachment.pointSize, { width: 402, height: 874 });
  assert.ok(h.calls.some((call) => call.command === '/usr/bin/xcrun' && call.args[1] === 'boot'));
  assert.ok(h.calls.some((call) => call.command === '/fixed/axe:spawn' && call.args[0] === 'stream-video'));
  const jpeg = Buffer.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
  h.children[0].stdout.emit('data', jpeg.subarray(0, 3));
  h.children[0].stdout.emit('data', jpeg.subarray(3));
  assert.equal(h.sent.at(-1).channel, 'ios-simulator:frame');
  assert.deepEqual(h.sent.at(-1).payload.bytes, jpeg);
  const detached = h.controller.detach('session:codex:session-1');
  assert.equal(detached.attachment, null);
  const reattached = await h.controller.attach('session:codex:session-1', UDID);
  assert.equal(reattached.attachment.bootedByCortex, true, 'reattaching the same device retains Cortex ownership');
  await h.controller.dispose();
  assert.ok(h.calls.some((call) => call.command === '/usr/bin/xcrun' && call.args[1] === 'shutdown'));
});

test('platform suspension preserves and resumes the same iOS attachment', async () => {
  const h = harness();
  const owner = 'session:codex:ios-switch';
  await h.controller.attach(owner, UDID);
  const bootCount = h.calls.filter((call) => call.command === '/usr/bin/xcrun' && call.args[1] === 'boot').length;
  const suspended = await h.handlers.get('ios-simulator:suspend')(h.event, { owner });
  assert.equal(suspended.attachment.device.udid, UDID);
  assert.equal(suspended.attachment.streaming, false);
  assert.equal(h.calls.some((call) => call.command === '/usr/bin/xcrun' && call.args[1] === 'shutdown'), false);
  await assert.rejects(
    h.controller.tap({ owner, x: 10, y: 20 }),
    (error) => error.code === 'IOS_SIMULATOR_NOT_ATTACHED',
  );
  const resumed = await h.controller.activate(owner);
  assert.equal(resumed.attachment.device.udid, UDID);
  assert.equal(resumed.attachment.streaming, true);
  assert.equal(h.calls.filter((call) => call.command === '/usr/bin/xcrun' && call.args[1] === 'boot').length, bootCount);
  await h.controller.dispose();
});

test('an already booted device is never claimed for automatic quit shutdown', async () => {
  const h = harness({ initialState: 'Booted' });
  await h.controller.attach('session:claude:session-2', UDID);
  await h.controller.dispose();
  assert.equal(h.calls.some((call) => call.command === '/usr/bin/xcrun' && call.args[1] === 'shutdown'), false);
});

test('session release frees its slot and shuts down only a Cortex-booted device', async () => {
  const owned = harness();
  await owned.controller.attach('session:codex:owned', UDID);
  const releasedOwned = await owned.handlers.get('ios-simulator:release')(
    owned.event,
    { owner: 'session:codex:owned' },
  );
  assert.equal(releasedOwned.attachment, null);
  assert.ok(owned.calls.some((call) => call.command === '/usr/bin/xcrun' && call.args[1] === 'shutdown'));
  await owned.controller.dispose();

  const external = harness({ initialState: 'Booted' });
  await external.controller.attach('session:claude:external', UDID);
  const releasedExternal = await external.controller.release('session:claude:external');
  assert.equal(releasedExternal.attachment, null);
  assert.equal(external.calls.some((call) => call.command === '/usr/bin/xcrun' && call.args[1] === 'shutdown'), false);
  await external.controller.dispose();
});

test('four independent owners are retained, the fifth is refused, and release restores capacity', async () => {
  const devices = Array.from({ length: 5 }, (_, index) => ({
    udid: `862CE249-F137-447D-AFB6-5B75866563${80 + index}`,
    name: `iPhone fixture ${index + 1}`,
  }));
  const h = harness({ initialState: 'Booted', devices });
  for (let index = 0; index < 4; index += 1) {
    const status = await h.controller.attach(`session:codex:session-${index}`, devices[index].udid);
    assert.equal(status.attachment.device.udid, devices[index].udid);
  }
  await assert.rejects(
    h.controller.attach('session:codex:session-4', devices[4].udid),
    (error) => error.code === 'IOS_SIMULATOR_LIMIT',
  );
  await h.controller.release('session:codex:session-0');
  const replacement = await h.controller.attach('session:codex:session-4', devices[4].udid);
  assert.equal(replacement.attachment.device.udid, devices[4].udid);
  assert.equal(h.controller.status('session:codex:session-1').attachment.device.udid, devices[1].udid);
  await h.controller.dispose();
});

test('IPC is sender-bound and input is range-checked with typed text kept off argv', async () => {
  const h = harness({ initialState: 'Booted' });
  await assert.rejects(
    h.handlers.get('ios-simulator:list')({ sender: { id: 99 } }, {}),
    (error) => error.code === 'IOS_SIMULATOR_FORBIDDEN',
  );
  await h.controller.attach('session:codex:session-3', UDID);
  await h.controller.pressKey({ owner: 'session:codex:session-3', key: 'backspace' });
  assert.ok(h.calls.some((call) => call.command === '/fixed/axe' && call.args[0] === 'key' && call.args[1] === '42'));
  await assert.rejects(
    h.controller.pressKey({ owner: 'session:codex:session-3', key: 'not-a-key' }),
    (error) => error.code === 'IOS_SIMULATOR_INVALID_KEY',
  );
  await assert.rejects(
    h.controller.tap({ owner: 'session:codex:session-3', x: 999, y: 10 }),
    (error) => error.code === 'IOS_SIMULATOR_INVALID_COORDINATE',
  );
  const typing = h.controller.typeText({ owner: 'session:codex:session-3', text: 'private text' });
  const typeChild = h.children.at(-1);
  const typeSpawn = h.calls.filter((call) => call.command === '/fixed/axe:spawn').at(-1);
  assert.deepEqual(typeSpawn.args.slice(0, 2), ['type', '--stdin']);
  assert.equal(typeSpawn.args.includes('private text'), false);
  assert.equal(typeChild.stdinValue, 'private text');
  typeChild.emit('exit', 0);
  await typing;
  const unicodeTyping = h.controller.typeText({ owner: 'session:codex:session-3', text: 'Bonjour' });
  const pasteboardChild = h.children.at(-1);
  assert.equal(pasteboardChild.stdinValue, 'Bonjour');
  assert.ok(h.calls.some((call) => call.command === '/usr/bin/xcrun' && call.spawned && call.args.join(' ') === `simctl pbcopy ${UDID}`));
  pasteboardChild.emit('exit', 0);
  await unicodeTyping;
  assert.ok(h.calls.some((call) => call.command === '/fixed/axe' && call.args.join(' ').startsWith('key-combo --modifiers 227 --key 25')));
  await h.controller.dispose();
});

test('non-macOS status is explicit and does not probe Xcode', async () => {
  const h = harness({ platform: 'win32', axePath: null });
  assert.equal(h.controller.status('draft:codex').available, false);
  const listed = await h.handlers.get('ios-simulator:list')(h.event, {});
  assert.deepEqual(listed.devices, []);
  assert.equal(h.calls.length, 0);
  await h.controller.dispose();
});

test('packaged helper resolution refuses mutable development overrides', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ios-resolver-'));
  try {
    const packaged = path.join(root, 'standalone', 'ios-simulator', 'axe');
    const override = path.join(root, 'override-axe');
    fs.mkdirSync(path.dirname(packaged), { recursive: true });
    fs.writeFileSync(packaged, '#!/bin/sh\n'); fs.chmodSync(packaged, 0o755);
    fs.writeFileSync(override, '#!/bin/sh\n'); fs.chmodSync(override, 0o755);
    assert.equal(resolveAxeBinary({ packaged: true, resourcesPath: root, env: { CORTEX_IOS_SIMULATOR_AXE: override, PATH: '' } }), fs.realpathSync(packaged));
    fs.unlinkSync(packaged);
    assert.equal(resolveAxeBinary({ packaged: true, resourcesPath: root, env: { CORTEX_IOS_SIMULATOR_AXE: override, PATH: '' } }), null);
    assert.equal(resolveAxeBinary({ packaged: false, resourcesPath: '', dirname: root, env: { CORTEX_IOS_SIMULATOR_AXE: override, PATH: '' } }), fs.realpathSync(override));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('draft attachment adopts once and the host scopes agent status to the durable owner', async () => {
  const h = harness({ initialState: 'Booted' });
  await h.controller.attach('draft:codex', UDID);
  const adopted = await h.controller.adopt('draft:codex', 'session:codex:durable-1');
  assert.equal(adopted.attachment.device.udid, UDID);
  assert.equal(h.controller.status('draft:codex').attachment, null);
  await assert.rejects(
    h.controller.adopt('session:codex:durable-1', 'session:codex:durable-2'),
    (error) => error.code === 'IOS_SIMULATOR_INVALID_ADOPTION',
  );

  const origin = await h.controller.startBridge();
  const capabilityResponse = await fetch(`${origin}/v1/capability`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${h.controller.bridgeLaunchToken()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ owner: 'session:codex:durable-1', turnId: 'turn-1', workspaceRoot: '/tmp/project', mutations: true }),
  });
  const capability = await capabilityResponse.json();
  assert.equal(capability.available, true);
  const statusResponse = await fetch(`${origin}/v1/action`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${capability.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'status', args: {} }),
  });
  const status = await statusResponse.json();
  assert.equal(status.ok, true);
  assert.equal(status.result.device.udid, UDID);
  await h.controller.dispose();
});

test('approved turn capability starts a bounded build job and emits launch only after readback', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ios-controller-build-'));
  try {
    fs.mkdirSync(path.join(root, 'Fixture.xcodeproj'));
    const h = harness({
      initialState: 'Booted',
      extraExec: async (command, args) => {
        if (command === '/usr/bin/xcodebuild' && args.includes('-list')) {
          return { stdout: JSON.stringify({ project: { schemes: ['Fixture'] } }), stderr: '' };
        }
        if (command === '/usr/bin/xcodebuild' && args.includes('build')) {
          const derived = args[args.indexOf('-derivedDataPath') + 1];
          const app = path.join(derived, 'Build', 'Products', 'Debug-iphonesimulator', 'Fixture.app');
          fs.mkdirSync(app, { recursive: true });
          fs.writeFileSync(path.join(app, 'Info.plist'), 'fixture');
          return { stdout: '', stderr: '' };
        }
        if (command === '/usr/bin/plutil') return { stdout: 'com.example.fixture\n', stderr: '' };
        return null;
      },
    });
    const owner = 'session:codex:build-session';
    await h.controller.attach(owner, UDID);
    const origin = await h.controller.startBridge();
    const mintedResponse = await fetch(`${origin}/v1/capability`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${h.controller.bridgeLaunchToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ owner, turnId: 'build-turn', workspaceRoot: root, mutations: true }),
    });
    const minted = await mintedResponse.json();
    const approvalResponse = await fetch(`${origin}/v1/approve-build`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${h.controller.bridgeLaunchToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: minted.token, turnId: 'build-turn', workspaceRoot: root }),
    });
    assert.equal(approvalResponse.status, 200);
    const invoke = async (action, args = {}) => {
      const response = await fetch(`${origin}/v1/action`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${minted.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, args }),
      });
      return response.json();
    };
    const started = await invoke('build_start');
    assert.equal(started.ok, true);
    assert.equal(started.result.state, 'running');
    let status = null;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      status = (await invoke('build_status')).result;
      if (status?.state !== 'running') break;
    }
    assert.equal(status.state, 'succeeded');
    assert.equal(status.result.bundleId, 'com.example.fixture');
    const launched = h.sent.find((event) => event.channel === 'ios-simulator:launched');
    assert.equal(launched.payload.owner, owner);
    assert.equal(launched.payload.scheme, 'Fixture');
    await h.controller.dispose();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('inventory failure becomes a guided setup state instead of a thrown error', async () => {
  const failing = (developerDir, stderr, xcodeInstalled) => {
    const handlers = new Map();
    const main = { isDestroyed: () => false, webContents: { id: 7, send() {} } };
    const exec = async (command, args) => {
      if (command === '/usr/bin/xcode-select') {
        if (developerDir === null) throw Object.assign(new Error('x'), { detail: 'no developer tools were found' });
        return { stdout: `${developerDir}\n`, stderr: '' };
      }
      throw Object.assign(new Error('The iOS Simulator command failed.'), { detail: stderr });
    };
    createIosSimulatorController({
      ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
      getMainWindow: () => main, platform: 'darwin', axePath: null, exec, xcodeInstalled: () => xcodeInstalled,
    });
    return handlers.get('ios-simulator:list')({ sender: { id: 7 } }, {});
  };
  assert.equal((await failing(null, '', false)).setup.state, 'no-xcode');
  assert.equal((await failing('/Library/Developer/CommandLineTools', 'unable to find utility "simctl"', false)).setup.state, 'no-xcode');
  assert.equal((await failing('/Library/Developer/CommandLineTools', 'unable to find utility "simctl"', true)).setup.state, 'select-xcode');
  assert.equal((await failing('/Applications/Xcode.app/Contents/Developer', 'You have not agreed to the Xcode license', true)).setup.state, 'license');
  const unknown = await failing('/Applications/Xcode.app/Contents/Developer', 'boom', true);
  assert.deepEqual([unknown.setup.state, unknown.setup.detail, unknown.devices], ['error', 'boom', []]);
});

test('empty inventory reports a missing runtime', async () => {
  const h = harness({ devices: [] });
  const listed = await h.handlers.get('ios-simulator:list')(h.event, {});
  assert.equal(listed.setup.state, 'no-runtime');
  await h.controller.dispose();
});

test('boot failure carries the redacted reason to the pane', async () => {
  const h = harness({
    extraExec: async (command, args) => {
      if (command === '/usr/bin/xcrun' && args[1] === 'boot') {
        throw Object.assign(new Error('The iOS Simulator command failed.'), { detail: 'Unable to boot: runtime profile not found' });
      }
      return null;
    },
  });
  await assert.rejects(
    h.controller.attach('session:codex:boot-fail', UDID),
    (error) => /Could not start this simulator: Unable to boot: runtime profile not found/.test(error.message),
  );
  await h.controller.dispose();
});
