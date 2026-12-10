'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const test = require('node:test');
const { createInstalledAppPortableStorage } = require('./installed-app-portable-storage');
const { createInstalledAppNativeBroker } = require('./installed-app-native-broker');
const { connectNativeBridge, installNativeBridgeMain, IPC_CHANNEL } = require('./installed-app-native-bridge');

function fixture() {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-native-broker-'));
  const stateRoot = path.join(temporaryRoot, 'state');
  const appId = 'a2345678-1234-4123-8123-123456789abc';
  const sourceHash = 'a'.repeat(64);
  const artifactHash = 'b'.repeat(64);
  const record = {
    id: appId,
    title: 'Broker fixture',
    grant: { level: 1 },
    runtime: { kind: 'electron', sourceHash, artifactHash },
  };
  const calls = [];
  let opened = 0;
  const broker = createInstalledAppNativeBroker({
    root: stateRoot,
    productId: 'cortex',
    portableStorage: createInstalledAppPortableStorage({ root: stateRoot }),
    hostRequest: async (pathname, options) => { calls.push({ pathname, options }); return { text: 'model result' }; },
    readApp: () => record,
    openCortex: async () => { opened += 1; },
    platform: process.platform,
    tempRoot: temporaryRoot,
  });
  return { temporaryRoot, stateRoot, appId, sourceHash, artifactHash, record, calls, broker, opened: () => opened };
}

function localRuntimeFixture(appId = 'b2345678-1234-4123-8123-123456789abc', title = 'Offline fixture') {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-native-local-'));
  const runtimeDirectory = path.join(temporaryRoot, 'runtime');
  const appData = path.join(temporaryRoot, 'app-data');
  fs.mkdirSync(runtimeDirectory, { recursive: true });
  fs.mkdirSync(path.join(appData, 'Cortex Offline Test'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'installed-app-portable-storage.js'), path.join(runtimeDirectory, 'portable-storage.cjs'));
  fs.writeFileSync(path.join(runtimeDirectory, 'runtime.json'), `${JSON.stringify({
    version: 1,
    appId,
    title,
    storageOwnerName: 'Cortex Offline Test',
    originalMain: 'electron/main.cjs',
  })}\n`);
  return { temporaryRoot, runtimeDirectory, appData, appId, title };
}

test('native bridge keeps its capability in main/preload while providing portable storage, LLM and Cortex focus', async () => {
  const value = fixture();
  try {
    const environment = await value.broker.environment(value);
    assert.match(environment.CORTEX_MINIAPP_BROKER_TOKEN, /^[a-f0-9]{64}$/);
    const endpoint = value.broker.__testUtils.endpointFor(value.appId);
    if (process.platform === 'win32') assert.match(endpoint, /^\\\\\.\\pipe\\cortex-miniapp-/);
    else assert.equal(fs.statSync(endpoint).mode & 0o777, 0o600);
    const bridge = connectNativeBridge({ environment, timeoutMs: 2_000 });
    assert.ok(bridge);

    assert.equal((await bridge.app.info()).id, value.appId);
    await bridge.storage.set('counter', { count: 1 });
    assert.deepEqual(await bridge.storage.get('counter'), { count: 1 });
    const committed = await bridge.storage.transaction(async (transaction) => {
      const current = await transaction.get('counter');
      await transaction.set('counter', { count: current.count + 1 });
      return 'updated';
    });
    assert.equal(committed.result, 'updated');
    assert.deepEqual(await bridge.storage.get('counter'), { count: 2 });
    assert.deepEqual(await bridge.storage.keys(), ['counter']);

    assert.deepEqual(await bridge.llm.invoke({ threadId: 'thread', runId: 'run', messages: [] }), { text: 'model result' });
    assert.equal(value.calls[0].pathname, `/api/installed-apps/${value.appId}/llm`);
    assert.equal(value.calls[0].options.body.runId, 'run');
    await bridge.openCortex();
    assert.equal(value.opened(), 1);

    const persisted = fs.readFileSync(path.join(value.stateRoot, 'portable-data', value.appId, 'store.json'), 'utf8');
    assert.equal(persisted.includes(environment.CORTEX_MINIAPP_BROKER_TOKEN), false);
    value.record.runtime.artifactHash = 'c'.repeat(64);
    await assert.rejects(() => bridge.storage.info(), (error) => error.code === 'installed_app_native_runtime_mismatch');
    await value.broker.close(value.appId);
    await assert.rejects(() => bridge.storage.info(), (error) => error.code === 'host_unavailable');
  } finally {
    await value.broker.closeAll();
    fs.rmSync(value.temporaryRoot, { recursive: true, force: true });
  }
});

test('native broker refuses to unlink a non-socket endpoint', async () => {
  const value = fixture();
  let endpoint;
  let occupied;
  try {
    endpoint = value.broker.__testUtils.endpointFor(value.appId);
    if (process.platform === 'win32') {
      occupied = net.createServer();
      await new Promise((resolve, reject) => { occupied.once('error', reject); occupied.listen(endpoint, resolve); });
      await assert.rejects(() => value.broker.environment(value), /EADDRINUSE/);
      assert.equal(occupied.listening, true, 'an existing named pipe remains owned by its original server');
      return;
    }
    fs.writeFileSync(endpoint, 'do not replace');
    await assert.rejects(() => value.broker.environment(value), /unsafe filesystem entry/);
    assert.equal(fs.readFileSync(endpoint, 'utf8'), 'do not replace');
  } finally {
    await value.broker.closeAll();
    if (occupied) await new Promise(resolve => occupied.close(resolve));
    if (endpoint && process.platform !== 'win32') fs.rmSync(endpoint, { force: true });
    fs.rmSync(value.temporaryRoot, { recursive: true, force: true });
  }
});

