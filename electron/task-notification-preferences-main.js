'use strict';

const fsDefault = require('node:fs');
const os = require('node:os');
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
const PLACEMENTS = new Set(['auto', 'top-right', 'top-left', 'bottom-right', 'bottom-left']);
const ALERT_DURATION_MIN_SEC = 4;
const ALERT_DURATION_MAX_SEC = 30;
const SOUND_EXTENSIONS = Object.freeze({ mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg' });

// First bytes of each accepted format; a path from chat must really be audio.
function looksLikeAudio(extension, head) {
  const ascii = (start, text) => head.subarray(start, start + text.length).toString('latin1') === text;
  if (extension === 'wav') return ascii(0, 'RIFF') && ascii(8, 'WAVE');
  if (extension === 'ogg') return ascii(0, 'OggS');
  if (extension === 'm4a') return ascii(4, 'ftyp');
  if (extension === 'mp3') return ascii(0, 'ID3') || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0);
  return false;
}

function soundDisplayName(value) {
  return String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_SOUND_NAME_LENGTH);
}

function defaultPreferences() {
  return {
    schemaVersion: SCHEMA_VERSION,
    whenFocused: 'other-sessions',
    focusedStyle: 'in-app',
    kinds: { task_completed: true, approval_required: true, question_required: true, app_alert: true, dot_message: true },
    sound: { id: 'builtin:chime', volume: 0.8 },
    customSound: null,
    placement: 'auto',
    alertDurationSec: 12,
    allowAppStyling: true,
  };
}

function validAlertDuration(value) {
  return Number.isInteger(value) && value >= ALERT_DURATION_MIN_SEC && value <= ALERT_DURATION_MAX_SEC;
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
      // Added after schema 2 shipped: a saved file without it keeps app alerts on.
      app_alert: typeof value.kinds?.app_alert === 'boolean' ? value.kinds.app_alert : fallback.kinds.app_alert,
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
    // Added after schema 2 shipped: a saved file without them keeps today's behavior.
    placement: PLACEMENTS.has(value.placement) ? value.placement : fallback.placement,
    alertDurationSec: validAlertDuration(value.alertDurationSec) ? value.alertDurationSec : fallback.alertDurationSec,
    allowAppStyling: typeof value.allowAppStyling === 'boolean' ? value.allowAppStyling : fallback.allowAppStyling,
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
    // A renderer from before app alerts does not send the switch; that is not invalid.
    && (value.kinds?.app_alert === undefined || normalized.kinds.app_alert === value.kinds.app_alert)
    && (value.kinds?.dot_message === undefined || normalized.kinds.dot_message === value.kinds.dot_message)
    && normalized.sound.id === value.sound?.id
    && normalized.sound.volume === value.sound?.volume
    // A renderer from before these settings does not send them; that is not invalid.
    && (value.placement === undefined || normalized.placement === value.placement)
    && (value.alertDurationSec === undefined || normalized.alertDurationSec === value.alertDurationSec)
    && (value.allowAppStyling === undefined || normalized.allowAppStyling === value.allowAppStyling);
}

const PATCH_KEYS = new Set(['placement', 'sound', 'volume', 'alertDurationSec', 'kinds', 'whenFocused', 'focusedStyle', 'allowAppStyling']);

/**
 * Applies a partial change (from chat or voice) to the current preferences.
 * `sound` is a short name ('none', 'chime', 'pulse', 'bell', 'custom'); a
 * custom sound can only be picked once the user has imported one in Settings.
 * Returns the full candidate, or throws with a message meant for the model.
 */
