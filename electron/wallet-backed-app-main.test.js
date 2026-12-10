'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const {
  createChromeWebStoreBackedAppConnection,
  createChromeWebStoreWalletHost,
  createMetaMaskBackedAppConnection,
  createMetaMaskWalletHost,
  createWalletBackedAppConnection,
} = require('./wallet-backed-app-main');

function readyWallet(overrides = {}) {
  return {
    installed: true,
    enabled: true,
    loaded: true,
    ready: true,
    ...overrides,
  };
}

function connectionFixture({ status = readyWallet(), responses = [] } = {}) {
  let currentStatus = status;
  const calls = [];
  const dialogs = [];
  const walletHost = {
    providerName: 'Test Wallet',
    browserName: 'Test Browser',
    partition: () => 'persist:test-wallet',
    status: async () => currentStatus,
    install: async () => {
      calls.push('install');
      currentStatus = readyWallet();
      return currentStatus;
    },
    enable: async () => {
      calls.push('enable');
      currentStatus = readyWallet();
      return currentStatus;
    },
    reload: async () => {
      calls.push('reload');
      currentStatus = readyWallet();
      return currentStatus;
    },
    openSetup: async () => { calls.push('openSetup'); },
    openApproval: async (window) => {
      calls.push(['openApproval', window]);
      return { opened: true };
    },
  };
  const connection = createWalletBackedAppConnection({
    appName: 'Test App',
    dialog: {
      showMessageBox: async (_owner, options) => {
        dialogs.push(options);
        return { response: responses.shift() ?? 1 };
      },
    },
    getOwnerWindow: () => undefined,
    walletHost,
    errorCodes: {
      partitionInvalid: 'TEST_PARTITION_INVALID',
      unavailable: 'TEST_WALLET_UNAVAILABLE',
      approvalForbidden: 'TEST_APPROVAL_FORBIDDEN',
    },
  });
  return { calls, connection, dialogs, walletHost, setStatus: (next) => { currentStatus = next; } };
}

test('generic wallet connection handles missing, disabled, and unloaded providers', async () => {
  const missing = connectionFixture({ status: readyWallet({ installed: false, enabled: false, loaded: false, ready: false }) });
  assert.deepEqual(await missing.connection.ensureReady(), { ready: true, changed: true });
  assert.deepEqual(missing.calls, ['install']);
  assert.deepEqual(missing.dialogs, []);

  const disabled = connectionFixture({ status: readyWallet({ enabled: false, loaded: false, ready: false }) });
  assert.deepEqual(await disabled.connection.ensureReady(), { ready: true, changed: true });
  assert.deepEqual(disabled.calls, ['enable']);

  const unloaded = connectionFixture({ status: readyWallet({ loaded: false, ready: false }) });
  assert.deepEqual(await unloaded.connection.ensureReady(), { ready: true, changed: true });
  assert.deepEqual(unloaded.calls, ['reload']);
});

test('generic wallet connection preserves bounded cancellation and setup outcomes', async () => {
  const cancelled = connectionFixture({
    status: readyWallet({ installed: false, enabled: false, loaded: false, ready: false }),
  });
  cancelled.walletHost.install = async () => {
    cancelled.calls.push('install');
    throw Object.assign(new Error('Extension installation was cancelled'), { status: 409 });
  };
  assert.deepEqual(await cancelled.connection.ensureReady(), { ready: false, outcome: 'cancelled' });
  assert.deepEqual(cancelled.calls, ['install']);
  assert.deepEqual(cancelled.dialogs, []);

  const failedInstall = connectionFixture({
    status: readyWallet({ installed: false, enabled: false, loaded: false, ready: false }),
    responses: [1],
  });
  failedInstall.walletHost.install = async () => { throw new Error('package verification failed'); };
  assert.deepEqual(await failedInstall.connection.ensureReady(), { ready: false, outcome: 'setup-opened' });
  assert.deepEqual(failedInstall.calls, ['openSetup']);
});

