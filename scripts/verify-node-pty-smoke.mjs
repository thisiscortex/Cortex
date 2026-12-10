import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { ensureNodePtySpawnHelpersExecutable } = require('../electron/node-pty-assets.js');
const { createTerminalController } = require('../electron/terminal-main.js');

const nodePtyEntry = require.resolve('node-pty');
const nodePtyRoot = path.resolve(path.dirname(nodePtyEntry), '..');
const helpers = process.platform === 'win32'
  ? []
  : ensureNodePtySpawnHelpersExecutable(nodePtyRoot);

if (process.platform !== 'win32' && helpers.length === 0) {
  throw new Error(`No node-pty spawn-helper found under ${nodePtyRoot}`);
}
for (const helper of helpers) fs.accessSync(helper, fs.constants.X_OK);

const ipcHandlers = new Map();
const events = [];
const ipcMain = { handle: (channel, handler) => ipcHandlers.set(channel, handler) };
const getMainWindow = () => ({
  isDestroyed: () => false,
  webContents: { send: (channel, payload) => events.push({ channel, payload }) },
});
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex pty smoke '));
const controller = createTerminalController({ ipcMain, getMainWindow, projectDir: tempRoot });
const invoke = (channel, payload) => ipcHandlers.get(channel)?.({}, payload);

function waitForExit(id, timeoutMs = 8_000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const poll = () => {
      const event = events.find((entry) => entry.channel === 'terminal:exit' && entry.payload.id === id);
      if (event) return resolve(event.payload);
      if (Date.now() - started > timeoutMs) return reject(new Error(`PTY ${id} did not exit within ${timeoutMs}ms`));
      setTimeout(poll, 25);
    };
    poll();
  });
}

const enter = process.platform === 'win32' ? '\r\n' : '\n';
const exitCommand = process.platform === 'win32' ? 'exit' : 'exit';
const marker = `cortex-node-pty-ok-${Date.now()}`;
const pids = [];

try {
  const owned = invoke('terminal-create', { cwd: tempRoot, owner: 'codex:local:project:session-a' });
  pids.push(owned.pid);
  assert.equal(owned.owner, 'codex:local:project:session-a');
  assert.deepEqual(invoke('terminal-list', { owner: 'codex:local:project:session-b' }), []);
  assert.equal(invoke('terminal-list', { owner: 'codex:local:project:session-a' }).length, 1);
  assert.equal(invoke('terminal-write', { id: owned.id, owner: 'codex:local:project:session-b', data: 'echo denied\n' }), false);
  assert.equal(invoke('terminal-resize', { id: owned.id, owner: 'codex:local:project:session-b', cols: 90, rows: 30 }), false);
  assert.equal(invoke('terminal-kill', { id: owned.id, owner: 'codex:local:project:session-b' }), false);
  assert.equal(invoke('terminal-kill', { id: owned.id, owner: 'codex:local:project:session-a' }), true);
  await waitForExit(owned.id);

  const draftOwner = 'conversation:draft:codex:fixture';
  const durableOwner = 'session:codex:fixture-session';
  const adopted = invoke('terminal-create', { cwd: tempRoot, owner: draftOwner });
  pids.push(adopted.pid);
  assert.equal(invoke('terminal-adopt', { fromOwner: draftOwner, toOwner: durableOwner })[0]?.owner, durableOwner);
  assert.deepEqual(invoke('terminal-list', { owner: draftOwner }), []);
  assert.equal(invoke('terminal-list', { owner: durableOwner })[0]?.id, adopted.id);
  assert.equal(invoke('terminal-write', { id: adopted.id, owner: draftOwner, data: 'echo denied\n' }), false);
  const adoptedMarker = `cortex-adopted-pty-${Date.now()}`;
  assert.equal(invoke('terminal-write', { id: adopted.id, owner: durableOwner, data: `echo ${adoptedMarker}${enter}${exitCommand}${enter}` }), true);
  const adoptedExit = await waitForExit(adopted.id);
  assert.equal(adoptedExit.owner, durableOwner);
  assert.ok(events.some((entry) => entry.channel === 'terminal:data'
    && entry.payload.id === adopted.id && entry.payload.owner === durableOwner && entry.payload.data.includes(adoptedMarker)));
  assert.equal(invoke('terminal-kill', { id: adopted.id, owner: draftOwner }), false);
  assert.equal(invoke('terminal-kill', { id: adopted.id, owner: durableOwner }), true);

  const first = invoke('terminal-create', { cwd: tempRoot, cols: 80, rows: 24 });
  pids.push(first.pid);
  assert.equal(invoke('terminal-resize', { id: first.id, cols: 92, rows: 31 }), true);
  assert.equal(invoke('terminal-write', { id: first.id, data: `echo ${marker}${enter}${exitCommand}${enter}` }), true);
  const firstExit = await waitForExit(first.id);
  assert.equal(firstExit.exitCode, 0);
  assert.ok(events.some((entry) => entry.channel === 'terminal:data' && entry.payload.id === first.id && entry.payload.data.includes(marker)));
  assert.equal(invoke('terminal-kill', { id: first.id }), true, 'kill after exit must be harmless');

  const killed = invoke('terminal-create', { cwd: tempRoot });
  pids.push(killed.pid);
  assert.equal(invoke('terminal-kill', { id: killed.id }), true);
  assert.equal(invoke('terminal-kill', { id: killed.id }), true, 'repeated kill must be idempotent');
  await waitForExit(killed.id);

  const recreated = invoke('terminal-create', { cwd: tempRoot });
  pids.push(recreated.pid);
  assert.equal(invoke('terminal-write', { id: recreated.id, data: `${exitCommand}${enter}` }), true);
  await waitForExit(recreated.id);
  assert.deepEqual(controller.list(), []);
} finally {
  controller.killAll();
  fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 75 });
}

for (const pid of pids) {
  assert.throws(() => process.kill(pid, 0), undefined, `PTY child ${pid} must not remain alive`);
}

console.log(JSON.stringify({
  ok: true,
  platform: process.platform,
  arch: process.arch,
  lifecycle: ['create', 'data', 'resize', 'exit', 'kill-before-exit', 'kill-after-exit', 'adopt-owner', 'recreate'],
  helpers: helpers.map((helper) => path.relative(nodePtyRoot, helper)),
}, null, 2));