function applyPreferencesPatch(current, patch) {
  const invalid = (message) => Object.assign(new Error(message), { code: 'TASK_NOTIFICATION_PREFERENCES_INVALID' });
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw invalid('The change must be an object.');
  const unknown = Object.keys(patch).filter((key) => !PATCH_KEYS.has(key));
  if (unknown.length) throw invalid(`Unknown setting: ${unknown.join(', ')}.`);
  const next = structuredClone(current);
  if (patch.placement !== undefined) {
    if (!PLACEMENTS.has(patch.placement)) throw invalid(`placement must be one of ${[...PLACEMENTS].join(', ')}.`);
    next.placement = patch.placement;
  }
  if (patch.sound !== undefined) {
    if (patch.sound === 'none') next.sound.id = 'none';
    else if (patch.sound === 'custom') {
      if (!current.customSound) throw invalid('No custom sound has been imported. Import one with notification_sound_import, or the user can in Settings > Notifications.');
      next.sound.id = `custom:${current.customSound.fileId}`;
    } else if (BUILTIN_SOUND_IDS.has(`builtin:${patch.sound}`)) next.sound.id = `builtin:${patch.sound}`;
    else throw invalid('sound must be one of none, chime, pulse, bell, custom.');
  }
  if (patch.volume !== undefined) {
    if (!Number.isFinite(patch.volume) || patch.volume < 0 || patch.volume > 1) throw invalid('volume must be between 0 and 1.');
    next.sound.volume = Math.round(patch.volume * 100) / 100;
  }
  if (patch.alertDurationSec !== undefined) {
    if (!validAlertDuration(patch.alertDurationSec)) throw invalid(`alertDurationSec must be a whole number from ${ALERT_DURATION_MIN_SEC} to ${ALERT_DURATION_MAX_SEC}.`);
    next.alertDurationSec = patch.alertDurationSec;
  }
  if (patch.whenFocused !== undefined) {
    if (!WHEN_FOCUSED.has(patch.whenFocused)) throw invalid(`whenFocused must be one of ${[...WHEN_FOCUSED].join(', ')}.`);
    next.whenFocused = patch.whenFocused;
  }
  if (patch.focusedStyle !== undefined) {
    if (!FOCUSED_STYLES.has(patch.focusedStyle)) throw invalid(`focusedStyle must be one of ${[...FOCUSED_STYLES].join(', ')}.`);
    next.focusedStyle = patch.focusedStyle;
  }
  if (patch.allowAppStyling !== undefined) {
    if (typeof patch.allowAppStyling !== 'boolean') throw invalid('allowAppStyling must be true or false.');
    next.allowAppStyling = patch.allowAppStyling;
  }
  if (patch.kinds !== undefined) {
    if (!patch.kinds || typeof patch.kinds !== 'object' || Array.isArray(patch.kinds)) throw invalid('kinds must be an object of on/off switches.');
    for (const [kind, enabled] of Object.entries(patch.kinds)) {
      if (!Object.hasOwn(next.kinds, kind)) throw invalid(`Unknown notification kind: ${kind}.`);
      if (typeof enabled !== 'boolean') throw invalid(`kinds.${kind} must be true or false.`);
      next.kinds[kind] = enabled;
    }
  }
  return next;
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
    return commit(normalizeTaskNotificationPreferences({ ...preferences, ...value, customSound: preferences.customSound }));
  }

  function updatePreferences(patch) {
    return commit(normalizeTaskNotificationPreferences(applyPreferencesPatch(preferences, patch)));
  }

  function commit(next) {
    const previous = preferences;
    preferences = next;
    try { persist(); }
    catch (error) { preferences = previous; throw error; }
    announce();
    return getPreferences();
  }

  // An open Settings page must not keep showing values chat or voice replaced.
  function announce() {
    try {
      const contents = getMainWebContents?.();
      if (contents && !contents.isDestroyed?.()) contents.send('task-notifications:preferences-changed', getPreferences());
    } catch { /* The saved value is what matters; the page reloads on next open. */ }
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
    adoptCustomSound(fileId, soundDisplayName(path.basename(source)) || 'Custom sound');
    return { canceled: false, preferences: getPreferences() };
  }

  /**
   * Imports a sound file named by chat or voice. The path comes from a model,
   * not a file dialog, so it is opened without following links, read through
   * that one descriptor, and must start like the audio format it claims.
   */
  function importSoundFromPath(input) {
    const invalid = (message) => Object.assign(new Error(message), { code: 'TASK_NOTIFICATION_PREFERENCES_INVALID' });
    const raw = typeof input?.path === 'string' ? input.path.trim() : '';
    if (!raw || raw.length > 4096 || /[\u0000]/.test(raw)) throw invalid('path must be the full path of an audio file.');
    const source = path.resolve(raw === '~' || raw.startsWith('~/') ? path.join(os.homedir(), raw.slice(1)) : raw);
    if (!path.isAbsolute(raw) && !raw.startsWith('~/')) throw invalid('path must be absolute, e.g. /Users/me/Music/alert.mp3.');
    const extension = path.extname(source).slice(1).toLowerCase();
    if (!Object.hasOwn(SOUND_EXTENSIONS, extension)) throw invalid('The file must be an MP3, WAV, M4A, or OGG file.');
    let name = null;
    if (input?.name !== undefined) {
      name = soundDisplayName(input.name);
      if (!name) throw invalid('name must have visible text.');
    }
    let bytes;
    let fd;
    try {
      fd = fs.openSync(source, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    } catch (error) {
      throw invalid(error?.code === 'ENOENT' ? `No file at ${source}.` : error?.code === 'ELOOP' ? 'The file must not be a symbolic link.' : `Cannot read ${source}.`);
    }
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_SOUND_BYTES) {
        throw invalid('Custom notification sounds must be regular files no larger than 2 MB.');
      }
      bytes = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const read = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
        if (read === 0) break;
        offset += read;
      }
      bytes = bytes.subarray(0, offset);
    } finally {
      fs.closeSync(fd);
    }
    if (!looksLikeAudio(extension, bytes.subarray(0, 12))) throw invalid(`That file is not a valid ${extension.toUpperCase()} audio file.`);
    fs.mkdirSync(soundsDirectory, { recursive: true, mode: 0o700 });
    const fileId = randomBytes(16).toString('hex');
    fs.writeFileSync(path.join(soundsDirectory, `${fileId}.${extension}`), bytes, { mode: 0o600, flag: 'wx' });
    adoptCustomSound(fileId, name || soundDisplayName(path.basename(source)) || 'Custom sound');
    return getPreferences();
  }

  // Makes an imported file the custom sound in use; the file it replaces is removed.
  function adoptCustomSound(fileId, displayName) {
    const previous = preferences;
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
    announce();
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
    announce();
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
    updatePreferences,
    importSoundFromPath,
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
  applyPreferencesPatch,
  createTaskNotificationPreferencesController,
  defaultPreferences,
  normalizeTaskNotificationPreferences,
  preferencesAreValid,
};
