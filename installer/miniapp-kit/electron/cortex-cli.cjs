'use strict';
// Managed by Cortex Builder: rewritten on every sync, so change the app instead.
// Connects this app to the agent CLI installed on the user's computer through the
// vendored @cortex/miniapp-cli-sdk. It works without Cortex. The page only sends a
// prompt: provider, folder, write access and saved conversation are chosen by the
// user in the native AI menu and never come from the page.

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFile } = require('node:child_process');
const { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, systemPreferences } = require('electron');

const REQUEST = 'miniapp-cli:request';
const EVENT = 'miniapp-cli:event';
const RUN_TIMEOUT_MS = 10 * 60 * 1000;
const COMPUTER_STOP = 'miniapp-computer:stop';
const COMPUTER_SHORTCUT = 'CommandOrControl+Shift+Escape';
const COMPUTER_PROVIDERS = new Set(['codex', 'claude']);

let sdkPromise = null;
let indicator = null;
let computerStopRequested = false;
let agent = null;
let running = false;

const loadSdk = () => (sdkPromise ||= import('@cortex/miniapp-cli-sdk'));
const loadComputer = () => import('@cortex/miniapp-cli-sdk/computer-use');
const settingsFile = () => path.join(app.getPath('userData'), 'cli-settings.json');

function readSettings() {
  try {
    const value = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* first run, or an unreadable file: defaults */ }
  return {};
}

function saveSettings(patch) {
  const next = { ...readSettings(), ...patch };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  agent = null;
}

function workingFolder(settings) {
  if (typeof settings.folder === 'string' && fs.statSync(settings.folder, { throwIfNoEntry: false })?.isDirectory()) return settings.folder;
  const folder = path.join(app.getPath('userData'), 'cli-workspace');
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

/** Write access holds only for the folder and app version the user approved. */
function writeAllowed(settings) {
  return Boolean(settings.write && settings.write.folder === settings.folder && settings.write.version === app.getVersion());
}


// ── Computer control ─────────────────────────────────────────────────────────
// The AI can look at and operate only the apps the user chose here, only after the
// user allowed it for this app version. The grant is built from this file's saved
// settings, never from the page; the page can only press Stop.

const computerDir = () => app.getPath('userData');
const computerSettings = (settings) => (settings.computer && typeof settings.computer === 'object' ? settings.computer : {});
const consentedApps = (settings) => {
  const value = computerSettings(settings);
  return value.consent && value.consent.version === app.getVersion() && Array.isArray(value.apps) && value.apps.length ? value : null;
};

function readBundleId(appPath) {
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', path.join(appPath, 'Contents', 'Info.plist')], { timeout: 5000 }, (error, stdout) => {
      const id = String(stdout || '').trim();
      return error || !/^[A-Za-z0-9.-]{1,255}$/.test(id) ? reject(new Error('That is not an application.')) : resolve(id);
    });
  });
}

