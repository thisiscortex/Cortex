'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const test = require('node:test');
const { createTaskNotificationPermissionController } = require('./task-notification-permission-main');
const { createNativeNotificationPermission } = require('./task-notification-native');

function fixture({ requestResult = 'granted' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-permission-test-'));
  const frame = { url: 'http://localhost:3100/' };
  const main = { mainFrame: frame, send() {} };
  const handlers = new Map();
  let version = '1';
  let nativeState = 'default';
  let requests = 0;
  const options = {
    app: { getPath: () => root, getVersion: () => version },
    ipcMain: { handle: (key, fn) => handlers.set(key, fn), removeHandler: key => handlers.delete(key) },
    shell: { openExternal: async () => {} }, Notification: { isSupported: () => true },
    getAppUrl: () => 'http://localhost:3100/', getMainWebContents: () => main, platform: 'darwin',
    native: { status: async () => nativeState, request: async () => { requests++; nativeState = requestResult; return nativeState; } },
  };
  let controller = createTaskNotificationPermissionController(options);
  return {
    root, main, frame, handlers, event: { sender: main, senderFrame: frame },
    get controller() { return controller; }, get requests() { return requests; },
    setVersion(value) { version = value; }, setNative(value) { nativeState = value; },
    restart() { controller.dispose(); controller = createTaskNotificationPermissionController(options); },
    dispose() { controller.dispose(); fs.rmSync(root, { recursive: true, force: true }); },
  };
}

test('first install requires Allow; Not now lasts one version; native grants survive updates', async () => {
  const f = fixture();
  try {
    assert.equal((await f.controller.status()).prompt, 'request');
    assert.equal(f.requests, 0);
    assert.equal(await f.controller.canDeliver(), false);
    assert.equal(f.controller.policy.allowsPermissionCheck(f.main, 'notifications', f.frame.url, { isMainFrame: true }), false,
      'reading Chromium permission cannot fabricate native consent');
    f.controller.notNow();
    f.restart();
    assert.equal((await f.controller.status()).prompt, 'none');
    f.setVersion('2');
    assert.equal((await f.controller.status()).prompt, 'request');
    await f.handlers.get('task-notifications:request-permission')(f.event);
    assert.equal(f.requests, 1);
    assert.equal(await f.controller.canDeliver(), true);
    f.setVersion('3'); f.restart();
    assert.equal((await f.controller.status()).prompt, 'none');
    assert.equal(f.requests, 1, 'update did not request again');
    f.setNative('denied');
    assert.equal(await f.controller.canDeliver(), false, 'revocation must override stored consent');
    assert.equal((await f.controller.status()).prompt, 'settings');
    f.setNative('granted');
    assert.equal(await f.controller.canDeliver(), true, 'OS settings recovery needs no restart');
    const saved = JSON.parse(fs.readFileSync(path.join(f.root, 'task-notification-permission.json'), 'utf8'));
    assert.deepEqual(Object.keys(saved).sort(), ['checkedVersion', 'choice', 'schemaVersion']);
  } finally { f.dispose(); }
});

test('untrusted IPC and old phantom grants cannot enable notifications', async () => {
  const f = fixture();
  try {
    for (const event of [{sender:f.main}, {sender:f.main,senderFrame:{url:f.frame.url}}, {sender:{},senderFrame:f.frame}]) {
      assert.throws(() => f.handlers.get('task-notifications:request-permission')(event), {code:'TASK_NOTIFICATION_PERMISSION_FORBIDDEN'});
    }
    f.frame.url='https://example.com/';
    assert.throws(() => f.handlers.get('task-notifications:permission-status')({sender:f.main,senderFrame:f.frame}), {code:'TASK_NOTIFICATION_PERMISSION_FORBIDDEN'});
    fs.writeFileSync(path.join(f.root, 'task-notification-permission.json'), JSON.stringify({schemaVersion:1,choice:'allowed',observedState:'granted'}));
    f.restart();
    assert.equal(await f.controller.canDeliver(), false);
  } finally { f.dispose(); }
});

test('macOS passive status never constructs Electron notification presenter', async () => {
  let statusReads=0, requests=0;
  const adapter=createNativeNotificationPermission({
    app:{isPackaged:false}, platform:'darwin',
    Notification:{isSupported(){throw new Error('IsSupported may prompt');}},
    load:()=>({status:async()=>{statusReads++;return 'default';},request:async()=>{requests++;return 'granted';}}),
  });
  assert.equal(await adapter.status(),'default');
  assert.equal(statusReads,1); assert.equal(requests,0);
  assert.equal(await adapter.request(),'granted'); assert.equal(requests,1);
});

test('Windows/Linux require app consent even when the platform permits delivery', async () => {
  for (const platform of ['win32','linux']) {
    const f=fixture();
    try {
      const controller=createTaskNotificationPermissionController({
        app:{getPath:()=>f.root,getVersion:()=>'1'},
        ipcMain:{handle(){},removeHandler(){}},shell:{},Notification:{},
        getAppUrl:()=> 'http://localhost:3100', getMainWebContents:()=>f.main,
        platform, native:{status:async()=>platform==='linux'?'not-required':'granted',request:async()=>platform==='linux'?'not-required':'granted'},
      });
      assert.equal(await controller.canDeliver(),false);
      await controller.request();
      assert.equal(await controller.canDeliver(),true);
      controller.dispose();
    } finally { f.dispose(); }
  }
});

test('Windows checks the exact host-selected AUMID and fails closed without one', async () => {
  let calls=0;
  const options={app:{},platform:'win32',Notification:{isSupported:()=>true},run:async(file,args,settings)=>{
    calls++;
    assert.equal(file,'powershell.exe');
    assert.equal(settings.env.CORTEX_NOTIFICATION_APP_ID,'com.fixture.selected-product');
    assert(!args.at(-1).includes('com.fixture.selected-product'),'identity must be data, not script');
    return {stdout:'Enabled\r\n'};
  }};
  assert.equal(await createNativeNotificationPermission(options).status(),'unknown');
  assert.equal(calls,0);
  assert.equal(await createNativeNotificationPermission({...options,appUserModelId:'com.fixture.selected-product'}).status(),'granted');
  assert.equal(calls,1);
  const main=fs.readFileSync(path.join(__dirname,'main.js'),'utf8');
  // The AUMID is selected by the host (product profile / instance identity), never a string literal.
  // Both sites must use the same selected identity, or the permission check
  // would read a different AUMID than the one the process registered.
  const setIds = [...main.matchAll(/app\.setAppUserModelId\((ACTIVE_[A-Z_]+\.\w+)\)/g)].map((m) => m[1]);
  const passedIds = [...main.matchAll(/\bappUserModelId: (ACTIVE_[A-Z_]+\.\w+)/g)].map((m) => m[1]);
  assert(setIds.length >= 1 && passedIds.length >= 1, 'AUMID must be registered and passed from a selected identity');
  assert.deepEqual([...new Set([...setIds, ...passedIds])].length, 1, `AUMID sources differ: ${[...setIds, ...passedIds]}`);
  assert(!/setAppUserModelId\(\s*['"`]/.test(main), 'the AUMID must not be hard-coded');
});

test('an explicit Allow in this version stops automatic onboarding even when the OS cannot confirm it', async () => {
  // Reproduces the recorded failure: after Not now, Allow from Settings in a
  // build that cannot obtain OS consent reopened onboarding over Settings.
  const f = fixture({ requestResult: 'unknown' });
  try {
    const first = await f.controller.status();
    assert.equal(first.prompt, 'request');
    assert.equal(first.autoPrompt, true, 'no decision yet in this version, so onboarding may open itself');
    f.controller.notNow();
    assert.equal((await f.controller.status()).autoPrompt, false);
    const afterAllow = await f.handlers.get('task-notifications:request-permission')(f.event);
    assert.equal(afterAllow.state, 'unknown');
    assert.equal(afterAllow.prompt, 'request', 'Settings may still offer Allow again');
    assert.equal(afterAllow.autoPrompt, false, 'the user acted in this version; onboarding must not reopen over Settings');
    f.restart();
    assert.equal((await f.controller.status()).autoPrompt, false, 'nor after relaunching the same version');
    f.setVersion('2');
    assert.equal((await f.controller.status()).autoPrompt, true, 'a new version re-checks while access is not granted');
  } finally { f.dispose(); }
});

test('granted access never prompts automatically', async () => {
  const f = fixture();
  try {
    await f.handlers.get('task-notifications:request-permission')(f.event);
    const status = await f.controller.status();
    assert.equal(status.state, 'granted');
    assert.equal(status.autoPrompt, false);
  } finally { f.dispose(); }
});

test('Windows permission readback respects all native denial reasons and never treats failures as consent', async () => {
  for (const [setting, expected] of [
    ['Enabled','granted'], ['DisabledForApplication','denied'], ['DisabledForUser','denied'],
    ['DisabledByGroupPolicy','denied'], ['DisabledByManifest','denied'], ['unexpected','unknown'],
  ]) {
    const adapter = createNativeNotificationPermission({ app: {}, appUserModelId: 'com.fixture.product',
      platform: 'win32', Notification: { isSupported: () => true }, run: async () => ({ stdout: setting }) });
    assert.equal(await adapter.status(), expected, setting);
  }
  let reads = 0, repairs = 0;
  const adapter = createNativeNotificationPermission({ app: {}, appUserModelId: 'com.fixture.product',
    platform: 'win32', Notification: { isSupported: () => true },
    ensureShortcut: () => ++repairs > 1,
    run: async () => { reads++; throw new Error('Element not found. 0x80070490'); },
  });
  assert.equal(await adapter.status(), 'unknown');
  assert.equal(reads, 0, 'failed registration cannot grant permission');
  assert.equal(await adapter.status(), 'unknown');
  assert.equal(reads, 1, 'a failed shortcut repair can recover on a later check');
});

test('Windows first-toast registration requires explicit Allow and never overrides known denial', async () => {
  const initialize = [];
  const options = { app: {}, appUserModelId: 'com.fixture.product', platform: 'win32',
    Notification: { isSupported: () => true }, run: async (file, args, settings) => {
      const flag = settings.env.CORTEX_NOTIFICATION_INITIALIZE;
      initialize.push(flag);
      if (flag === '0') throw new Error('Element not found. 0x80070490');
      return { stdout: 'Enabled' };
    } };
  const adapter = createNativeNotificationPermission(options);
  assert.equal(await adapter.status(), 'unknown');
  assert.deepEqual(initialize, ['0'], 'startup may not bootstrap a notification');
  assert.equal(await adapter.request(), 'granted');
  assert.deepEqual(initialize, ['0', '0', '1']);
  for (const state of ['DisabledForApplication', 'DisabledForUser', 'DisabledByGroupPolicy', 'DisabledByManifest']) {
    const blocked = createNativeNotificationPermission({ ...options, run: async (file, args, settings) => {
      assert.equal(settings.env.CORTEX_NOTIFICATION_INITIALIZE, '0', 'denied settings cannot be bootstrapped');
      return { stdout: state };
    } });
    assert.equal(await blocked.request(), 'denied');
  }
  const broken = createNativeNotificationPermission({ ...options, run: async () => { throw new Error('WinRT unavailable'); } });
  assert.equal(await broken.request(), 'unknown', 'registration failures never authorize delivery');
});