test('generic wallet connection validates the partition and binds popup authority to one window', async () => {
  const fixture = connectionFixture();
  assert.equal(fixture.connection.partition(), 'persist:test-wallet');

  fixture.walletHost.partition = () => 'temporary-wallet';
  assert.throws(
    () => fixture.connection.partition(),
    (error) => error?.code === 'TEST_PARTITION_INVALID',
  );

  const productWindow = new EventEmitter();
  productWindow.webContents = new EventEmitter();
  productWindow.webContents.id = 7;
  productWindow.webContents.executeJavaScript = async () => true;
  productWindow.isDestroyed = () => false;
  assert.deepEqual(
    await fixture.connection.openApproval({ event: { sender: productWindow.webContents }, productWindow }),
    { opened: true },
  );
  assert.deepEqual(fixture.calls, [['openApproval', productWindow]]);
  await assert.rejects(
    fixture.connection.openApproval({ event: { sender: { id: 8 } }, productWindow }),
    (error) => error?.code === 'TEST_APPROVAL_FORBIDDEN',
  );

  fixture.setStatus(readyWallet({ loaded: false, ready: false }));
  await assert.rejects(
    fixture.connection.openApproval({ event: { sender: productWindow.webContents }, productWindow }),
    (error) => error?.code === 'TEST_WALLET_UNAVAILABLE',
  );
});

test('MetaMask adapter maps the internal-browser owner to the generic wallet host contract', async () => {
  const calls = [];
  const internalBrowser = {
    extensionPartition: () => 'persist:w3i-browser',
    getMetaMaskExtensionStatus: async () => readyWallet(),
    installMetaMaskExtension: async () => { calls.push('install'); return readyWallet(); },
    enableMetaMaskExtension: async () => { calls.push('enable'); return readyWallet(); },
    reloadMetaMaskExtension: async () => { calls.push('reload'); return readyWallet(); },
    openMetaMaskInstallPage: async () => { calls.push('setup'); },
    openMetaMaskExtensionPopup: async (window) => { calls.push(['popup', window]); return { opened: true }; },
  };
  const host = createMetaMaskWalletHost(internalBrowser);
  const parent = { id: 'parent' };
  assert.equal(host.providerName, 'MetaMask');
  assert.equal(host.browserName, 'W3I Browser');
  assert.equal(host.partition(), 'persist:w3i-browser');
  assert.deepEqual(await host.status(), readyWallet());
  await host.install();
  await host.enable();
  await host.reload();
  await host.openSetup();
  assert.deepEqual(await host.openApproval(parent), { opened: true });
  assert.deepEqual(calls, ['install', 'enable', 'reload', 'setup', ['popup', parent]]);
});

test('one-call MetaMask factory gives a new app stable product-scoped errors', async () => {
  const internalBrowser = {
    extensionPartition: () => 'persist:w3i-browser',
    getMetaMaskExtensionStatus: async () => readyWallet(),
    installMetaMaskExtension: async () => readyWallet(),
    enableMetaMaskExtension: async () => readyWallet(),
    reloadMetaMaskExtension: async () => readyWallet(),
    openMetaMaskInstallPage: async () => {},
    openMetaMaskExtensionPopup: async () => ({ opened: true }),
  };
  const connection = createMetaMaskBackedAppConnection({
    appName: 'Portfolio App',
    dialog: { showMessageBox: async () => ({ response: 1 }) },
    errorCodePrefix: 'PORTFOLIO_APP',
    getOwnerWindow: () => undefined,
    internalBrowser,
  });
  assert.equal(connection.partition(), 'persist:w3i-browser');
  assert.deepEqual(await connection.ensureReady(), { ready: true });
  await assert.rejects(
    connection.openApproval({ event: { sender: {} }, productWindow: null }),
    (error) => error?.code === 'PORTFOLIO_APP_POPUP_FORBIDDEN',
  );

  assert.throws(
    () => createMetaMaskBackedAppConnection({
      appName: 'Portfolio App',
      dialog: { showMessageBox: async () => ({ response: 1 }) },
      errorCodePrefix: 'not-kebab-safe',
      getOwnerWindow: () => undefined,
      internalBrowser,
    }),
    /error code prefix/,
  );
});

