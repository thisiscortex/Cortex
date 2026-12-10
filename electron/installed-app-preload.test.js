'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('installed-app preload exposes callback and batch portable transactions without Node authority', async () => {
  const exposed = new Map();
  const invocations = [];
  let revision = 0;
  const electron = {
    contextBridge: { exposeInMainWorld: (name, value) => exposed.set(name, value) },
    ipcRenderer: {
      invoke: async (channel, input) => {
        invocations.push([channel, input]);
        if (channel === 'installed-app:window-list') return { windows: [{ name: 'main', focused: true }] };
        if (channel.startsWith('installed-app:window-')) return { ok: true, input };
        if (channel.startsWith('installed-app:background-')) return { ok: true, input };
        if (input?.action === 'info') return { version: 1, revision, keyCount: 0, maxBytes: 2 * 1024 * 1024 };
        if (input?.action === 'get') return { exists: false, value: undefined, revision };
        if (input?.action === 'keys') return { keys: [], revision };
        if (input?.action === 'transaction') { revision += 1; return { revision, changed: true }; }
        return { revision: ++revision, changed: true };
      },
      on() {}, removeListener() {},
    },
  };
  const source = fs.readFileSync(path.join(__dirname, 'installed-app-preload.js'), 'utf8');
  vm.runInNewContext(source, {
    require: (id) => {
      if (id === 'electron') return electron;
      throw new Error(`Unexpected preload dependency: ${id}`);
    },
    process: { argv: ['electron', '--installed-app-level=1'] },
    document: { readyState: 'loading', addEventListener() {}, documentElement: null },
    MutationObserver: class { observe() {} },
    console,
  }, { filename: 'installed-app-preload.js' });

  const storage = exposed.get('cortexApp').storage;
  assert.equal(await storage.get('missing'), undefined);
  const committed = await storage.transaction(async (transaction) => {
    assert.equal(await transaction.get('counter'), undefined);
    assert.deepEqual(await transaction.keys('counter'), []);
    await transaction.set('counter', { count: 2 });
    await transaction.delete('legacy');
    return 'callback-result';
  });
  assert.equal(committed.revision, 1);
  assert.equal(committed.result, 'callback-result');
  const transactionCall = invocations.findLast(([, input]) => input?.action === 'transaction');
  assert.deepEqual(JSON.parse(JSON.stringify(transactionCall)), ['installed-app:storage', {
    action: 'transaction',
    transaction: {
      expectedRevision: 0,
      operations: [
        { type: 'set', key: 'counter', value: { count: 2 } },
        { type: 'delete', key: 'legacy' },
      ],
    },
  }]);
  await storage.transaction({ expectedRevision: 1, operations: [{ type: 'set', key: 'counter', value: { count: 3 } }] });
  assert.equal(invocations.at(-1)[1].action, 'transaction');
  const windows = exposed.get('cortexApp').windows;
  assert.deepEqual(JSON.parse(JSON.stringify(await windows.open({ name: 'details', path: 'details.html' }))), {
    ok: true, input: { name: 'details', path: 'details.html' },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(await windows.list())), [{ name: 'main', focused: true }]);
  await windows.focus('main');
  await windows.close('details');
  assert.deepEqual(JSON.parse(JSON.stringify(invocations.slice(-4))), [
    ['installed-app:window-open', { name: 'details', path: 'details.html' }],
    ['installed-app:window-list', null],
    ['installed-app:window-focus', { name: 'main' }],
    ['installed-app:window-close', { name: 'details' }],
  ]);
  const background = exposed.get('cortexApp').background;
  await background.start({ path: 'background.html' });
  await background.status();
  await background.stop();
  assert.deepEqual(JSON.parse(JSON.stringify(invocations.slice(-3))), [
    ['installed-app:background-start', { path: 'background.html' }],
    ['installed-app:background-status', null],
    ['installed-app:background-stop', null],
  ]);
  assert.doesNotMatch(source, /require\(['"](?:fs|node:fs|child_process|node:child_process)['"]\)/);
});
