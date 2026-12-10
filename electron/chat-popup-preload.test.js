'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('chat popup exposes main-process clipboard read and write helpers', async () => {
  const exposed = new Map();
  const invocations = [];
  const electron = {
    contextBridge: { exposeInMainWorld: (name, value) => exposed.set(name, value) },
    ipcRenderer: { invoke: async (channel, ...args) => { invocations.push([channel, ...args]); return channel.endsWith('read') ? 'native clipboard' : true; }, on: () => {}, removeListener: () => {} },
  };
  const source = fs.readFileSync(path.join(__dirname, 'chat-popup-preload.js'), 'utf8');
  vm.runInNewContext(source, {
    require: (id) => {
      if (id === 'electron') return electron;
      throw new Error(`Unexpected preload dependency: ${id}`);
    },
    process: { platform: 'darwin' },
  }, { filename: 'chat-popup-preload.js' });

  const bridge = exposed.get('claudeSessions');
  assert.equal(await bridge.clipboard.readText(), 'native clipboard');
  await bridge.clipboard.writeText('/tmp/readme.md');
  assert.deepEqual(invocations, [['chat-popup:clipboard-read'], ['chat-popup:clipboard-write', '/tmp/readme.md']]);
});
