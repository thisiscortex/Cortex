'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  openNativeInstall,
  prepareNativeInstall,
  removeNativeInstall,
  runningNativeApps,
  __testUtils: { defaultLaunch },
} = require('./installed-app-native-runtime');
const { __testUtils: { treeDigest } } = require('./installed-app-local-artifact');

function fixture() {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-native-install-'));
  const appId = 'a2345678-1234-4123-8123-123456789abc';
  const productName = 'Fixture App';
  const artifactBundle = path.join(temporaryRoot, 'artifact', `${productName}.app`);
  const executableRelative = `Contents/MacOS/${productName}`;
  fs.mkdirSync(path.join(artifactBundle, 'Contents', 'MacOS'), { recursive: true });
  fs.mkdirSync(path.join(artifactBundle, 'Contents', 'Resources', 'app'), { recursive: true });
  fs.mkdirSync(path.join(artifactBundle, 'Contents', 'Resources', 'app', '.cortex'), { recursive: true });
  fs.writeFileSync(path.join(artifactBundle, 'Contents', 'Info.plist'), 'fixture plist');
  fs.writeFileSync(path.join(artifactBundle, ...executableRelative.split('/')), 'fixture executable', { mode: 0o755 });
  fs.writeFileSync(path.join(artifactBundle, 'Contents', 'Resources', 'app', 'index.html'), '<p>native fixture</p>');
  fs.writeFileSync(path.join(artifactBundle, 'Contents', 'Resources', 'app', '.cortex', 'native-bridge.cjs'), 'module.exports = {};\n');

  const installRoot = path.join(temporaryRoot, 'Applications');
  const owner = path.join(installRoot, appId);
  const oldBundle = path.join(owner, 'Old Fixture.app');
  const installReceiptFile = path.join(temporaryRoot, 'state', 'native-installs', `${appId}.json`);
  fs.mkdirSync(oldBundle, { recursive: true });
  fs.writeFileSync(path.join(oldBundle, 'last-known-good.txt'), 'old runtime');
  fs.mkdirSync(path.dirname(installReceiptFile), { recursive: true });
  fs.writeFileSync(installReceiptFile, 'old receipt\n', { mode: 0o600 });

  const bundleId = `com.local.cortex.miniapp.${appId}`;
  const plan = {
    version: 1,
    runtime: 'electron',
    appId,
    title: productName,
    sourceHash: 'a'.repeat(64),
    lockHash: 'b'.repeat(64),
    binaryHash: 'c'.repeat(64),
    artifactHash: treeDigest(artifactBundle).artifactHash,
    adapterId: 'cortex-electron-v1',
    adapterVersion: '1.0.0',
    platform: 'darwin',
    architecture: 'arm64',
    bundleId,
    productName,
    artifactBundle,
    executableRelative,
    installRoot,
    installReceiptFile,
  };
  const environment = {
    CORTEX_MINIAPP_BROKER_ENDPOINT: `unix:${path.join(temporaryRoot, 'broker.sock')}`,
    CORTEX_MINIAPP_BROKER_TOKEN: 'd'.repeat(64),
    CORTEX_MINIAPP_APP_ID: appId,
    CORTEX_MINIAPP_SOURCE_HASH: plan.sourceHash,
    CORTEX_MINIAPP_ARTIFACT_HASH: plan.artifactHash,
  };
  const exec = async (command, args) => {
    if (command === '/bin/cp') {
      fs.cpSync(args[1], args[2], { recursive: true, preserveTimestamps: true });
      return { stdout: '', stderr: '' };
    }
    if (command === '/usr/bin/plutil') {
      return { stdout: `${args[1] === 'CFBundleIdentifier' ? bundleId : productName}\n`, stderr: '' };
    }
    if (command === '/usr/bin/mdls') return { stdout: `${bundleId}\n`, stderr: '' };
    if (command === '/usr/bin/lipo') return { stdout: 'arm64\n', stderr: '' };
    if (command === '/bin/ps') return { stdout: '', stderr: '' };
    return { stdout: '', stderr: '' };
  };
  return { temporaryRoot, plan, environment, exec, owner, oldBundle, installReceiptFile };
}

function transactionDebris(installRoot, appId) {
  return fs.readdirSync(installRoot).filter((name) => name.startsWith(`.${appId}-install-`) || name.startsWith(`.${appId}-rollback-`));
}