test('fixed Chrome Web Store wallet host never accepts a mismatched id or URL', async () => {
  const calls = [];
  const extensionId = 'bfnaelmomeimhlpmgjnjophhpkkoljpa';
  const storeUrl = `https://chromewebstore.google.com/detail/phantom/${extensionId}`;
  const internalBrowser = {
    extensionPartition: () => 'persist:w3i-browser',
    getChromeWebStoreExtensionStatus: async (...args) => { calls.push(['status', ...args]); return readyWallet(); },
    installChromeWebStoreExtension: async (...args) => { calls.push(['install', ...args]); return readyWallet(); },
    enableChromeWebStoreExtension: async (...args) => { calls.push(['enable', ...args]); return readyWallet(); },
    reloadChromeWebStoreExtension: async (...args) => { calls.push(['reload', ...args]); return readyWallet(); },
    openChromeWebStoreExtensionInstallPage: async (...args) => { calls.push(['setup', ...args]); },
    openChromeWebStoreExtensionPopup: async (...args) => { calls.push(['popup', ...args]); return { opened: true }; },
  };
  const host = createChromeWebStoreWalletHost(internalBrowser, {
    extensionId,
    providerName: 'Phantom',
    storeUrl,
  });
  const parent = { id: 'parent' };
  assert.equal(host.partition(), 'persist:w3i-browser');
  assert.deepEqual(await host.status(), readyWallet());
  await host.install();
  await host.enable();
  await host.reload();
  await host.openSetup();
  assert.deepEqual(await host.openApproval(parent), { opened: true });
  assert.deepEqual(calls, [
    ['status', extensionId, 'Phantom'],
    ['install', extensionId, storeUrl, 'Phantom'],
    ['enable', extensionId, 'Phantom'],
    ['reload', extensionId, 'Phantom'],
    ['setup', extensionId, storeUrl],
    ['popup', extensionId, 'Phantom', parent],
  ]);

  assert.throws(() => createChromeWebStoreWalletHost(internalBrowser, {
    extensionId,
    providerName: 'Phantom',
    storeUrl: 'https://chromewebstore.google.com/detail/other/ppbibelpcjmhbdihakflkdcoccbgbkpo',
  }), /must match/);
});

test('fixed Chrome Web Store connection keeps product-scoped popup errors', async () => {
  const extensionId = 'opcgpfmipidbgpenhmajoajpbobppdil';
  const internalBrowser = {
    extensionPartition: () => 'persist:w3i-browser',
    getChromeWebStoreExtensionStatus: async () => readyWallet(),
    installChromeWebStoreExtension: async () => readyWallet(),
    enableChromeWebStoreExtension: async () => readyWallet(),
    reloadChromeWebStoreExtension: async () => readyWallet(),
    openChromeWebStoreExtensionInstallPage: async () => {},
    openChromeWebStoreExtensionPopup: async () => ({ opened: true }),
  };
  const connection = createChromeWebStoreBackedAppConnection({
    appName: 'Portfolio App',
    dialog: { showMessageBox: async () => ({ response: 1 }) },
    errorCodePrefix: 'PORTFOLIO_SUI',
    extensionId,
    getOwnerWindow: () => undefined,
    internalBrowser,
    providerName: 'Slush',
    storeUrl: `https://chromewebstore.google.com/detail/slush/${extensionId}`,
  });
  assert.equal(connection.partition(), 'persist:w3i-browser');
  assert.deepEqual(await connection.status(), readyWallet());
  await assert.rejects(
    connection.openApproval({ event: { sender: {} }, productWindow: null }),
    (error) => error?.code === 'PORTFOLIO_SUI_POPUP_FORBIDDEN',
  );
});
