'use strict';

const fsDefault = require('node:fs');
const path = require('node:path');
const { createNativeNotificationPermission } = require('./task-notification-native');

const SCHEMA_VERSION = 2; // v1's renderer-reported grants were not OS consent.
const SETTINGS_URLS = Object.freeze({
  darwin: 'x-apple.systempreferences:com.apple.preference.notifications',
  win32: 'ms-settings:notifications',
});
const STATES = new Set(['granted', 'denied', 'default', 'unsupported', 'unknown', 'not-required']);

function isExactMainTopFrame(event, getMainWebContents, getAppUrl) {
  const main = getMainWebContents?.();
  if (!main || event?.sender !== main || event.senderFrame !== main.mainFrame) return false;
  try { return new URL(event.senderFrame.url).origin === new URL(getAppUrl()).origin; }
  catch { return false; }
}

// These Chromium handlers are a security policy, never an OS authorization probe.
function createTaskNotificationPermissionPolicy({ getAppUrl, getMainWebContents, hasPermission = () => false } = {}) {
  const allows = (contents, permission, origins, details) => {
    if (permission !== 'notifications' || !hasPermission() || contents !== getMainWebContents?.() || details?.isMainFrame !== true) return false;
    try {
      const expected = new URL(getAppUrl()).origin;
      const declared = origins.filter(value => typeof value === 'string' && value);
      return declared.length > 0 && declared.every(value => new URL(value).origin === expected);
    } catch { return false; }
  };
  return Object.freeze({
    allowsPermissionCheck: (contents, permission, origin, details) => allows(contents, permission, [origin, details?.requestingUrl, details?.embeddingOrigin], details),
    allowsPermissionRequest: (contents, permission, details) => allows(contents, permission, [details?.requestingUrl, details?.securityOrigin], details),
  });
}

function createTaskNotificationPermissionController({
  app, appUserModelId, ipcMain, shell, Notification, getAppUrl, getMainWebContents,
  fs = fsDefault, platform = process.platform,
  native = createNativeNotificationPermission({ app, appUserModelId, shell, Notification, platform }),
}) {
  const recordPath = path.join(app.getPath('userData'), 'task-notification-permission.json');
  let record = { schemaVersion: SCHEMA_VERSION, checkedVersion: null, choice: null };
  try {
    const saved = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
    if (saved.schemaVersion === SCHEMA_VERSION) record = {
      schemaVersion: SCHEMA_VERSION,
      checkedVersion: typeof saved.checkedVersion === 'string' ? saved.checkedVersion : null,
      choice: saved.choice === 'allowed' || saved.choice === 'not-now' ? saved.choice : null,
    };
  } catch { /* First launch or corrupt state requires fresh authorization. */ }
  let disposed = false;
  let inFlight = null;
  let requesting = null;
  let osState = 'unknown';
  let lastPayload = '';
  function persist() {
    fs.mkdirSync(path.dirname(recordPath), { recursive: true, mode: 0o700 });
    const temp = recordPath + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(record), { mode: 0o600 });
    fs.renameSync(temp, recordPath);
  }
  function view() {
    const version = String(app.getVersion());
    const enabled = record.choice === 'allowed';
    const state = enabled && (osState === 'granted' || osState === 'not-required') ? 'granted'
      : ['denied', 'unsupported', 'unknown'].includes(osState) ? osState : 'default';
    const prompt = state === 'granted' || (record.checkedVersion === version && record.choice === 'not-now')
      ? 'none' : state === 'unsupported' ? 'unsupported' : state === 'denied' ? 'settings' : 'request';
    // `prompt` is what a surface should offer; `autoPrompt` is whether
    // onboarding may open by itself. Any explicit choice in this version —
    // Not now or Allow — ends automatic prompting until the next version, so an
    // Allow whose outcome the OS cannot confirm is reported where the user
    // acted instead of reopening onboarding over it.
    const decidedThisVersion = record.checkedVersion === version
      && (record.choice === 'not-now' || record.choice === 'allowed');
    const autoPrompt = prompt !== 'none' && !decidedThisVersion;
    return { state, osState, enabled, prompt, autoPrompt, version, canOpenSettings: !!SETTINGS_URLS[platform] };
  }
  function notifyChanged() {
    const next = view();
    const serialized = JSON.stringify(next);
    if (serialized !== lastPayload && !disposed) {
      lastPayload = serialized;
      try { getMainWebContents()?.send('task-notifications:permission-changed', next); } catch { }
    }
    return next;
  }
  async function refresh() {
    if (disposed) return { ...view(), state: 'unknown' };
    if (!inFlight) inFlight = Promise.resolve().then(() => native.status()).then(result => {
      osState = STATES.has(result) ? result : 'unknown';
      // Native macOS authorization was explicitly given to this app in the OS.
      if (platform === 'darwin' && osState === 'granted' && record.choice === null) {
        record.choice = 'allowed';
        record.checkedVersion = String(app.getVersion());
        persist();
      }
      return notifyChanged();
    }).catch(() => { osState = 'unknown'; return notifyChanged(); }).finally(() => { inFlight = null; });
    return inFlight;
  }
  async function request() {
    if (!requesting) requesting = (async () => {
      await refresh();
      // This method is only exposed through the explicit Allow IPC below.
      record = { ...record, choice: 'allowed', checkedVersion: String(app.getVersion()) };
      persist();
      const next = osState === 'denied' ? osState : await native.request();
      osState = STATES.has(next) ? next : 'unknown';
      return notifyChanged();
    })().catch(() => { osState = 'unknown'; return notifyChanged(); }).finally(() => { requesting = null; });
    return requesting;
  }
  function notNow() {
    record = { ...record, checkedVersion: String(app.getVersion()), choice: 'not-now' };
    persist();
    return notifyChanged();
  }
  async function openSettings() {
    const target = SETTINGS_URLS[platform];
    if (!target || !shell?.openExternal) return false;
    try { await shell.openExternal(target); return true; } catch { return false; }
  }
  function assertSender(event) {
    if (isExactMainTopFrame(event, getMainWebContents, getAppUrl)) return;
    throw Object.assign(new Error('Notification settings require the Cortex workspace top frame.'), { code: 'TASK_NOTIFICATION_PERMISSION_FORBIDDEN' });
  }
  const handlers = {
    'task-notifications:permission-status': refresh,
    'task-notifications:request-permission': request,
    'task-notifications:not-now': notNow,
    'task-notifications:open-settings': openSettings,
  };
  for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, (event) => { assertSender(event); return handler(); });
  return {
    policy: createTaskNotificationPermissionPolicy({ getAppUrl, getMainWebContents, hasPermission: () => view().state === 'granted' }),
    status: refresh, request, notNow, openSettings,
    async canDeliver() { const current = await refresh(); return !disposed && current.state === 'granted'; },
    recordDeliveryFailure() { osState = 'unknown'; notifyChanged(); },
    dispose() { disposed = true; for (const channel of Object.keys(handlers)) ipcMain.removeHandler(channel); },
  };
}
module.exports = { SETTINGS_URLS, createTaskNotificationPermissionController, createTaskNotificationPermissionPolicy, isExactMainTopFrame };