test('native install swaps atomically, launches the executable, and opens only verified bytes', async () => {
  const { temporaryRoot, plan, environment, exec, owner, installReceiptFile } = fixture();
  const launches = [];
  const stops = [];
  try {
    const transaction = await prepareNativeInstall(plan, {
      exec,
      environment,
      launch: async (executable, env) => { launches.push({ executable, env }); },
      stopOwner: async (target) => { stops.push(target); },
    });
    const installedExecutable = path.join(owner, `${plan.productName}.app`, ...plan.executableRelative.split('/'));
    assert.equal(launches[0].executable, installedExecutable);
    assert.equal(launches[0].env.CORTEX_MINIAPP_BROKER_TOKEN, environment.CORTEX_MINIAPP_BROKER_TOKEN);
    assert.equal(launches[0].env.CORTEX_MINIAPP_BRIDGE_PATH, path.join(owner, `${plan.productName}.app`, 'Contents', 'Resources', 'app', '.cortex', 'native-bridge.cjs'));
    assert.equal(fs.readFileSync(path.join(owner, `${plan.productName}.app`, 'Contents', 'Resources', 'app', 'index.html'), 'utf8'), '<p>native fixture</p>');
    assert.equal(fs.readFileSync(installReceiptFile, 'utf8'), 'old receipt\n');

    transaction.promoteReceipt();
    const promoted = JSON.parse(fs.readFileSync(installReceiptFile, 'utf8'));
    assert.equal(promoted.artifactHash, plan.artifactHash);
    assert.equal(promoted.spotlightIndexed, true);
    transaction.commit();
    assert.deepEqual(transactionDebris(plan.installRoot, plan.appId), []);
    assert.equal(fs.existsSync(path.join(owner, 'Old Fixture.app')), false);
    if (process.platform !== 'win32') assert.equal(fs.statSync(installReceiptFile).mode & 0o777, 0o600);

    await openNativeInstall({ appId: plan.appId, installRoot: plan.installRoot, installReceiptFile }, {
      exec,
      environment,
      launch: async (executable, env) => { launches.push({ executable, env }); },
    });
    assert.equal(launches[1].executable, installedExecutable);
    assert.equal(launches[1].env.CORTEX_MINIAPP_APP_ID, plan.appId);
    assert.deepEqual(stops, [owner]);
  } finally { fs.rmSync(temporaryRoot, { recursive: true, force: true }); }
});

test('launch failure restores the last-known-good owner and leaves its receipt untouched', async () => {
  const { temporaryRoot, plan, exec, owner, installReceiptFile } = fixture();
  try {
    await assert.rejects(() => prepareNativeInstall(plan, {
      exec,
      launch: async () => { throw new Error('synthetic launch failure'); },
      stopOwner: async () => undefined,
    }), /synthetic launch failure/);
    assert.equal(fs.readFileSync(path.join(owner, 'Old Fixture.app', 'last-known-good.txt'), 'utf8'), 'old runtime');
    assert.equal(fs.readFileSync(installReceiptFile, 'utf8'), 'old receipt\n');
    assert.deepEqual(transactionDebris(plan.installRoot, plan.appId), []);
  } finally { fs.rmSync(temporaryRoot, { recursive: true, force: true }); }
});

test('Spotlight unavailable does not roll back a verified native install', async () => {
  const { temporaryRoot, plan, exec, owner, installReceiptFile } = fixture();
  try {
    const noSpotlight = async (command, args) => {
      if (command === '/usr/bin/mdimport') throw new Error('Spotlight indexing disabled');
      return exec(command, args);
    };
    const transaction = await prepareNativeInstall(plan, {
      exec: noSpotlight,
      launch: async () => undefined,
      stopOwner: async () => undefined,
    });
    assert.equal(transaction.receipt.spotlightIndexed, false);
    assert.equal(fs.existsSync(path.join(owner, `${plan.productName}.app`)), true);
    transaction.promoteReceipt();
    transaction.commit();
    assert.equal(JSON.parse(fs.readFileSync(installReceiptFile, 'utf8')).spotlightIndexed, false);
  } finally { fs.rmSync(temporaryRoot, { recursive: true, force: true }); }
});

test('record-commit failure rolls back both promoted receipt and swapped bundle', async () => {
  const { temporaryRoot, plan, exec, owner, installReceiptFile } = fixture();
  let stopCount = 0;
  try {
    const transaction = await prepareNativeInstall(plan, {
      exec,
      launch: async () => undefined,
      stopOwner: async () => { stopCount += 1; },
    });
    transaction.promoteReceipt();
    await transaction.rollback();
    assert.equal(stopCount, 2);
    assert.equal(fs.readFileSync(path.join(owner, 'Old Fixture.app', 'last-known-good.txt'), 'utf8'), 'old runtime');
    assert.equal(fs.readFileSync(installReceiptFile, 'utf8'), 'old receipt\n');
    assert.deepEqual(transactionDebris(plan.installRoot, plan.appId), []);
  } finally { fs.rmSync(temporaryRoot, { recursive: true, force: true }); }
});

