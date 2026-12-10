'use strict';

const fsDefault = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { isExactMainTopFrame } = require('./task-notification-permission-main');

const SCHEMA_VERSION = 2;
const MAX_SOUND_BYTES = 2 * 1024 * 1024;
const MAX_SOUND_NAME_LENGTH = 80;
const PROTOCOL_SCHEME = 'cortex-notification-sound';
const BUILTIN_SOUND_IDS = new Set(['builtin:chime', 'builtin:pulse', 'builtin:bell']);
const WHEN_FOCUSED = new Set(['off', 'other-sessions', 'all']);
const FOCUSED_STYLES = new Set(['in-app', 'system']);
const SOUND_EXTENSIONS = Object.freeze({ mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg' });

function defaultPreferences() {
  return {
    schemaVersion: SCHEMA_VERSION,
    whenFocused: 'other-sessions',
    focusedStyle: 'in-app',
    kinds: { task_completed: true, approval_required: true, question_required: true, dot_message: true },
    sound: { id: 'builtin:chime', volume: 0.8 },
    customSound: null,
  };
}

function normalizedCustomSound(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const fileId = typeof value.fileId === 'string' && /^[a-f0-9]{32}$/.test(value.fileId) ? value.fileId : null;
  const displayName = typeof value.displayName === 'string' ? value.displayName.trim() : '';
  if (!fileId || !displayName || displayName.length > MAX_SOUND_NAME_LENGTH || /[\u0000-\u001f\u007f]/.test(displayName)) return null;
  return { fileId, displayName };
}

function validSoundId(value, customSound) {
  return value === 'none' || BUILTIN_SOUND_IDS.has(value)
    || !!customSound && value === `custom:${customSound.fileId}`;
}

function normalizeTaskNotificationPreferences(value) {
  const fallback = defaultPreferences();
  if (!value || typeof value !== 'object' || Array.isArray(value) || (value.schemaVersion !== 1 && value.schemaVersion !== SCHEMA_VERSION)) return fallback;
  const migratedId = typeof value.sound?.id === 'string' ? /^custom:([a-f0-9]{32})$/.exec(value.sound.id)?.[1] : null;
  const customSound = value.schemaVersion === 1 && migratedId
    ? { fileId: migratedId, displayName: 'Custom sound' }
    : normalizedCustomSound(value.customSound);
  return {
    schemaVersion: SCHEMA_VERSION,
    whenFocused: WHEN_FOCUSED.has(value.whenFocused) ? value.whenFocused : fallback.whenFocused,
    focusedStyle: FOCUSED_STYLES.has(value.focusedStyle) ? value.focusedStyle : fallback.focusedStyle,
    kinds: {
      task_completed: typeof value.kinds?.task_completed === 'boolean' ? value.kinds.task_completed : fallback.kinds.task_completed,
      approval_required: typeof value.kinds?.approval_required === 'boolean' ? value.kinds.approval_required : fallback.kinds.approval_required,
      question_required: typeof value.kinds?.question_required === 'boolean' ? value.kinds.question_required : fallback.kinds.question_required,
      // Added with ChatGPT Dots: a saved file without it keeps dot messages on.
      dot_message: typeof value.kinds?.dot_message === 'boolean' ? value.kinds.dot_message : fallback.kinds.dot_message,
    },
    sound: {
      id: validSoundId(value.sound?.id, customSound) ? value.sound.id : fallback.sound.id,
      volume: Number.isFinite(value.sound?.volume) && value.sound.volume >= 0 && value.sound.volume <= 1
        ? value.sound.volume
        : fallback.sound.volume,
    },
    customSound,
  };
}

function preferencesAreValid(value, currentCustomSound = normalizedCustomSound(value?.customSound)) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.schemaVersion !== SCHEMA_VERSION) return false;
  const normalized = normalizeTaskNotificationPreferences({ ...value, customSound: currentCustomSound });
  return normalized.whenFocused === value.whenFocused
    && normalized.focusedStyle === value.focusedStyle
    && normalized.kinds.task_completed === value.kinds?.task_completed
    && normalized.kinds.approval_required === value.kinds?.approval_required
    && normalized.kinds.question_required === value.kinds?.question_required
    // A renderer from before Dots does not send the switch; that is not invalid.
    && (value.kinds?.dot_message === undefined || normalized.kinds.dot_message === value.kinds.dot_message)
    && normalized.sound.id === value.sound?.id
    && normalized.sound.volume === value.sound?.volume;
}

