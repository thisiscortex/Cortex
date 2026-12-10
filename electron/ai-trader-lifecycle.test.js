const test = require('node:test');
const assert = require('node:assert/strict');
const { createAiTraderLifecycle } = require('./ai-trader-lifecycle');

function fixture() {
  let installed = false;
  const events = [];
  const deps = {
    status: () => ({ installed, available: true }),
    dialog: { showMessageBox: async (_owner, options) => { events.push(options.message); return { response: 1 }; } },
    requireAccess: async () => { events.push('entitlement'); },
    installNotice: 'Native install disclosure',
    packageLifecycle: async (action) => events.push('package-' + action),
    verifyPackage: () => events.push('verify-package'),
    nativeInstall: { install: () => { installed = true; events.push('install'); }, remove: () => { installed = false; events.push('remove'); } },
    engine: { start: async () => { events.push('start'); }, dispose: async () => { events.push('dispose'); } },
    nativeRuntime: { destroySocket: async (input) => { assert.equal(input.permanent, true); events.push('disconnect'); } },
    stopActiveOperations: () => events.push('stop'), analyses: { clear: () => events.push('clear') },
    plans: { invalidateAll: () => events.push('invalidate') }, closeWindow: () => events.push('close'),
    api: { updateConfig: async (input) => { assert.equal(input.reset, true); events.push('reset'); } },
    internalBrowser: {}, stores: [{ erase: () => events.push('erase') }], removeNativeUi: () => events.push('remove-ui'),
  };
  return { deps, events, lifecycle: createAiTraderLifecycle(deps) };
}

test('shared native install/uninstall retain disclosure, ordered shutdown, and data cleanup', async () => {
  const { lifecycle, events } = fixture();
  assert.equal((await lifecycle.run('install')).installed, true);
  assert.equal((await lifecycle.run('status')).installed, true);
  assert.equal((await lifecycle.run('uninstall')).installed, false);
  assert.deepEqual(events, ['entitlement', 'Install AI Trader?', 'package-install', 'verify-package', 'install', 'start', 'Uninstall AI Trader?', 'stop', 'clear', 'invalidate', 'close', 'disconnect', 'dispose', 'package-uninstall', 'reset', 'remove', 'erase', 'remove-ui']);
});

test('native cancel and entitlement denial never install or erase', async () => {
  const { lifecycle, deps, events } = fixture();
  deps.dialog.showMessageBox = async () => ({ response: 0 });
  assert.equal((await lifecycle.run('install')).cancelled, true);
  assert.equal((await lifecycle.run('status')).installed, false);
  assert.deepEqual(events, ['entitlement']);
  deps.requireAccess = async () => { throw new Error('license unavailable'); };
  await assert.rejects(lifecycle.run('install'), /license/);
  assert.deepEqual(events, ['entitlement']);
});

test('start failure rolls back the install marker; unsupported and concurrent mutations refuse', async () => {
  const { lifecycle, deps, events } = fixture();
  deps.engine.start = async () => { throw new Error('start failure'); };
  await assert.rejects(lifecycle.run('install'), /start failure/);
  assert.equal((await lifecycle.run('status')).installed, false);
  assert.ok(events.includes('remove'));
  await assert.rejects(lifecycle.run('other'), /Unsupported/);
  let resolve;
  deps.dialog.showMessageBox = () => new Promise((done) => { resolve = done; });
  const install = lifecycle.run('install');
  await new Promise((done) => setImmediate(done));
  await assert.rejects(lifecycle.run('uninstall'), (error) => error.code === 'operation_in_progress');
  resolve({ response: 0 });
  await install;
});

test('repair drains runtime and keeps accounts/history; active operations prevent replacement', async () => {
  const { lifecycle, deps, events } = fixture();
  await lifecycle.run('install'); events.length = 0;
  deps.nativeRuntime.destroySocket = async (input) => { assert.equal(input.permanent, false); events.push('pause-socket'); };
  await lifecycle.run('repair');
  assert.deepEqual(events, ['entitlement', 'Repair AI Trader?', 'stop', 'clear', 'invalidate', 'close', 'pause-socket', 'dispose', 'package-repair', 'verify-package', 'install', 'start']);
  assert(!events.includes('erase') && !events.includes('reset'));
  deps.hasActiveOperations = () => true; events.length = 0;
  await assert.rejects(lifecycle.run('update'), (error) => error.code === 'operation_in_progress');
  assert.deepEqual(events, ['entitlement']);
});

test('native lifecycle records its outcome in the App Store install log', async () => {
  const { deps } = fixture();
  const lines = [];
  deps.appendInstallLog = (id, action, message) => lines.push(`${id} ${action} ${message}`);
  const lifecycle = createAiTraderLifecycle(deps);
  await lifecycle.run('install');
  assert.deepEqual(lines, ['ai-trader install native install started', 'ai-trader install native install succeeded']);

  lines.length = 0;
  deps.dialog.showMessageBox = async () => ({ response: 0 });
  await lifecycle.run('uninstall');
  assert.deepEqual(lines, ['ai-trader uninstall native uninstall started', 'ai-trader uninstall native uninstall cancelled']);

  lines.length = 0;
  deps.dialog.showMessageBox = async () => ({ response: 1 });
  deps.status = () => ({ installed: false, available: true });
  deps.packageLifecycle = async () => { throw new Error('package refused'); };
  await assert.rejects(lifecycle.run('repair'));
  assert.deepEqual(lines, ['ai-trader install native repair started', 'ai-trader install native repair failed: package refused']);
});
