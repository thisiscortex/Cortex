'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  createTaskNotificationPreferencesController,
  defaultPreferences,
} = require('./task-notification-preferences-main');

function fixture({ seedPreferences, seedSounds = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-notification-preferences-'));
  if (seedPreferences) fs.writeFileSync(path.join(root, 'task-notification-preferences.json'), JSON.stringify(seedPreferences));
  if (seedSounds.length) {
    const directory = path.join(root, 'notification-sounds');
    fs.mkdirSync(directory);
    for (const name of seedSounds) fs.writeFileSync(path.join(directory, name), Buffer.from('RIFFfixture'));
  }
  const frame = { url: 'http://localhost:3100/' };
  const main = { mainFrame: frame };
  const handlers = new Map();
  const protocolHandlers = new Map();
  const options = {
    app: { getPath: () => root },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    ipcMain: { handle: (key, fn) => handlers.set(key, fn), removeHandler: (key) => handlers.delete(key) },
    protocol: {
      handle: (scheme, fn) => protocolHandlers.set(scheme, fn),
      unhandle: (scheme) => protocolHandlers.delete(scheme),
    },
    getAppUrl: () => 'http://localhost:3100/',
    getMainWebContents: () => main,
    getMainWindow: () => ({ id: 'main' }),
  };
  let controller = createTaskNotificationPreferencesController(options);
  return {
    root, main, frame, handlers, protocolHandlers, options,
    event: { sender: main, senderFrame: frame },
    get controller() { return controller; },
    restart() { controller.dispose(); controller = createTaskNotificationPreferencesController(options); },
    dispose() { controller.dispose(); fs.rmSync(root, { recursive: true, force: true }); },
  };
}

test('loads defaults, validates updates, and recovers from corrupt state', async () => {
  const f = fixture();
  try {
    assert.deepEqual(await f.handlers.get('task-notifications:get-preferences')(f.event), defaultPreferences());
    const next = {
      ...defaultPreferences(),
      whenFocused: 'all',
      focusedStyle: 'system',
      kinds: { task_completed: false, approval_required: true, question_required: false, dot_message: false },
      sound: { id: 'builtin:pulse', volume: 0.4 },
    };
    assert.deepEqual(await f.handlers.get('task-notifications:set-preferences')(f.event, next), next);
    assert.throws(
      () => f.handlers.get('task-notifications:set-preferences')(f.event, { ...next, whenFocused: 'sometimes' }),
      { code: 'TASK_NOTIFICATION_PREFERENCES_INVALID' },
    );
    const saved = path.join(f.root, 'task-notification-preferences.json');
    if (process.platform !== 'win32') assert.equal(fs.statSync(saved).mode & 0o777, 0o600);
    fs.writeFileSync(saved, '{broken');
    f.restart();
    assert.deepEqual(f.controller.getPreferences(), defaultPreferences());
  } finally { f.dispose(); }
});

test('rejects untrusted IPC and serves custom files only by opaque id', async () => {
  const f = fixture();
  try {
    for (const event of [{ sender: f.main }, { sender: {}, senderFrame: f.frame }]) {
      assert.throws(() => f.handlers.get('task-notifications:get-preferences')(event), {
        code: 'TASK_NOTIFICATION_PREFERENCES_FORBIDDEN',
      });
    }
    const source = path.join(f.root, 'source.wav');
    fs.writeFileSync(source, Buffer.from('RIFFfixture'));
    f.options.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
    const chosen = await f.handlers.get('task-notifications:choose-sound')(f.event);
    assert.match(chosen.preferences.sound.id, /^custom:[a-f0-9]{32}$/);
    assert.equal(chosen.preferences.customSound.displayName, 'source.wav');
    f.controller.registerProtocol();
    const serve = f.protocolHandlers.get('cortex-notification-sound');
    const id = chosen.preferences.sound.id.slice('custom:'.length);
    assert.equal((await serve({ url: `cortex-notification-sound://sound/${id}` })).status, 200);
    assert.equal((await serve({ url: 'cortex-notification-sound://sound/../../etc/passwd' })).status, 404);
  } finally { f.dispose(); }
});

test('migrates v1 custom sound preferences and sweeps unrelated managed files', () => {
  const keep = 'a'.repeat(32);
  const stray = 'b'.repeat(32);
  const f = fixture({
    seedPreferences: {
      schemaVersion: 1,
      whenFocused: 'other-sessions',
      focusedStyle: 'in-app',
      kinds: { task_completed: true, approval_required: true, question_required: true },
      sound: { id: `custom:${keep}`, volume: 0.7 },
    },
    seedSounds: [`${keep}.wav`, `${stray}.wav`],
  });
  try {
    assert.deepEqual(f.controller.getPreferences().customSound, { fileId: keep, displayName: 'Custom sound' });
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.root, 'task-notification-preferences.json'), 'utf8')).schemaVersion, 2);
    assert.equal(fs.existsSync(path.join(f.root, 'notification-sounds', `${keep}.wav`)), true);
    assert.equal(fs.existsSync(path.join(f.root, 'notification-sounds', `${stray}.wav`)), false);
  } finally { f.dispose(); }
});

