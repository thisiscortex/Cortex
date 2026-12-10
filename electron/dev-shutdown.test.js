'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  installElectronLocalConciergeBeforeQuit,
  installElectronMainDevSignalShutdown,
  createElectronDevLauncherShutdown,
} = require('./dev-shutdown');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function fakeChild(pid) {
  const child = new EventEmitter();
  child.pid = pid;
  child.exitCode = null;
  child.signalCode = null;
  return child;
}

function fakeElectronApp(order) {
  const app = new EventEmitter();
  app.completedQuits = 0;
  app.quit = () => {
    order.push('app.quit');
    let prevented = false;
    app.emit('before-quit', {
      preventDefault() { prevented = true; },
    });
    if (!prevented) app.completedQuits += 1;
  };
  return app;
}

test('development launcher owns the native Electron main rather than its Node shim', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'electron-dev.js'), 'utf8');
  assert.match(source, /const ELECTRON_EXECUTABLE = require\('electron'\);/);
  // The branded copy (electron-dev-branded-app.cjs) is still the native main
  // executable, derived from the package-resolved one.
  assert.match(source, /electronExecutable: ELECTRON_EXECUTABLE,/);
  assert.match(source, /electronProc = spawnGroup\(LAUNCH_ELECTRON_EXECUTABLE, \['\.'\]\);/);
  assert.doesNotMatch(source, /electronProc = spawnGroup\(bin\('electron'\)/);
});

test('normal Electron quit coalesces and awaits Local Concierge host close', async () => {
  const order = [];
  const app = fakeElectronApp(order);
  const closeGate = deferred();
  let closeCount = 0;
  const lifecycle = installElectronLocalConciergeBeforeQuit({
    app,
    getLocalConciergeHost: () => ({
      close: async () => {
        closeCount += 1;
        order.push('host.close:start');
        await closeGate.promise;
        order.push('host.close:done');
      },
    }),
    logger: { error: () => assert.fail('cleanup should not fail') },
  });

  app.quit();
  app.quit();
  await Promise.resolve();
  assert.equal(closeCount, 1);
  assert.equal(app.completedQuits, 0);
  assert.deepEqual(order, ['app.quit', 'host.close:start', 'app.quit']);

  closeGate.resolve();
  await lifecycle.close();
  await Promise.resolve();
  assert.equal(closeCount, 1);
  assert.equal(app.completedQuits, 1);
  assert.deepEqual(order, [
    'app.quit',
    'host.close:start',
    'app.quit',
    'host.close:done',
    'app.quit',
  ]);
  lifecycle.dispose();
});

test('Local Concierge and an independent before-quit guard compose without bypassing either cleanup', async () => {
  const order = [];
  const app = fakeElectronApp(order);
  const hostGate = deferred();
  const peerGate = deferred();
  let hostCloseCount = 0;
  let peerReady = false;
  let peerPromise = null;

  const lifecycle = installElectronLocalConciergeBeforeQuit({
    app,
    getLocalConciergeHost: () => ({
      close: async () => {
        hostCloseCount += 1;
        order.push('host.close:start');
        await hostGate.promise;
        order.push('host.close:done');
      },
    }),
    logger: { error: () => assert.fail('cleanup should not fail') },
  });
  app.on('before-quit', (event) => {
    if (peerReady) return;
    event.preventDefault();
    if (peerPromise) return;
    order.push('peer.close:start');
    peerPromise = peerGate.promise.then(() => {
      peerReady = true;
      order.push('peer.close:done');
      app.quit();
    });
  });

  app.quit();
  await Promise.resolve();
  assert.equal(app.completedQuits, 0);
  assert.equal(hostCloseCount, 1);

  hostGate.resolve();
  await lifecycle.close();
  await Promise.resolve();
  assert.equal(app.completedQuits, 0, 'the independent guard still owns the second quit request');

  peerGate.resolve();
  await peerPromise;
  assert.equal(app.completedQuits, 1);
  assert.equal(hostCloseCount, 1);
  assert.ok(order.indexOf('host.close:done') < order.lastIndexOf('app.quit'));
  assert.ok(order.indexOf('peer.close:done') < order.lastIndexOf('app.quit'));
  lifecycle.dispose();
});

test('development Electron signal awaits exact host close before app quit and coalesces repeated signals', async () => {
  const signalSource = new EventEmitter();
  const closeGate = deferred();
  const order = [];
  let closeCount = 0;
  const lifecycle = installElectronMainDevSignalShutdown({
    enabled: true,
    signalSource,
    app: { quit: () => order.push('app.quit') },
    getLocalConciergeHost: () => ({
      close: async () => {
        closeCount += 1;
        order.push('host.close:start');
        await closeGate.promise;
        order.push('host.close:done');
      },
    }),
    logger: { error: () => assert.fail('cleanup should not fail') },
  });

  signalSource.emit('SIGINT');
  signalSource.emit('SIGTERM');
  await Promise.resolve();
  assert.deepEqual(order, ['host.close:start']);
  assert.equal(closeCount, 1);
  assert.equal(lifecycle.shuttingDown, true);

  closeGate.resolve();
  await lifecycle.shutdown();
  assert.deepEqual(order, ['host.close:start', 'host.close:done', 'app.quit']);
  assert.equal(closeCount, 1);
  lifecycle.dispose();
});

