'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  createAndroidEmulatorController,
  matchesOwnershipRecord,
  normalizeUiAutomatorXml,
  parseAdbDevices,
  parseAvdList,
  parsePointSize,
  resolveAndroidSdk,
} = require('./android-emulator-main');

const SDK = Object.freeze({ supported: true, reason: null, root: '/sdk', adb: '/sdk/adb', emulator: '/sdk/emulator' });
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function child() {
  const value = new EventEmitter();
  value.pid = 4242;
  value.stderr = new EventEmitter();
  value.stdin = { end(input) { value.stdinValue = input; } };
  value.killed = false;
  value.kill = () => { value.killed = true; value.emit('exit', 0); };
  return value;
}

function harness({ running = false, buildRunner, grpcTransport = null, ownershipFile = null, readProcessCommandLine, terminateOwnedProcess } = {}) {
  const handlers = new Map();
  const listeners = new Map();
  const calls = [];
  const children = [];
  const events = [];
  const timers = [];
  let booted = running;
  const execText = async (command, args, options) => {
    calls.push({ command, args, options });
    if (command === SDK.emulator && args[0] === '-list-avds') return { stdout: 'Pixel_9\nTablet_API_35\nFold_API_35\n', stderr: '' };
    if (args[0] === 'devices') return { stdout: booted ? 'List of devices attached\nemulator-5554 device product:sdk model:fixture\n' : 'List of devices attached\n', stderr: '' };
    if (args.includes('emu') && args.includes('avd') && args.includes('name')) return { stdout: 'Pixel_9\nOK\n', stderr: '' };
    if (args.includes('get-state')) return { stdout: 'device\n', stderr: '' };
    if (args.includes('getprop')) { booted = true; return { stdout: '1\n', stderr: '' }; }
    if (args.includes('wm') && args.includes('size')) return { stdout: 'Physical size: 1080x2400\n', stderr: '' };
    if (args.includes('uiautomator')) return { stdout: '<?xml version="1.0"?><node text="secret" content-desc="private" resource-id="app:id/submit" class="android.widget.Button" bounds="[10,20][110,70]" enabled="true" clickable="true"/>', stderr: '' };
    if (args.includes('kill')) { booted = false; return { stdout: 'OK\n', stderr: '' }; }
    return { stdout: '', stderr: '' };
  };
  const main = { isDestroyed: () => false, webContents: { id: 12, send: (channel, payload) => events.push({ channel, payload }) } };
  const controller = createAndroidEmulatorController({
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler), on: (channel, handler) => listeners.set(channel, handler) },
    getMainWindow: () => main,
    platform: 'win32', arch: 'x64', sdk: SDK,
    env: { Path: 'C:\\Windows\\System32', USERPROFILE: 'C:\\Users\\fixture', ELECTRON_ANDROID_EMULATOR_TOKEN: 'must-not-leak' },
    execText,
    execBuffer: async (command, args, options) => { calls.push({ command, args, options }); return { stdout: PNG, stderr: Buffer.alloc(0) }; },
    spawnProcess: (command, args, options) => { calls.push({ command, args, options }); const proc = child(); children.push(proc); return proc; },
    setTimer: (callback, delay) => { const timer = { callback, delay, cancelled: false, unref() {} }; timers.push(timer); return timer; },
    clearTimer: (timer) => { if (timer) timer.cancelled = true; },
    pause: async () => undefined,
    reserveGrpcPort: async () => grpcTransport ? 8556 : null,
    waitForGrpcEndpoint: async () => ({ port: 8556, token: 'fixture-grpc-token-1234' }),
    createGrpcTransport: () => grpcTransport,
    ownershipFile,
    ...(readProcessCommandLine ? { readProcessCommandLine } : {}),
    ...(terminateOwnedProcess ? { terminateOwnedProcess } : {}),
    ...(buildRunner ? { buildRunner } : {}),
  });
  return { controller, handlers, listeners, calls, children, events, timers, event: { sender: { id: 12 } } };
}

test('controller startup stays dormant until explicit attach', async () => {
  const h = harness();
  assert.equal(await h.controller.reapOrphans(), 0);
  await h.controller.startBridge();
  assert.equal(h.calls.length, 0);
  assert.equal(h.children.length, 0);
  assert.equal(h.controller.status('session:codex:dormant').attachment, null);
  await h.controller.attach('session:codex:dormant', 'Pixel_9');
  assert.equal(h.calls.filter((call) => call.command === SDK.emulator && call.args?.[0] === '@Pixel_9').length, 1);
  await h.controller.dispose();
});