function showIndicator(active) {
  if (process.platform === 'darwin') app.dock?.setBadge(active ? 'AI' : '');
  for (const window of BrowserWindow.getAllWindows()) {
    if (window !== indicator && !window.isDestroyed()) window.setProgressBar(active ? 2 : -1, active ? { mode: 'indeterminate' } : undefined);
  }
  if (!active) {
    if (globalShortcut.isRegistered(COMPUTER_SHORTCUT)) globalShortcut.unregister(COMPUTER_SHORTCUT);
    if (indicator && !indicator.isDestroyed()) indicator.close();
    indicator = null;
    return;
  }
  globalShortcut.register(COMPUTER_SHORTCUT, stopComputer);
  if (indicator && !indicator.isDestroyed()) return;
  indicator = new BrowserWindow({
    width: 320, height: 56, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, focusable: false, show: false, title: 'AI is controlling this computer',
    webPreferences: { preload: path.join(__dirname, 'cortex-computer-indicator.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  indicator.setAlwaysOnTop(true, 'screen-saver');
  indicator.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  indicator.webContents.on('will-navigate', (event) => event.preventDefault());
  indicator.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  void indicator.loadURL('data:text/html;charset=utf-8,%3C!doctype%20html%3E%3Ctitle%3EAI%3C%2Ftitle%3E');
  indicator.once('ready-to-show', () => indicator?.showInactive());
  indicator.on('closed', () => { indicator = null; });
}

function stopComputer() {
  computerStopRequested = true;
  return Boolean(agent?.stopComputer?.());
}

async function computerGrant(settings, provider) {
  const consent = consentedApps(settings);
  if (!consent || !COMPUTER_PROVIDERS.has(provider)) return undefined;
  const { cuaDriverStatus } = await loadComputer();
  const status = await cuaDriverStatus({ dataDir: computerDir() });
  if (!status.installed || !status.install) return undefined;
  return {
    install: status.install,
    dataDir: computerDir(),
    apps: consent.apps,
    mutation: consent.consent.mutation === true,
    confirmMutation: async ({ apps }) => {
      const answer = await dialog.showMessageBox(BrowserWindow.getFocusedWindow() ?? undefined, {
        type: 'warning', buttons: ['Do not allow', 'Allow for this task'], defaultId: 0, cancelId: 0,
        message: 'Let the AI click and type?',
        detail: `${apps.join(', ')}\n\nIt will operate these apps until the task ends. Press Cmd/Ctrl+Shift+Esc or Stop at any time.`,
      });
      return answer.response === 1;
    },
    onActiveChange: showIndicator,
  };
}

async function computerSetup() {
  const { ensureCuaDriver, cuaDriverStatus } = await loadComputer();
  const status = await cuaDriverStatus({ dataDir: computerDir() });
  if (!status.supported) return void dialog.showMessageBox({ type: 'info', message: 'Computer control is not available on this computer yet.' });
  if (status.installed && !status.update) return void dialog.showMessageBox({ type: 'info', message: 'Computer control is already set up.' });
  const window = BrowserWindow.getFocusedWindow() ?? undefined;
  const answer = await dialog.showMessageBox(window, {
    type: 'question', buttons: ['Cancel', 'Download'], defaultId: 1, cancelId: 0,
    message: 'Download the computer-control helper?',
    detail: `About ${Math.round(status.estimatedDownloadBytes / 1048576)} MB, verified before it is used. It is stored inside this app's own data folder.`,
  });
  if (answer.response !== 1) return;
  try {
    await ensureCuaDriver({ dataDir: computerDir(), onProgress: ({ bytes, total }) => { if (window && total) window.setProgressBar(Math.min(1, (bytes || 0) / total)); } });
    window?.setProgressBar(-1);
    await dialog.showMessageBox(window, { type: 'info', message: 'Computer control is ready.', detail: 'Next: Choose apps…, then Allow computer control…' });
  } catch (error) {
    window?.setProgressBar(-1);
    await dialog.showMessageBox(window, { type: 'error', message: 'Could not set up computer control.', detail: String(error?.message || error) });
  }
  void buildMenu();
}

async function computerChooseApps() {
  const mac = process.platform === 'darwin';
  const picked = await dialog.showOpenDialog({
    title: 'Apps the AI may look at and use',
    properties: ['openFile', 'multiSelections', ...(mac ? ['openDirectory'] : [])],
    defaultPath: mac ? '/Applications' : undefined,
    filters: mac ? [{ name: 'Applications', extensions: ['app'] }] : [{ name: 'Applications', extensions: ['exe'] }],
  });
  if (picked.canceled || !picked.filePaths.length) return;
  try {
    const apps = [];
    for (const file of picked.filePaths.slice(0, 16)) {
      const name = path.basename(file).replace(/\.(app|exe)$/i, '');
      apps.push(mac ? { bundleId: await readBundleId(file), name } : { executable: file, name });
    }
    change({ computer: { ...computerSettings(readSettings()), apps, consent: null } });
  } catch (error) {
    await dialog.showMessageBox({ type: 'error', message: 'Could not read that app.', detail: String(error?.message || error) });
  }
}

async function computerAllow() {
  const current = computerSettings(readSettings());
  if (!Array.isArray(current.apps) || !current.apps.length) { await computerChooseApps(); return computerAllow(); }
  const answer = await dialog.showMessageBox(BrowserWindow.getFocusedWindow() ?? undefined, {
    type: 'warning', buttons: ['Cancel', 'Allow'], defaultId: 0, cancelId: 0,
    message: 'Let the AI use these apps?',
    detail: `${current.apps.map((item) => item.name || item.bundleId || item.executable).join('\n')}\n\nThe AI can see their windows. Only these apps are reachable. This is asked again after an app update or when you change the list.`,
    checkboxLabel: 'Also let the AI click and type in them', checkboxChecked: false,
  });
  if (answer.response !== 1) return;
  change({ computer: { ...current, consent: { version: app.getVersion(), mutation: answer.checkboxChecked === true } } });
}

async function computerPermissions() {
  const { checkComputerPermissions, cuaDriverStatus, openComputerPermissionSettings } = await loadComputer();
  const status = await cuaDriverStatus({ dataDir: computerDir() });
  if (!status.installed || !status.install) return void dialog.showMessageBox({ type: 'info', message: 'Set up computer control first.' });
  if (process.platform === 'darwin') {
    systemPreferences.isTrustedAccessibilityClient(true);
    systemPreferences.getMediaAccessStatus('screen');
  }
  const report = await checkComputerPermissions({ install: status.install }).catch(() => null);
  const lines = report ? [`Accessibility: ${report.accessibility === null ? 'not needed' : report.accessibility ? 'granted' : 'missing'}`, `Screen recording: ${report.screenRecording === null ? 'not needed' : report.screenRecording ? 'granted' : 'missing'}`] : ['Could not read the permission state.'];
  const answer = await dialog.showMessageBox(BrowserWindow.getFocusedWindow() ?? undefined, {
    type: report?.ready ? 'info' : 'warning', buttons: report?.ready ? ['OK'] : ['OK', 'Open Accessibility', 'Open Screen Recording'],
    message: report?.ready ? 'Computer control permissions are ready.' : 'This app needs system permission.', detail: lines.join('\n'),
  });
  if (answer.response === 1) await openComputerPermissionSettings('accessibility');
  if (answer.response === 2) await openComputerPermissionSettings('screen-recording');
}

function computerMenu(settings) {
  const state = computerSettings(settings);
  const allowed = Boolean(consentedApps(settings));
  const names = (state.apps || []).map((item) => item.name || item.bundleId || item.executable).join(', ');
  return {
    label: 'Computer control',
    submenu: [
      { label: 'Set up…', click: () => void computerSetup() },
      { label: names ? `Apps: ${names}` : 'Choose apps…', click: () => void computerChooseApps() },
      { label: 'Allow computer control…', type: 'checkbox', checked: allowed, click: () => (allowed ? change({ computer: { ...state, consent: null } }) : void computerAllow()) },
      { label: 'Check permissions…', click: () => void computerPermissions() },
      { type: 'separator' },
      { label: 'Stop (Cmd/Ctrl+Shift+Esc)', click: () => void stopComputer() },
    ],
  };
}

/** The user's choice, else the first provider whose CLI is installed. */
async function createAgent() {
  const sdk = await loadSdk();
  const settings = readSettings();
  const catalog = sdk.listCliProviders();
  const chosen = catalog.find((item) => item.id === settings.provider);
  let failure = null;
  for (const item of chosen ? [chosen] : catalog) {
    try {
      const persist = !item.ephemeral || settings.keepConversation === true;
      return sdk.createCliAgent({
        provider: item.id,
        cwd: workingFolder(settings),
        sandbox: writeAllowed(settings) && item.sandboxes.includes('workspace-write') ? 'workspace-write' : 'read-only',
        persistSession: persist,
        sessionId: persist ? settings.sessions?.[item.id] : undefined,
        timeoutMs: RUN_TIMEOUT_MS,
        computerUse: await computerGrant(settings, item.id),
      });
    } catch (error) {
      failure = error;
      if (error?.code !== 'cli_unavailable') break;
    }
  }
  throw failure;
}

async function currentAgent() {
  return (agent ||= await createAgent());
}

async function handle(method, params, sender) {
  computerStopRequested = false;
  if (method === 'status') return (await currentAgent()).status();
  if (method === 'cancel') return { cancelled: Boolean(agent?.cancel()) };
  if (method === 'computerStop') return { stopped: stopComputer() };
  if (method !== 'run') throw Object.assign(new Error('Unsupported CLI method.'), { code: 'method_not_found', status: 404 });
  if (running) throw Object.assign(new Error('A CLI run is already active.'), { code: 'busy', status: 409 });
  running = true;
  try {
    const active = await currentAgent();
    const result = await active.run(params, { onEvent: (event) => { if (!sender.isDestroyed()) sender.send(EVENT, event); } });
    if (result.session.persistent && result.sessionId) {
      // Saved without dropping the agent, which already holds this conversation.
      saveSettings({ sessions: { ...readSettings().sessions, [result.provider]: result.sessionId } });
      agent = active;
    }
    return result;
  } finally {
    running = false;
  }
}

/** Only the app's own packaged page, in the top frame, may reach the CLI. */
function trusted(event) {
  const pages = `${pathToFileURL(path.join(__dirname, '..', 'dist')).href}/`;
  return Boolean(event.senderFrame && event.senderFrame === event.sender.mainFrame && event.senderFrame.url.startsWith(pages));
}

function change(patch) {
  if (running) agent?.cancel();
  saveSettings(patch);
  void buildMenu();
}

async function chooseFolder() {
  const picked = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], title: 'Folder the AI works in' });
  if (!picked.canceled && picked.filePaths[0]) change({ folder: picked.filePaths[0], write: null, sessions: {} });
}

async function toggleWrite() {
  const settings = readSettings();
  if (writeAllowed(settings)) return change({ write: null });
  if (!settings.folder) await chooseFolder();
  const { folder } = readSettings();
  if (!folder) return void buildMenu();
  const answer = await dialog.showMessageBox(BrowserWindow.getFocusedWindow() ?? undefined, {
    type: 'warning',
    buttons: ['Cancel', 'Allow file changes'],
    defaultId: 0,
    cancelId: 0,
    message: `Let the AI change files in this folder?`,
    detail: `${folder}\n\nThe agent CLI will be able to edit files there. This is asked again after an app update or a folder change.`,
  });
  change({ write: answer.response === 1 ? { folder, version: app.getVersion() } : null });
}

async function buildMenu() {
  const sdk = await loadSdk();
  const settings = readSettings();
  const providers = sdk.listCliProviders().map((item) => ({
    label: item.label,
    type: 'radio',
    checked: settings.provider === item.id,
    click: () => change({ provider: item.id }),
  }));
  const ai = {
    label: 'AI',
    submenu: [
      { label: 'Provider', submenu: [{ label: 'Automatic', type: 'radio', checked: !settings.provider, click: () => change({ provider: null }) }, ...providers] },
      { label: 'Choose folder…', click: () => void chooseFolder() },
      { label: 'Allow file changes…', type: 'checkbox', checked: writeAllowed(settings), click: () => void toggleWrite() },
      { type: 'separator' },
      { label: 'Keep conversation', type: 'checkbox', checked: settings.keepConversation === true, click: () => change({ keepConversation: settings.keepConversation !== true, sessions: {} }) },
      { label: 'New conversation', click: () => change({ sessions: {} }) },
    ],
  };
  const computer = computerMenu(settings);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { role: 'fileMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }, ai, computer,
  ]));
}

/** Call once from the main process, before the first window loads. */
function registerMiniAppCli() {
  ipcMain.handle(REQUEST, async (event, input) => {
    // Errors travel as data: Electron keeps only the message of a thrown one.
    try {
      if (!trusted(event)) throw Object.assign(new Error('This page may not use the CLI.'), { code: 'forbidden', status: 403 });
      return { ok: true, result: await handle(input?.method, input?.params, event.sender) };
    } catch (error) {
      return { ok: false, error: { message: String(error?.message || error), code: error?.code || 'cli_error', status: error?.status || 500 } };
    }
  });
  ipcMain.on(COMPUTER_STOP, (event) => { if (indicator && !indicator.isDestroyed() && event.sender === indicator.webContents) stopComputer(); });
  app.on('before-quit', () => { agent?.stopComputer?.(); agent?.cancel(); globalShortcut.unregisterAll(); });
  void app.whenReady().then(buildMenu).catch((error) => console.error('The AI menu is unavailable:', error));
}

module.exports = { registerMiniAppCli };