test('production lifecycle installs no signal handler', async () => {
  const signalSource = new EventEmitter();
  let closeCount = 0;
  let quitCount = 0;
  const lifecycle = installElectronMainDevSignalShutdown({
    enabled: false,
    signalSource,
    app: { quit: () => { quitCount += 1; } },
    getLocalConciergeHost: () => ({ close: async () => { closeCount += 1; } }),
  });

  assert.equal(signalSource.listenerCount('SIGINT'), 0);
  assert.equal(signalSource.listenerCount('SIGTERM'), 0);
  signalSource.emit('SIGTERM');
  await Promise.resolve();
  assert.equal(closeCount, 0);
  assert.equal(quitCount, 0);
  lifecycle.dispose();
});

test('development Electron still enters normal quit after one failed bounded close', async () => {
  const signalSource = new EventEmitter();
  const order = [];
  const errors = [];
  const lifecycle = installElectronMainDevSignalShutdown({
    enabled: true,
    signalSource,
    app: { quit: () => order.push('app.quit') },
    getLocalConciergeHost: () => ({
      close: async () => {
        order.push('host.close');
        throw new Error('fixture cleanup failure');
      },
    }),
    logger: { error: (...args) => errors.push(args) },
  });

  await lifecycle.shutdown('SIGTERM');
  assert.deepEqual(order, ['host.close', 'app.quit']);
  assert.equal(errors.length, 1);
  lifecycle.dispose();
});

test('launcher signals only Electron main, waits, then stops Next', async () => {
  const electron = fakeChild(101);
  const next = fakeChild(202);
  const waitGate = deferred();
  const order = [];
  const exits = [];
  const launcher = createElectronDevLauncherShutdown({
    getElectronProcess: () => electron,
    getNextProcess: () => next,
    signalElectronMain: (child) => order.push(`term:${child.pid}`),
    waitForExit: async (child, timeoutMs) => {
      order.push(`wait:${child.pid}:${timeoutMs}`);
      return waitGate.promise;
    },
    killGroup: (child) => order.push(`kill-group:${child.pid}`),
    exit: (code) => exits.push(code),
    logger: { log: () => {}, error: () => assert.fail('graceful shutdown should not report an error') },
    electronGraceMs: 1234,
  });

  const first = launcher.shutdown(0);
  const second = launcher.shutdown(7);
  await Promise.resolve();
  assert.deepEqual(order, ['term:101', 'wait:101:1234']);
  assert.equal(first, second, 'repeated shutdown must share one lifecycle promise');
  assert.deepEqual(exits, []);

  waitGate.resolve(true);
  await first;
  assert.deepEqual(order, [
    'term:101',
    'wait:101:1234',
    'kill-group:101',
    'kill-group:202',
  ]);
  assert.deepEqual(exits, [0]);
});

test('launcher force-kills Electron group only after its bounded grace expires', async () => {
  const electron = fakeChild(303);
  const next = fakeChild(404);
  const order = [];
  const launcher = createElectronDevLauncherShutdown({
    getElectronProcess: () => electron,
    getNextProcess: () => next,
    signalElectronMain: (child) => order.push(`term:${child.pid}`),
    waitForExit: async (child) => {
      order.push(`wait:${child.pid}`);
      return false;
    },
    killGroup: (child) => order.push(`kill-group:${child.pid}`),
    exit: (code) => order.push(`exit:${code}`),
    logger: { log: () => {}, error: () => order.push('timeout') },
    electronGraceMs: 50,
  });

  await launcher.shutdown(1);
  assert.deepEqual(order, [
    'term:303',
    'wait:303',
    'timeout',
    'kill-group:303',
    'kill-group:404',
    'exit:1',
  ]);
});

test('launcher with no Electron child stops Next without inventing a native request', async () => {
  const next = fakeChild(505);
  const order = [];
  const launcher = createElectronDevLauncherShutdown({
    getElectronProcess: () => null,
    getNextProcess: () => next,
    signalElectronMain: () => assert.fail('there is no Electron main to signal'),
    waitForExit: () => assert.fail('there is no Electron main to await'),
    killGroup: (child) => order.push(`kill-group:${child.pid}`),
    exit: (code) => order.push(`exit:${code}`),
    logger: { log: () => {}, error: () => {} },
  });

  await launcher.shutdown();
  assert.deepEqual(order, ['kill-group:505', 'exit:0']);
});