test('sandbox bridge main exposes only the fixed top-frame IPC call', async () => {
  const value = fixture();
  try {
    const environment = await value.broker.environment(value);
    const handlers = new Map();
    const ipcMain = {
      handle: (channel, handler) => handlers.set(channel, handler),
      removeHandler: (channel) => handlers.delete(channel),
    };
    const installed = installNativeBridgeMain({ ipcMain, environment, timeoutMs: 2_000 });
    assert.equal(installed.appId, value.appId);
    const handler = handlers.get(IPC_CHANNEL);
    const sender = { mainFrame: {} };
    assert.equal((await handler({ sender, senderFrame: sender.mainFrame }, { method: 'app.info', params: {} })).id, value.appId);
    await assert.rejects(() => handler({ sender, senderFrame: {} }, { method: 'app.info', params: {} }), /top frame/);
    await assert.rejects(() => handler({ sender, senderFrame: sender.mainFrame }, { method: 'raw.call', params: {} }), /invalid/);
    installed.dispose();
    assert.equal(handlers.has(IPC_CHANNEL), false);
  } finally {
    await value.broker.closeAll();
    fs.rmSync(value.temporaryRoot, { recursive: true, force: true });
  }
});

test('pending exact install capability permits portable storage but not LLM before record commit', async () => {
  const value = fixture();
  try {
    value.record.runtime = { kind: 'electron', sourceHash: 'c'.repeat(64), artifactHash: 'd'.repeat(64) };
    const environment = await value.broker.environment({ ...value, allowPendingStorage: true });
    const bridge = connectNativeBridge({ environment, timeoutMs: 2_000 });
    await bridge.storage.set('pending', true);
    assert.equal(await bridge.storage.get('pending'), true);
    await assert.rejects(() => bridge.llm.invoke({ messages: [] }), (error) => error.code === 'installed_app_native_runtime_mismatch');
    value.record.runtime = { kind: 'electron', sourceHash: value.sourceHash, artifactHash: value.artifactHash };
    assert.deepEqual(await bridge.llm.invoke({ messages: [] }), { text: 'model result' });
  } finally {
    await value.broker.closeAll();
    fs.rmSync(value.temporaryRoot, { recursive: true, force: true });
  }
});

test('native bridge storage stays available offline and shares the UUID-owned hosted store', async () => {
  const value = localRuntimeFixture();
  try {
    const bridge = connectNativeBridge({ environment: {}, runtimeDirectory: value.runtimeDirectory, appData: value.appData });
    assert.ok(bridge);
    await bridge.storage.set('counter', { count: 1 });
    assert.deepEqual(await bridge.storage.get('counter'), { count: 1 });
    assert.deepEqual(await bridge.app.info(), {
      id: value.appId,
      title: value.title,
      provider: 'cortex',
      inference: 'ag-ui',
      runtime: 'electron',
      portableStorageVersion: 1,
      hostAvailable: false,
    });
    await assert.rejects(() => bridge.llm.invoke({ messages: [] }), (error) => error.code === 'host_unavailable');

    const hostStore = createInstalledAppPortableStorage({
      root: path.join(value.appData, 'Cortex Offline Test', 'installed-apps'),
    });
    assert.deepEqual(hostStore.handle(value.appId, { action: 'get', key: 'counter' }).value, { count: 1 });
    hostStore.handle(value.appId, { action: 'set', key: 'host-write', value: true });
    assert.equal(await bridge.storage.get('host-write'), true);
  } finally { fs.rmSync(value.temporaryRoot, { recursive: true, force: true }); }
});

test('offline bridge main binds one UUID and keeps same-name app stores isolated', async () => {
  const left = localRuntimeFixture('c2345678-1234-4123-8123-123456789abc', 'Same title');
  const right = localRuntimeFixture('d2345678-1234-4123-8123-123456789abc', 'Same title');
  try {
    const handlers = new Map();
    const ipcMain = {
      handle: (channel, handler) => handlers.set(channel, handler),
      removeHandler: (channel) => handlers.delete(channel),
    };
    const installed = installNativeBridgeMain({
      ipcMain,
      environment: {},
      runtimeDirectory: left.runtimeDirectory,
      appData: left.appData,
    });
    assert.equal(installed.appId, left.appId);
    const handler = handlers.get(IPC_CHANNEL);
    const sender = { mainFrame: {} };
    await handler({ sender, senderFrame: sender.mainFrame }, { method: 'storage.set', params: { key: 'owner', value: 'left' } });
    await assert.rejects(
      () => handler({ sender, senderFrame: sender.mainFrame }, { method: 'storage.get', params: { key: 'owner', value: 'forbidden' } }),
      (error) => error.code === 'invalid_request',
    );

    const other = connectNativeBridge({ environment: {}, runtimeDirectory: right.runtimeDirectory, appData: left.appData });
    assert.equal(await other.storage.get('owner'), undefined);
    await other.storage.set('owner', 'right');
    assert.equal((await handler({ sender, senderFrame: sender.mainFrame }, { method: 'storage.get', params: { key: 'owner' } })).value, 'left');
    assert.equal(await other.storage.get('owner'), 'right');
  } finally {
    fs.rmSync(left.temporaryRoot, { recursive: true, force: true });
    fs.rmSync(right.temporaryRoot, { recursive: true, force: true });
  }
});
