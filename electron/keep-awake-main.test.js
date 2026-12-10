'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  createKeepAwakeController,
  defaultPreferences,
  hasRunningTurn,
  normalizeKeepAwakePreferences,
} = require('./keep-awake-main');

function fixture({ seedPreferences, running = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-keep-awake-'));
  if (seedPreferences) fs.writeFileSync(path.join(root, 'keep-awake-preferences.json'), JSON.stringify(seedPreferences));
  const frame = { url: 'http://localhost:3100/' };
  const main = { mainFrame: frame };
  const handlers = new Map();
  const started = new Set();
  const calls = [];
  let nextId = 1;
  const state = { running, ok: true, intervals: [] };
  const options = {
    app: { getPath: () => root },
    ipcMain: { handle: (key, fn) => handlers.set(key, fn), removeHandler: (key) => handlers.delete(key) },
    powerSaveBlocker: {
      start: (type) => { const id = nextId++; started.add(id); calls.push(['start', type]); return id; },
      stop: (id) => { started.delete(id); calls.push(['stop', id]); },
      isStarted: (id) => started.has(id),
    },
    getAppUrl: () => 'http://localhost:3100/',
    getMainWebContents: () => main,
    fetchImpl: async (url) => {
      calls.push(['fetch', String(url)]);
      return { ok: state.ok, json: async () => ({ running: state.running }) };
    },
    setIntervalImpl: (fn) => { state.intervals.push(fn); return { fn }; },
    clearIntervalImpl: (timer) => { state.intervals = state.intervals.filter((fn) => fn !== timer.fn); },
    log: {},
  };
  let controller = createKeepAwakeController(options);
  return {
    root, handlers, calls, started, state, options,
    event: { sender: main, senderFrame: frame },
    get controller() { return controller; },
    restart() { controller.dispose(); controller = createKeepAwakeController(options); },
    dispose() { controller.dispose(); fs.rmSync(root, { recursive: true, force: true }); },
  };
}

test('defaults to off and recovers from corrupt or foreign state', () => {
  assert.deepEqual(normalizeKeepAwakePreferences(null), defaultPreferences());
  assert.deepEqual(normalizeKeepAwakePreferences({ schemaVersion: 9, enabled: true }), defaultPreferences());
  assert.deepEqual(normalizeKeepAwakePreferences({ schemaVersion: 1, enabled: 'yes' }), defaultPreferences());
  assert.deepEqual(normalizeKeepAwakePreferences({ schemaVersion: 1, enabled: true }), { schemaVersion: 1, enabled: true });
});

test('only counts turns that are not already stopping', () => {
  assert.equal(hasRunningTurn({ running: [] }), false);
  assert.equal(hasRunningTurn({ running: [{ state: 'stopping' }] }), false);
  assert.equal(hasRunningTurn({ running: [{ state: 'stopping' }, { state: 'running' }] }), true);
  assert.equal(hasRunningTurn({ running: 'nope' }), false);
  assert.equal(hasRunningTurn(null), false);
});

test('disabled controller never polls or blocks sleep', async () => {
  const f = fixture({ running: [{ state: 'running' }] });
  try {
    f.controller.start();
    await f.controller.refresh();
    assert.deepEqual(f.calls, []);
    assert.equal(f.state.intervals.length, 0);
    assert.deepEqual(await f.handlers.get('keep-awake:status')(f.event), { enabled: false, active: false });
  } finally { f.dispose(); }
});

test('blocks sleep only while a turn runs, and persists the opt-in', async () => {
  const f = fixture();
  try {
    f.controller.start();
    assert.deepEqual(await f.handlers.get('keep-awake:set')(f.event, { enabled: true }), { enabled: true, active: false });
    assert.equal(f.state.intervals.length, 1);
    await f.controller.refresh();
    assert.equal(f.started.size, 0);

    f.state.running = [{ state: 'running' }];
    await f.controller.refresh();
    assert.deepEqual(f.controller.status(), { enabled: true, active: true });
    assert.deepEqual(f.calls.filter(([kind]) => kind === 'start'), [['start', 'prevent-app-suspension']]);

    // A repeated poll with the same answer must not start a second blocker.
    await f.controller.refresh();
    assert.equal(f.calls.filter(([kind]) => kind === 'start').length, 1);

    // A failed poll keeps the last known state.
    f.state.ok = false;
    await f.controller.refresh();
    assert.equal(f.controller.status().active, true);
    f.state.ok = true;

    f.state.running = [];
    await f.controller.refresh();
    assert.deepEqual(f.controller.status(), { enabled: true, active: false });

    const saved = JSON.parse(fs.readFileSync(path.join(f.root, 'keep-awake-preferences.json'), 'utf8'));
    assert.deepEqual(saved, { schemaVersion: 1, enabled: true });
    f.restart();
    assert.equal(f.controller.status().enabled, true);
  } finally { f.dispose(); }
});

test('turning off or disposing releases an active blocker', async () => {
  const f = fixture({ seedPreferences: { schemaVersion: 1, enabled: true }, running: [{ state: 'running' }] });
  try {
    f.controller.start();
    await f.controller.refresh();
    assert.equal(f.started.size, 1);
    assert.deepEqual(f.controller.setEnabled({ enabled: false }), { enabled: false, active: false });
    assert.equal(f.started.size, 0);
    assert.equal(f.state.intervals.length, 0);

    f.controller.setEnabled({ enabled: true });
    await f.controller.refresh();
    assert.equal(f.started.size, 1);
    f.controller.dispose();
    assert.equal(f.started.size, 0);
    assert.equal(f.handlers.size, 0);
  } finally { f.dispose(); }
});

test('rejects invalid values and non-workspace senders', () => {
  const f = fixture();
  try {
    assert.throws(() => f.handlers.get('keep-awake:set')(f.event, { enabled: 'true' }), { code: 'KEEP_AWAKE_INVALID' });
    assert.throws(() => f.handlers.get('keep-awake:set')(f.event, null), { code: 'KEEP_AWAKE_INVALID' });
    const foreign = { sender: {}, senderFrame: { url: 'http://localhost:3100/' } };
    assert.throws(() => f.handlers.get('keep-awake:status')(foreign), { code: 'KEEP_AWAKE_FORBIDDEN' });
    const subframe = { sender: f.event.sender, senderFrame: { url: 'http://localhost:3100/' } };
    assert.throws(() => f.handlers.get('keep-awake:set')(subframe, { enabled: true }), { code: 'KEEP_AWAKE_FORBIDDEN' });
    assert.equal(fs.existsSync(path.join(f.root, 'keep-awake-preferences.json')), false);
  } finally { f.dispose(); }
});