test('native uninstall stops the exact ID owner before removing bundle and receipt', async () => {
  const { temporaryRoot, plan, exec, owner, installReceiptFile } = fixture();
  const stopped = [];
  try {
    await removeNativeInstall({ appId: plan.appId, installRoot: plan.installRoot, installReceiptFile }, {
      exec,
      stopOwner: async (target) => { stopped.push(target); },
    });
    assert.deepEqual(stopped, [owner]);
    assert.equal(fs.existsSync(owner), false);
    assert.equal(fs.existsSync(installReceiptFile), false);
  } finally { fs.rmSync(temporaryRoot, { recursive: true, force: true }); }
});

test('native launch rejects a broker capability bound to another artifact', async () => {
  const { temporaryRoot, plan, environment, exec } = fixture();
  try {
    await assert.rejects(() => prepareNativeInstall(plan, {
      exec,
      environment: { ...environment, CORTEX_MINIAPP_ARTIFACT_HASH: 'e'.repeat(64) },
      launch: async () => undefined,
      stopOwner: async () => undefined,
    }), /capability is invalid/);
  } finally { fs.rmSync(temporaryRoot, { recursive: true, force: true }); }
});

test('native launch keeps the exact bounded environment off argv after bundle registration', async () => {
  const executable = '/Users/test/Applications/Cortex Apps/id/Fixture.app/Contents/MacOS/Fixture';
  const calls = [];
  const child = Object.assign(new EventEmitter(), { pid: 4321, unref() { this.unrefCalled = true; } });
  const spawnProcess = (command, args, options) => {
    calls.push({ command, args, options });
    return child;
  };
  const environment = { HOME: '/Users/test', CORTEX_MINIAPP_APP_ID: 'fixture', CORTEX_MINIAPP_BROKER_TOKEN: 'secret' };
  const pid = await defaultLaunch(executable, environment, spawnProcess);
  assert.equal(pid, 4321);
  assert.equal(calls[0].command, executable);
  assert.deepEqual(calls[0].args, []);
  assert.equal(calls[0].options.env, environment);
  assert.equal(calls[0].options.shell, false);
  assert.equal(JSON.stringify(calls[0].args).includes('secret'), false);
  assert.equal(child.unrefCalled, true);
});

test('opening a running native app brings it forward, or replaces a copy that lost Cortex', async () => {
  const { temporaryRoot, plan, environment, exec, owner, installReceiptFile } = fixture();
  const events = [];
  const running = `${path.join(owner, `${plan.productName}.app`, ...plan.executableRelative.split('/'))}\n`;
  const withRunningApp = async (command, args) => {
    if (command === '/bin/ps') return { stdout: running, stderr: '' };
    if (command === '/usr/bin/open') { events.push(['activate', args[0]]); return { stdout: '', stderr: '' }; }
    return exec(command, args);
  };
  const options = {
    exec: withRunningApp,
    environment,
    launch: async () => { events.push(['launch']); },
    stopOwner: async (target) => { events.push(['stop', target]); },
  };
  try {
    const transaction = await prepareNativeInstall(plan, { ...options, exec });
    transaction.promoteReceipt();
    transaction.commit();
    events.length = 0;
    const request = { appId: plan.appId, installRoot: plan.installRoot, installReceiptFile };

    assert.equal((await openNativeInstall(request, options)).reused, true);
    assert.deepEqual(events, [['activate', path.join(owner, `${plan.productName}.app`)]]);

    events.length = 0;
    assert.equal((await openNativeInstall(request, { ...options, restartRunning: true })).reused, false);
    assert.deepEqual(events, [['stop', owner], ['launch']]);
  } finally { fs.rmSync(temporaryRoot, { recursive: true, force: true }); }
});

test('running native apps are matched by their own main process only', async () => {
  const root = '/Users/test/Applications/Cortex Apps';
  const main = 'a2345678-1234-4123-8123-123456789abc';
  const helperOnly = 'b2345678-1234-4123-8123-123456789abc';
  const stdout = [
    `${root}/${main}/Idea Lab.app/Contents/MacOS/Idea Lab`,
    `${root}/${helperOnly}/App.app/Contents/Frameworks/App Helper.app/Contents/MacOS/App Helper --type=renderer`,
    `/usr/bin/tail ${root}/${helperOnly}/App.app/Contents/MacOS/App`,
    '',
  ].join('\n');
  assert.deepEqual([...await runningNativeApps(root, { platform: 'darwin', exec: async () => ({ stdout }) })], [main]);
});
