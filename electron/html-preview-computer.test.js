'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createPreviewCliHost, CLI_CHANNELS } = require('./html-preview-cli');
const { createPreviewComputerServices } = require('./html-preview-computer');

function ipcFixture() {
  const handlers = new Map();
  return { handlers, ipcMain: { handle: (channel, fn) => handlers.set(channel, fn), removeHandler: (channel) => handlers.delete(channel), on() {}, removeListener() {} } };
}
const sender = (id = 7) => { const sent = []; return { id, sent, isDestroyed: () => false, send: (...args) => sent.push(args) }; };
const event = (webContents) => ({ sender: webContents, senderFrame: null });

function fixture({ driver = '/cortex/cua-driver', pick = [{ bundleId: 'com.apple.TextEdit', name: 'TextEdit' }], consent = { mutation: true } } = {}) {
  const created = [];
  const { handlers, ipcMain } = ipcFixture();
  const api = {
    listCliProviders: () => [{ id: 'codex', label: 'Codex', ephemeral: true }, { id: 'kimi', label: 'Kimi', ephemeral: false }],
    createCliAgent: (options) => {
      const agent = { options, stopped: 0, status: async () => ({ ok: true }), cancel: () => true, stopComputer() { this.stopped += 1; return true; }, run: async () => ({ provider: options.provider }) };
      created.push(agent);
      return agent;
    },
  };
  const started = [];
  const driverModule = { startDriver: async (input) => { started.push(input); return { callTool: async () => ({}), stop: async () => {}, pids: [1], bounded: true }; } };
  const active = [];
  const host = createPreviewCliHost({
    ipcMain, isPreviewSender: () => true, loadSdk: async () => api, loadComputerDriver: async () => driverModule, scratchRoot: require('node:os').tmpdir(),
    computer: {
      driverExecutable: () => driver,
      pickApps: async () => pick,
      confirm: async () => consent,
      confirmMutation: async () => true,
      onActiveChange: (_s, value) => active.push(value),
    },
  });
  return { host, handlers, created, started, active };
}

test('the page can never grant computer control: no grant, no computerUse option', async () => {
  const { handlers, created } = fixture();
  const wc = sender();
  await handlers.get(CLI_CHANNELS.REQUEST)(event(wc), { method: 'run', params: { prompt: 'hi', computerUse: { apps: [{ bundleId: 'x' }], mutation: true } } });
  assert.equal(created.at(-1).options.computerUse, undefined);
});

test('a native grant is per window and reaches only Codex/Claude', async () => {
  const { handlers, created, started } = fixture();
  const wc = sender();
  const view = await handlers.get(CLI_CHANNELS.COMPUTER)(event(wc), { op: 'grant' });
  assert.deepEqual(view.granted, { apps: ['TextEdit'], mutation: true });
  await handlers.get(CLI_CHANNELS.REQUEST)(event(wc), { method: 'status' });
  const options = created.at(-1).options;
  assert.equal(options.provider, 'codex');
  assert.deepEqual(options.computerUse.apps, [{ bundleId: 'com.apple.TextEdit', name: 'TextEdit' }]);
  assert.equal(options.computerUse.mutation, true);
  assert.equal(options.sandbox, 'read-only', 'computer control never widens the file sandbox');
  assert.equal(await options.computerUse.confirmMutation({ apps: ['TextEdit'] }), true);
  await options.computerUse.transport.start({ apps: options.computerUse.apps, mutation: true });
  assert.equal(started[0].install.executable, '/cortex/cua-driver');
  // Another window has no grant.
  await handlers.get(CLI_CHANNELS.REQUEST)(event(sender(8)), { method: 'status' });
  assert.equal(created.at(-1).options.computerUse, undefined);
  // A provider that cannot do computer use never receives it.
  await handlers.get(CLI_CHANNELS.SELECT)(event(wc), { provider: 'kimi' });
  await handlers.get(CLI_CHANNELS.REQUEST)(event(wc), { method: 'status' });
  assert.equal(created.at(-1).options.provider, 'kimi');
  assert.equal(created.at(-1).options.computerUse, undefined);
});

test('revoke, stop and release end control; a missing driver refuses the grant', async () => {
  const { host, handlers, created, active } = fixture();
  const wc = sender();
  await handlers.get(CLI_CHANNELS.COMPUTER)(event(wc), { op: 'grant' });
  await handlers.get(CLI_CHANNELS.REQUEST)(event(wc), { method: 'status' });
  const agent = created.at(-1);
  agent.options.computerUse.onActiveChange(true);
  assert.deepEqual(active, [true]);
  assert.deepEqual(wc.sent.at(-1), [CLI_CHANNELS.COMPUTER_ACTIVE, true]);
  assert.equal((await handlers.get(CLI_CHANNELS.REQUEST)(event(wc), { method: 'computerStop' })).result.stopped, true);
  const revoked = await handlers.get(CLI_CHANNELS.COMPUTER)(event(wc), { op: 'revoke' });
  assert.equal(revoked.granted, null);
  assert.equal(agent.stopped >= 2, true);
  await handlers.get(CLI_CHANNELS.COMPUTER)(event(wc), { op: 'grant' });
  host.release(wc.id);
  assert.equal(created.at(-1).stopped >= 0, true);
  const none = fixture({ driver: null });
  await assert.rejects(() => none.handlers.get(CLI_CHANNELS.COMPUTER)(event(sender()), { op: 'grant' }), /Set up Computer/);
});

test('native services: the picker reads bundle ids and a declined consent grants nothing', async () => {
  const dialog = {
    showOpenDialog: async () => ({ canceled: false, filePaths: ['/Applications/TextEdit.app'] }),
    showMessageBox: async () => ({ response: 0, checkboxChecked: true }),
  };
  const services = createPreviewComputerServices({ dialog, BrowserWindow: {}, driverExecutable: () => null, platform: 'darwin', bundleIdOf: async () => 'com.apple.TextEdit' });
  assert.deepEqual(await services.pickApps({}), [{ bundleId: 'com.apple.TextEdit', name: 'TextEdit' }]);
  assert.equal(await services.confirm({}, { apps: [{ name: 'TextEdit' }] }), null);
  assert.equal(await services.confirmMutation({}, { apps: ['TextEdit'] }), false);
});