test('re-import replaces the prior custom file and remove falls back to chime', async () => {
  const f = fixture();
  try {
    const first = path.join(f.root, 'first.wav');
    const second = path.join(f.root, 'second.wav');
    fs.writeFileSync(first, Buffer.from('RIFFfirst'));
    fs.writeFileSync(second, Buffer.from('RIFFsecond'));
    const selections = [first, second];
    f.options.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selections.shift()] });
    await f.handlers.get('task-notifications:choose-sound')(f.event);
    const chosen = await f.handlers.get('task-notifications:choose-sound')(f.event);
    const directory = path.join(f.root, 'notification-sounds');
    assert.equal(fs.readdirSync(directory).length, 1);
    assert.equal(chosen.preferences.customSound.displayName, 'second.wav');
    const removed = await f.handlers.get('task-notifications:remove-custom-sound')(f.event);
    assert.equal(removed.sound.id, 'builtin:chime');
    assert.equal(removed.customSound, null);
    assert.deepEqual(fs.readdirSync(directory), []);
  } finally { f.dispose(); }
});

test('renderer preference saves cannot replace main-owned custom sound metadata', async () => {
  const f = fixture();
  try {
    const source = path.join(f.root, 'owned.wav');
    fs.writeFileSync(source, Buffer.from('RIFFowned'));
    f.options.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
    const chosen = await f.handlers.get('task-notifications:choose-sound')(f.event);
    const owned = chosen.preferences.customSound;
    const ownedFile = path.join(f.root, 'notification-sounds', `${owned.fileId}.wav`);

    const missingMetadata = await f.handlers.get('task-notifications:set-preferences')(f.event, {
      ...chosen.preferences,
      customSound: null,
    });
    assert.deepEqual(missingMetadata.customSound, owned);
    assert.equal(fs.existsSync(ownedFile), true);

    const spoofed = await f.handlers.get('task-notifications:set-preferences')(f.event, {
      ...missingMetadata,
      customSound: { fileId: 'f'.repeat(32), displayName: 'spoof.wav' },
    });
    assert.deepEqual(spoofed.customSound, owned);
    assert.throws(() => f.handlers.get('task-notifications:set-preferences')(f.event, {
      ...spoofed,
      sound: { ...spoofed.sound, id: `custom:${'f'.repeat(32)}` },
    }), { code: 'TASK_NOTIFICATION_PREFERENCES_INVALID' });
    assert.doesNotThrow(() => f.handlers.get('task-notifications:set-preferences')(f.event, {
      ...spoofed,
      sound: { ...spoofed.sound, id: `custom:${owned.fileId}` },
    }));

    f.restart();
    assert.deepEqual(f.controller.getPreferences().customSound, owned);
    assert.equal(fs.existsSync(ownedFile), true);
  } finally { f.dispose(); }
});