function createTaskNotificationPreferencesController({
  app,
  dialog,
  ipcMain,
  protocol,
  getAppUrl,
  getMainWebContents,
  getMainWindow,
  fs = fsDefault,
}) {
  const userData = app.getPath('userData');
  const preferencesPath = path.join(userData, 'task-notification-preferences.json');
  const soundsDirectory = path.join(userData, 'notification-sounds');
  let preferences = defaultPreferences();
  let needsMigration = false;
  let protocolRegistered = false;

  try {
    const saved = JSON.parse(fs.readFileSync(preferencesPath, 'utf8'));
    needsMigration = saved?.schemaVersion === 1;
    preferences = normalizeTaskNotificationPreferences(saved);
  } catch {
    preferences = defaultPreferences();
  }

  function removeCustomSoundFiles(fileId) {
    if (!/^[a-f0-9]{32}$/.test(fileId)) return;
    for (const extension of Object.keys(SOUND_EXTENSIONS)) {
      try { fs.rmSync(path.join(soundsDirectory, `${fileId}.${extension}`), { force: true }); } catch { /* Best effort cleanup. */ }
    }
  }

  function sweepCustomSoundFiles() {
    const keep = preferences.customSound?.fileId || null;
    let entries;
    try { entries = fs.readdirSync(soundsDirectory, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const match = /^([a-f0-9]{32})\.(mp3|wav|m4a|ogg)$/.exec(entry.name);
      if (match && match[1] !== keep) {
        try { fs.rmSync(path.join(soundsDirectory, entry.name), { force: true }); } catch { /* Best effort cleanup. */ }
      }
    }
  }

  function persist() {
    fs.mkdirSync(userData, { recursive: true, mode: 0o700 });
    const temporary = `${preferencesPath}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temporary, `${JSON.stringify(preferences, null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(temporary, preferencesPath);
      try { fs.chmodSync(preferencesPath, 0o600); } catch { /* Windows ACLs are inherited from userData. */ }
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }

  if (needsMigration) {
    try { persist(); } catch { /* Keep migrated in memory; notification settings must not block app startup. */ }
  }
  sweepCustomSoundFiles();

  function getPreferences() {
    return structuredClone(preferences);
  }

  function setPreferences(value) {
    if (!preferencesAreValid(value, preferences.customSound)) {
      throw Object.assign(new Error('Notification preferences are invalid.'), { code: 'TASK_NOTIFICATION_PREFERENCES_INVALID' });
    }
    const previous = preferences;
    preferences = normalizeTaskNotificationPreferences({ ...value, customSound: preferences.customSound });
    try { persist(); }
    catch (error) { preferences = previous; throw error; }
    return getPreferences();
  }

  async function chooseSound() {
    const result = await dialog.showOpenDialog(getMainWindow?.() ?? undefined, {
      title: 'Choose notification sound',
      properties: ['openFile'],
      filters: [{ name: 'Audio', extensions: Object.keys(SOUND_EXTENSIONS) }],
    });
    if (result.canceled || !result.filePaths?.[0]) return { canceled: true };
    const source = result.filePaths[0];
    const extension = path.extname(source).slice(1).toLowerCase();
    if (!Object.hasOwn(SOUND_EXTENSIONS, extension)) throw new Error('Choose an MP3, WAV, M4A, or OGG file.');
    const stat = fs.lstatSync(source);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > MAX_SOUND_BYTES) {
      throw new Error('Custom notification sounds must be regular files no larger than 2 MB.');
    }
    fs.mkdirSync(soundsDirectory, { recursive: true, mode: 0o700 });
    const fileId = randomBytes(16).toString('hex');
    const destination = path.join(soundsDirectory, `${fileId}.${extension}`);
    fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
    try { fs.chmodSync(destination, 0o600); } catch { /* Windows ACLs are inherited from userData. */ }
    const previous = preferences;
    const displayName = path.basename(source).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_SOUND_NAME_LENGTH) || 'Custom sound';
    preferences = {
      ...preferences,
      sound: { ...preferences.sound, id: `custom:${fileId}` },
      customSound: { fileId, displayName },
    };
    try {
      persist();
    } catch (error) {
      preferences = previous;
      removeCustomSoundFiles(fileId);
      throw error;
    }
    if (previous.customSound?.fileId && previous.customSound.fileId !== fileId) {
      removeCustomSoundFiles(previous.customSound.fileId);
    }
    return { canceled: false, preferences: getPreferences() };
  }

  function removeCustomSound() {
    const previous = preferences.customSound;
    if (!previous) return getPreferences();
    const priorPreferences = preferences;
    preferences = {
      ...preferences,
      sound: preferences.sound.id === `custom:${previous.fileId}`
        ? { ...preferences.sound, id: 'builtin:chime' }
        : preferences.sound,
      customSound: null,
    };
    try { persist(); }
    catch (error) { preferences = priorPreferences; throw error; }
    removeCustomSoundFiles(previous.fileId);
    return getPreferences();
  }

  function registerProtocol() {
    if (protocolRegistered || typeof protocol?.handle !== 'function') return;
    protocol.handle(PROTOCOL_SCHEME, (request) => {
      try {
        const url = new URL(request.url);
        const fileId = url.hostname === 'sound' ? url.pathname.replace(/^\/+/, '') : '';
        if (!/^[a-f0-9]{32}$/.test(fileId)) return new Response('Not found', { status: 404 });
        for (const [extension, contentType] of Object.entries(SOUND_EXTENSIONS)) {
          const candidate = path.join(soundsDirectory, `${fileId}.${extension}`);
          if (!fs.existsSync(candidate)) continue;
          const stat = fs.lstatSync(candidate);
          if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_SOUND_BYTES) break;
          return new Response(fs.readFileSync(candidate), {
            headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' },
          });
        }
      } catch { /* Return the same bounded miss for malformed URLs/files. */ }
      return new Response('Not found', { status: 404 });
    });
    protocolRegistered = true;
  }

  function assertSender(event) {
    if (isExactMainTopFrame(event, getMainWebContents, getAppUrl)) return;
    throw Object.assign(new Error('Notification preferences require the Cortex workspace top frame.'), { code: 'TASK_NOTIFICATION_PREFERENCES_FORBIDDEN' });
  }

  const handlers = {
    'task-notifications:get-preferences': getPreferences,
    'task-notifications:set-preferences': setPreferences,
    'task-notifications:choose-sound': chooseSound,
    'task-notifications:remove-custom-sound': removeCustomSound,
  };
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, value) => {
      assertSender(event);
      return handler(value);
    });
  }

  return {
    getPreferences,
    setPreferences,
    chooseSound,
    registerProtocol,
    dispose() {
      for (const channel of Object.keys(handlers)) ipcMain.removeHandler(channel);
      if (protocolRegistered) protocol.unhandle?.(PROTOCOL_SCHEME);
      protocolRegistered = false;
    },
  };
}

module.exports = {
  BUILTIN_SOUND_IDS,
  MAX_SOUND_BYTES,
  PROTOCOL_SCHEME,
  createTaskNotificationPreferencesController,
  defaultPreferences,
  normalizeTaskNotificationPreferences,
  preferencesAreValid,
};
