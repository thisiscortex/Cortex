'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('background preload exposes portable storage only and supports callback transactions', async () => {
  const exposed = new Map();
  const invocations = [];
  let revision = 4;
  const electron = {
    contextBridge: { exposeInMainWorld: (name, value) => exposed.set(name, value) },
    ipcRenderer: {
      invoke: async (channel, input) => {
        invocations.push([channel, input]);
        if (channel === 'installed-app:info') return { id: 'fixture', windowName: 'background' };
        if (channel === 'installed-app:background-stop') return { stopped: true };
        if (input?.action === 'info') return { version: 1, revision, keyCount: 1 };
        if (input?.action === 'get') return { exists: true, value: { ticks: 9 }, revision };
        if (input?.action === 'keys') return { keys: ['background-heartbeat'], revision };
        if (input?.action === 'transaction') return { changed: true, revision: ++revision };
        return { changed: true, revision };
      },
    },
  };
  const source = fs.readFileSync(path.join(__dirname, 'installed-app-background-preload.js'), 'utf8');
  vm.runInNewContext(source, {
    require: (id) => {
      if (id === 'electron') return electron;
      throw new Error(`Unexpected background preload dependency: ${id}`);
    },
  }, { filename: 'installed-app-background-preload.js' });

  const bridge = exposed.get('cortexApp');
  assert.deepEqual(Object.keys(bridge).sort(), ['app', 'background', 'storage']);
  for (const forbidden of ['llm', 'windows', 'files', 'process', 'permissions', 'notifications', 'shortcuts', 'tray']) {
    assert.equal(bridge[forbidden], undefined, forbidden);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(await bridge.app.info())), { id: 'fixture', windowName: 'background' });
  const committed = await bridge.storage.transaction(async (transaction) => {
    assert.deepEqual(JSON.parse(JSON.stringify(await transaction.get('background-heartbeat'))), { ticks: 9 });
    assert.deepEqual(JSON.parse(JSON.stringify(await transaction.keys('background'))), ['background-heartbeat']);
    await transaction.set('background-heartbeat', { ticks: 10 });
    return 'tick';
  });
  assert.equal(committed.revision, 5);
  assert.equal(committed.result, 'tick');
  assert.deepEqual(JSON.parse(JSON.stringify(invocations.findLast(([, input]) => input?.action === 'transaction'))), [
    'installed-app:storage',
    { action: 'transaction', transaction: { expectedRevision: 4, operations: [
      { type: 'set', key: 'background-heartbeat', value: { ticks: 10 } },
    ] } },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(await bridge.background.stop())), { stopped: true });
  assert.doesNotMatch(source, /require\(['"](?:fs|node:fs|child_process|node:child_process)['"]\)/);
});