test('owned AVD receipt is exact, reaped after a crash, and removed after proof', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-android-owned-'));
  const ownershipFile = path.join(directory, 'owned.json');
  try {
    const first = harness({ ownershipFile });
    await first.controller.attach('session:codex:receipt', 'Pixel_9');
    const receipt = JSON.parse(fs.readFileSync(ownershipFile, 'utf8'));
    assert.equal(receipt.schemaVersion, 1);
    assert.equal(receipt.records.length, 1);
    assert.equal(receipt.records[0].pid, 4242);
    assert.equal(receipt.records[0].serial, 'emulator-5554');
    assert.ok(first.calls.find((call) => call.command === SDK.emulator && call.args?.[0] === '@Pixel_9').args.includes(receipt.records[0].marker));

    const record = receipt.records[0];
    const command = `/sdk/qemu-system-x86_64 @${record.avd} -no-window -no-audio -no-boot-anim -port 5554 -prop ${record.marker}`;
    const signals = [];
    let running = true;
    const second = harness({
      ownershipFile,
      readProcessCommandLine: () => running ? command : null,
      terminateOwnedProcess: (...args) => { signals.push(args); running = false; },
    });
    assert.equal(await second.controller.reapOrphans(), 1);
    assert.deepEqual(signals, [[4242, 'SIGTERM', 'win32']]);
    assert.equal(fs.existsSync(ownershipFile), false);
    await second.controller.dispose();
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('unproven owned AVD shutdown escalates to SIGKILL and retains its recovery receipt', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-android-stubborn-'));
  const ownershipFile = path.join(directory, 'owned.json');
  try {
    const first = harness({ ownershipFile });
    await first.controller.attach('session:codex:stubborn', 'Pixel_9');
    const [record] = JSON.parse(fs.readFileSync(ownershipFile, 'utf8')).records;
    const command = `/sdk/qemu-system-x86_64 @${record.avd} -no-window -no-audio -no-boot-anim -port 5554 -prop ${record.marker}`;
    const signals = [];
    const second = harness({
      ownershipFile,
      readProcessCommandLine: () => command,
      terminateOwnedProcess: (...args) => { signals.push(args); },
    });

    await assert.rejects(
      second.controller.reapOrphans(),
      (error) => error.code === 'ANDROID_EMULATOR_SHUTDOWN_UNPROVEN',
    );
    assert.deepEqual(signals, [
      [4242, 'SIGTERM', 'win32'],
      [4242, 'SIGKILL', 'win32'],
    ]);
    assert.deepEqual(JSON.parse(fs.readFileSync(ownershipFile, 'utf8')).records, [record]);
    await second.controller.dispose();
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('normal owned AVD release removes its recovery receipt', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-android-release-'));
  const ownershipFile = path.join(directory, 'owned.json');
  try {
    const h = harness({ ownershipFile });
    await h.controller.attach('session:codex:release-receipt', 'Pixel_9');
    assert.equal(fs.existsSync(ownershipFile), true);
    await h.controller.release('session:codex:release-receipt');
    assert.equal(fs.existsSync(ownershipFile), false);
    await h.controller.dispose();
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('ownership proof fails closed for a reused pid or unowned emulator', () => {
  const record = { pid: 4242, marker: 'qemu.cortex.owner=11111111-1111-4111-8111-111111111111', avd: 'Pixel_9', serial: 'emulator-5554', startedAt: new Date().toISOString() };
  assert.equal(matchesOwnershipRecord('/sdk/qemu-system-x86_64 @Pixel_9 -no-window -no-audio -port 5554', record), false);
  assert.equal(matchesOwnershipRecord(`/sdk/qemu-system-x86_64 @Other -no-window -no-audio -port 5554 ${record.marker}`, record), false);
});

test('Android SDK and device parsers are bounded and Windows ARM64 fails closed', () => {
  assert.deepEqual(parseAvdList('Pixel_9\n../bad\nPixel_9\nTablet API 35\n'), ['Pixel_9', 'Tablet API 35']);
  assert.deepEqual(parseAdbDevices('List of devices attached\nemulator-5554 device product:x\nemulator-5556 offline\nphone device\n'), [
    { serial: 'emulator-5554', state: 'device' }, { serial: 'emulator-5556', state: 'offline' },
  ]);
  assert.deepEqual(parsePointSize('Physical size: 1080x2400\nOverride size: 540x1200'), { width: 540, height: 1200 });
  assert.equal(resolveAndroidSdk({ platform: 'win32', arch: 'arm64', env: {}, home: 'C:\\Users\\x' }).supported, false);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-android-sdk-win-'));
  try {
    fs.mkdirSync(path.join(root, 'platform-tools'), { recursive: true });
    fs.mkdirSync(path.join(root, 'emulator'), { recursive: true });
    fs.writeFileSync(path.join(root, 'platform-tools', 'adb.exe'), 'fixture');
    fs.writeFileSync(path.join(root, 'emulator', 'emulator.exe'), 'fixture');
    const windows = resolveAndroidSdk({ platform: 'win32', arch: 'x64', env: { ANDROID_SDK_ROOT: root }, home: 'C:\\Users\\x' });
    assert.equal(windows.supported, true);
    assert.match(windows.adb, /adb\.exe$/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('pre-existing AVD is attached without shutdown ownership and emits bounded PNG frames', async () => {
  const h = harness({ running: true });
  const status = await h.controller.attach('session:codex:android-1', 'Pixel_9');
  assert.equal(status.attachment.device.serial, 'emulator-5554');
  assert.equal(status.attachment.bootedByCortex, false);
  assert.deepEqual(status.attachment.pointSize, { width: 1080, height: 2400 });
  const frameTimer = h.controller.status('session:codex:android-1').attachment.streaming;
  assert.equal(frameTimer, true);
  await h.controller.dispose();
  assert.equal(h.calls.some((call) => call.args?.includes('kill')), false);
});

test('Cortex starts, controls and releases one owned AVD with typed text kept off argv', async () => {
  const h = harness();
  const status = await h.handlers.get('android-emulator:attach')(h.event, { owner: 'session:claude:android-2', avd: 'Pixel_9' });
  assert.equal(status.attachment.bootedByCortex, true);
  assert.ok(h.calls.some((call) => call.command === SDK.emulator && call.args.includes('-no-window')));
  assert.equal(h.calls.find((call) => call.command === SDK.emulator).options.env.ELECTRON_ANDROID_EMULATOR_TOKEN, undefined);
  await h.controller.tap({ owner: 'session:claude:android-2', x: 10, y: 20 });
  await h.controller.pressKey({ owner: 'session:claude:android-2', key: 'enter' });
  assert.ok(h.calls.some((call) => call.args?.includes('KEYCODE_ENTER')));
  await assert.rejects(
    h.controller.pressKey({ owner: 'session:claude:android-2', key: 'not-a-key' }),
    (error) => error.code === 'ANDROID_EMULATOR_INVALID_KEY',
  );
  const typing = h.controller.typeText({ owner: 'session:claude:android-2', text: "private text's" });
  const inputChild = h.children.at(-1);
  assert.equal(h.calls.at(-1).args.includes("private text's"), false);
  assert.match(inputChild.stdinValue, /^input text /);
  inputChild.emit('exit', 0);
  await typing;
  await h.controller.release('session:claude:android-2');
  assert.ok(h.calls.some((call) => call.args?.includes('kill')));
  await h.controller.dispose();
});

test('idle lifecycle schedules owned cleanup, activation cancels it, and detached ownership stays exclusive', async () => {
  const h = harness();
  const owner = 'session:codex:android-idle';
  await h.controller.attach(owner, 'Pixel_9');

  h.controller.deactivate(owner);
  const deactivatedTimer = h.timers.findLast((timer) => timer.delay === 600_000);
  assert.ok(deactivatedTimer);
  assert.equal(deactivatedTimer.cancelled, false);
  await h.controller.activate(owner);
  assert.equal(deactivatedTimer.cancelled, true);
  deactivatedTimer.callback();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.controller.status(owner).attachment.device.id, 'Pixel_9');
  assert.equal(h.calls.some((call) => call.args?.includes('kill')), false);

  h.controller.suspend(owner);
  const suspendedTimer = h.timers.findLast((timer) => timer.delay === 600_000 && timer !== deactivatedTimer);
  assert.ok(suspendedTimer);
  assert.equal(suspendedTimer.cancelled, false);
  await h.controller.activate(owner);
  assert.equal(suspendedTimer.cancelled, true);

  h.controller.detach(owner);
  const detachedTimer = h.timers.findLast((timer) => timer.delay === 600_000 && timer !== suspendedTimer);
  assert.ok(detachedTimer);
  assert.equal(detachedTimer.cancelled, false);
  await assert.rejects(
    h.controller.attach('session:codex:android-other', 'Pixel_9'),
    (error) => error.code === 'ANDROID_EMULATOR_DEVICE_BUSY',
  );
  detachedTimer.callback();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.controller.status(owner).attachment, null);
  assert.equal(h.calls.some((call) => call.args?.includes('kill')), true);
  await h.controller.dispose();

  const external = harness({ running: true });
  await external.controller.attach('session:codex:external-idle', 'Pixel_9');
  external.controller.deactivate('session:codex:external-idle');
  const externalTimer = external.timers.findLast((timer) => timer.delay === 600_000);
  assert.ok(externalTimer);
  externalTimer.callback();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(external.controller.status('session:codex:external-idle').attachment, null);
  assert.equal(external.calls.some((call) => call.args?.includes('kill')), false);
  await external.controller.dispose();
});

test('dispose stops only Cortex-owned AVDs and is idempotent', async () => {
  const h = harness({ running: true });
  await h.controller.attach('session:codex:external', 'Pixel_9');
  await h.controller.attach('session:codex:owned', 'Tablet_API_35');

  await h.controller.dispose();
  const emulatorKills = h.calls.filter((call) => call.args?.includes('emu') && call.args?.includes('kill'));
  assert.deepEqual(emulatorKills.map((call) => call.args[1]), ['emulator-5556']);
  const callCount = h.calls.length;
  await h.controller.dispose();
  assert.equal(h.calls.length, callCount);
});

test('failed dispose retains attachment and receipt so graceful quit can retry', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-android-dispose-retry-'));
  const ownershipFile = path.join(directory, 'owned.json');
  try {
    let running = true;
    let command = null;
    const signals = [];
    const h = harness({
      ownershipFile,
      readProcessCommandLine: () => running ? command : null,
      terminateOwnedProcess: (...args) => { signals.push(args); },
    });
    await h.controller.attach('session:codex:dispose-retry', 'Pixel_9');
    const [record] = JSON.parse(fs.readFileSync(ownershipFile, 'utf8')).records;
    command = `/sdk/qemu-system-x86_64 @${record.avd} -no-window -no-audio -no-boot-anim -port 5554 -prop ${record.marker}`;

    await assert.rejects(
      h.controller.dispose(),
      (error) => error.code === 'ANDROID_EMULATOR_SHUTDOWN_UNPROVEN',
    );
    assert.equal(h.controller.status('session:codex:dispose-retry').attachment.device.id, 'Pixel_9');
    assert.equal(fs.existsSync(ownershipFile), true);
    assert.deepEqual(signals.map((entry) => entry[1]), ['SIGTERM', 'SIGKILL']);

    running = false;
    await h.controller.dispose();
    assert.equal(h.controller.status('session:codex:dispose-retry').attachment, null);
    assert.equal(fs.existsSync(ownershipFile), false);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('Cortex-owned AVD uses authenticated gRPC streaming, newest-frame acknowledgement and Unicode clipboard', async () => {
  const streams = [];
  const grpcCalls = [];
  const grpcTransport = {
    streamScreenshots(options) { const stream = { ...options, stopped: false }; streams.push(stream); return () => { stream.stopped = true; }; },
    setClipboard: async (text) => { grpcCalls.push(['clipboard', text]); },
    screenshotPng: async () => PNG,
    close: () => { grpcCalls.push(['close']); },
  };
  const h = harness({ grpcTransport });
  const owner = 'session:codex:android-grpc';
  const status = await h.controller.attach(owner, 'Pixel_9');
  assert.equal(status.attachment.frameTransport, 'grpc');
  assert.equal(status.attachment.unicodeKeyboard, true);
  const launch = h.calls.find((call) => call.command === SDK.emulator && call.args?.[0] === '@Pixel_9');
  assert.deepEqual(launch.args.slice(-3), ['-grpc', '8556', '-grpc-use-token']);
  streams[0].onFrame({ bytes: Buffer.alloc(6), width: 2, height: 1, seq: 1 });
  streams[0].onFrame({ bytes: Buffer.alloc(6, 2), width: 2, height: 1, seq: 2 });
  streams[0].onFrame({ bytes: Buffer.alloc(6, 3), width: 2, height: 1, seq: 3 });
  let frames = h.events.filter((entry) => entry.channel === 'android-emulator:frame');
  assert.equal(frames.length, 1);
  h.listeners.get('android-emulator:frame-presented')(h.event, { owner, sequence: String(frames[0].payload.sequence) });
  assert.equal(h.events.filter((entry) => entry.channel === 'android-emulator:frame').length, 1);
  h.listeners.get('android-emulator:frame-presented')(h.event, { owner, sequence: frames[0].payload.sequence });
  frames = h.events.filter((entry) => entry.channel === 'android-emulator:frame');
  assert.equal(frames.length, 2);
  assert.equal(frames[1].payload.sourceSequence, 3);
  await h.controller.typeText({ owner, text: 'Français' });
  const ascii = h.controller.typeText({ owner, text: 'hello' });
  h.children.at(-1).emit('exit', 0);
  await ascii;
  await h.controller.pressKey({ owner, key: 'enter' });
  assert.deepEqual(grpcCalls.slice(0, 1), [['clipboard', 'Français']]);
  assert.ok(h.calls.some((call) => call.args?.includes('keycombination') && call.args?.includes('113') && call.args?.includes('50')));
  assert.ok(h.calls.some((call) => call.args?.includes('KEYCODE_ENTER')));
  await h.controller.suspend(owner);
  assert.equal(streams[0].stopped, true);
  await h.controller.release(owner);
  assert.ok(grpcCalls.some(([method]) => method === 'close'));
  await h.controller.dispose();
});

test('platform suspension preserves an owned AVD and resumes its attachment without reboot', async () => {
  const h = harness();
  const owner = 'session:codex:android-switch';
  await h.controller.attach(owner, 'Pixel_9');
  const spawnCount = h.calls.filter((call) => call.command === SDK.emulator).length;
  const suspended = await h.handlers.get('android-emulator:suspend')(h.event, { owner });
  assert.equal(suspended.attachment.device.id, 'Pixel_9');
  assert.equal(suspended.attachment.streaming, false);
  assert.equal(h.calls.some((call) => call.args?.includes('kill')), false);
  await assert.rejects(
    h.controller.tap({ owner, x: 10, y: 20 }),
    (error) => error.code === 'ANDROID_EMULATOR_NOT_ATTACHED',
  );
  const resumed = await h.controller.activate(owner);
  assert.equal(resumed.attachment.device.id, 'Pixel_9');
  assert.equal(resumed.attachment.streaming, true);
  assert.equal(h.calls.filter((call) => call.command === SDK.emulator).length, spawnCount);
  await h.controller.release(owner);
  await h.controller.dispose();
});

test('UIAutomator projection omits text and content descriptions', () => {
  const elements = normalizeUiAutomatorXml('<node text="account@example.com" content-desc="Balance 500" resource-id="app:id/value" class="android.widget.TextView" bounds="[1,2][101,52]" enabled="true" clickable="false"/>', 'generation-1');
  assert.deepEqual(elements, [{
    ref: 'agenerati-1', role: 'TextView', identifier: 'app:id/value',
    frame: { x: 1, y: 2, width: 100, height: 50 }, enabled: true, clickable: false, focusable: false,
  }]);
  assert.equal(JSON.stringify(elements).includes('account@example.com'), false);
  assert.equal(JSON.stringify(elements).includes('Balance 500'), false);
});

test('one-use approved capability starts Android build job and emits launch after readback', async () => {
  const h = harness({
    running: true,
    buildRunner: async ({ onPhase }) => {
      onPhase('building'); onPhase('installing'); onPhase('launching'); onPhase('completed');
      return { project: '.', packageName: 'com.example.fixture', activity: 'com.example.fixture.MainActivity', launched: true };
    },
  });
  const owner = 'session:codex:android-build';
  await h.controller.attach(owner, 'Pixel_9');
  const origin = await h.controller.startBridge();
  const post = async (route, token, body) => {
    const response = await fetch(`${origin}${route}`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const minted = await post('/v1/capability', h.controller.bridgeLaunchToken(), {
    owner, turnId: 'android-build-turn', workspaceRoot: '/tmp/android-project', mutations: true,
  });
  assert.equal((await post('/v1/action', minted.body.token, { action: 'build_start', args: {} })).status, 403);
  assert.equal((await post('/v1/approve-build', h.controller.bridgeLaunchToken(), {
    token: minted.body.token, turnId: 'android-build-turn', workspaceRoot: '/tmp/android-project',
  })).status, 200);
  const started = await post('/v1/action', minted.body.token, { action: 'build_start', args: {} });
  assert.equal(started.body.result.state, 'running');
  await new Promise((resolve) => setImmediate(resolve));
  const completed = await post('/v1/action', minted.body.token, { action: 'build_status', args: {} });
  assert.equal(completed.body.result.state, 'succeeded');
  assert.ok(h.events.some((event) => event.channel === 'android-emulator:launched' && event.payload.packageName === 'com.example.fixture'));
  await h.controller.release(owner);
  await h.controller.dispose();
});

test('two Android attachments are retained and the third is refused', async () => {
  const h = harness();
  await h.controller.attach('session:codex:one', 'Pixel_9');
  await h.controller.attach('session:codex:two', 'Tablet_API_35');
  await assert.rejects(
    h.controller.attach('session:codex:three', 'Fold_API_35'),
    (error) => error.code === 'ANDROID_EMULATOR_LIMIT',
  );
  await h.controller.dispose();
});
