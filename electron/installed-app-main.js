'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLauncher, removeLaunchers, rootFor, windowsLauncherArguments } = require('./installed-app-launchers');
const { latestAppConversation, readApp, readIndex, resolveProjectDocument, responseFor, validId } = require('./installed-app-store');
const { createInstalledAppPrivileges } = require('./installed-app-privileges');
const { createInstalledAppAgentBridge } = require('./installed-app-agent');
const { createInstalledAppPortableStorage } = require('./installed-app-portable-storage');
const { createInstalledAppDevRunner } = require('./installed-app-dev-runner');
const { buildElectronLocalArtifact } = require('./installed-app-local-artifact');
const { buildTauriLocalArtifact } = require('./installed-app-tauri-artifact');
const { openNativeInstall, prepareNativeInstall, removeNativeInstall, runningNativeApps, stopNativeInstall } = require('./installed-app-native-runtime');
const { createInstalledAppNativeBroker } = require('./installed-app-native-broker');
const { createInflight, createNativeSetupConsent, createNativeStepTracker, failureWithLog, nativeFailureSummary, nativeSetupDialog, nativeSetupOptions } = require('./installed-app-native-setup');

function partitionFor(productId, id) {
  return `persist:${productId}-installed-app-${id}`;
}

function hostedWindowName(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(value) || value === 'main') {
    throw Object.assign(new Error('Hosted window name is invalid.'), { code: 'INSTALLED_APP_WINDOW_INVALID' });
  }
  return value;
}

function hostedWindowTitle(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !value.trim() || value.length > 80 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw Object.assign(new Error('Hosted window title is invalid.'), { code: 'INSTALLED_APP_WINDOW_INVALID' });
  }
  return value.trim();
}

function hostedWindowDimension(value, fallback, minimum, maximum) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw Object.assign(new Error('Hosted window size is invalid.'), { code: 'INSTALLED_APP_WINDOW_INVALID' });
  }
  return value;
}

function parseDeepLink(value, scheme) {
  try {
    const url = new URL(value);
    if (url.protocol !== `${scheme}:` || url.hostname !== 'app') return null;
    const id = decodeURIComponent(url.pathname.replace(/^\//, ''));
    return validId(id) ? id : null;
  } catch { return null; }
}

function deepLinkFromArgs(args, scheme) {
  return (Array.isArray(args) ? args : []).find((value) => parseDeepLink(value, scheme)) || null;
}

function sourceDeepLink(id, scheme) {
  if (!validId(id) || !/^[a-z][a-z0-9+.-]*$/i.test(scheme || '')) return null;
  return `${scheme}://source-app/${encodeURIComponent(id)}`;
}

function parseSourceDeepLink(value, scheme) {
  try {
    const url = new URL(value);
    if (url.protocol !== `${scheme}:` || url.hostname !== 'source-app' || url.username || url.password || url.search || url.hash) return null;
    const id = decodeURIComponent(url.pathname.replace(/^\//, ''));
    return validId(id) ? id : null;
  } catch { return null; }
}

function sourceDeepLinkFromArgs(args, scheme) {
  return (Array.isArray(args) ? args : []).find((value) => parseSourceDeepLink(value, scheme)) || null;
}

async function confirmProjectCopyInstall({ dialog, inspection, input, parent }) {
  const requestInput = input && typeof input === 'object' ? { ...input } : {};
  // Renderer input can never self-approve the native relocation gate.
  delete requestInput.projectCopyConfirmed;
  if (!inspection.location?.requiresProjectCopy) return { cancelled: false, body: requestInput };
  const options = {
    type: 'question',
    buttons: ['Save & Install', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Save this app to your project?',
    message: 'Cortex needs to save this app in your current project before installing it.',
    detail: 'Click “Save & Install” to continue. Your original file will not be changed.',
  };
  const confirmation = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
  if (confirmation.response !== 0) return { cancelled: true, body: null };
  return { cancelled: false, body: { ...requestInput, projectCopyConfirmed: true } };
}

function createInstalledAppController({
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  protocol,
  session,
  shell,
  Tray,
  getAppUrl,
  getMainWindow,
  isChatPopupSender = () => false,
  productProfile,
  storageDir,
  reconcileLaunchers = true,
  onUserClosedLastWindow = null,
  openSourceProject = null,
  registerDeepLinks = true,
}) {
  const root = path.join(storageDir, 'installed-apps');
  const portableStorage = createInstalledAppPortableStorage({ root });
  const devRunner = createInstalledAppDevRunner();
  const setupConsent = createNativeSetupConsent();
  const stepTracker = createNativeStepTracker();
  const joinStep = createInflight();
  const developmentShell = process.platform === 'win32' && !app.isPackaged
    && (process.env.CORTEX_ELECTRON_DEV_INSTANCE === '1' || process.argv.includes('--installed-app-development'));
  const launcherProductName = process.platform === 'win32'
    ? `${productProfile.marketingName}${developmentShell ? ' Development' : ''}` : app.getName();
  const contentScheme = `${productProfile.id}-installed-app`;
  const deepLinkScheme = productProfile.id;
  const windows = new Map();
  const childWindows = new Map();
  const backgroundPages = new Map();
  const senders = new Map();
  const contentSessions = new Set();
  let started = false;
  let privileges = null;

  function childrenFor(id, create = false) {
    let children = childWindows.get(id);
    if (!children && create) { children = new Map(); childWindows.set(id, children); }
    return children || null;
  }

  function openWindowCount() {
    let count = windows.size;
    for (const children of childWindows.values()) count += children.size;
    return count;
  }

  function stopBackground(id) {
    const background = backgroundPages.get(id);
    if (!background) return false;
    backgroundPages.delete(id);
    senders.delete(background.senderId);
    if (!background.window.isDestroyed()) background.window.destroy();
    return true;
  }

  function reportLastUserClose(userCloseRequested, userCloseReported) {
    if (userCloseRequested.value && !userCloseReported.value && openWindowCount() === 0) {
      for (const id of [...backgroundPages.keys()]) stopBackground(id);
      userCloseReported.value = true;
      if (typeof onUserClosedLastWindow === 'function') queueMicrotask(() => onUserClosedLastWindow());
    }
  }

  const agentBridge = createInstalledAppAgentBridge({ ipcMain, getMainWindow });

  function assertWorkspaceSender(event) {
    if (agentBridge.isAgentEvent(event)) return;
    const main = getMainWindow?.();
    const trustedMain = main && !main.isDestroyed() && event.sender === main.webContents
      && (!event.senderFrame || event.senderFrame === event.sender.mainFrame);
    if (!trustedMain && !isChatPopupSender(event)) {
      throw Object.assign(new Error('Installed apps can only be managed from the workspace.'), { code: 'INSTALLED_APP_UI_FORBIDDEN' });
    }
  }

  function boundApp(event) {
    if (event.senderFrame && event.senderFrame !== event.sender.mainFrame) return null;
    const binding = senders.get(event.sender.id);
    return binding && binding.window === BrowserWindow.fromWebContents(event.sender) ? binding : null;
  }

  async function hostRequest(pathname, { method = 'GET', body, timeoutMs = 185_000 } = {}) {
    const token = process.env.ELECTRON_INSTALLED_APPS_TOKEN || '';
    if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('The installed app host token is unavailable.');
    const response = await fetch(new URL(pathname, getAppUrl()), {
      method,
      headers: {
        'x-cortex-installed-app-host': token,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(payload.error || 'The installed app operation failed.'), { code: payload.code || 'INSTALLED_APP_FAILED', status: response.status });
    return payload;
  }

  const nativeBroker = createInstalledAppNativeBroker({
    root,
    productId: productProfile.id,
    portableStorage,
    hostRequest,
    readApp: (id) => readApp(root, id),
    openCortex: async () => {
      const main = getMainWindow?.();
      if (!main || main.isDestroyed()) throw Object.assign(new Error('The Cortex workspace is unavailable.'), { code: 'host_unavailable' });
      if (main.isMinimized()) main.restore();
      main.show(); main.focus();
    },
  });

  async function nativeBrokerEnvironment(input) {
    try { return await nativeBroker.environment(input); }
    catch (error) {
      console.error('[installed-apps] native broker unavailable:', String(error?.message || error || 'unknown').replaceAll(os.homedir(), '<home>').slice(0, 1000));
      return null;
    }
  }

  const launcherOptions = () => ({
    appId: productProfile.appId,
    productId: productProfile.id,
    deepLinkScheme,
    nativeImage,
    shell,
    productName: launcherProductName,
    hostBundle: app.isPackaged && process.platform === 'darwin' ? path.dirname(path.dirname(path.dirname(process.execPath))) : null,
    hostExecutable: process.execPath,
    hostAppPath: app.isPackaged ? null : app.getAppPath(),
    developmentShell,
  });

  async function reconcileLauncher(record) {
    if (record?.runtime?.kind === 'electron' || record?.runtime?.kind === 'tauri') return;
    try { await createLauncher(record, launcherOptions()); }
    catch (error) { console.error('[installed-apps] launcher creation failed:', error?.message || error); }
  }

  function iconImage(record) {
    try {
      const { iconSvg } = require('./installed-app-launchers');
      return nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(iconSvg(record.icon)).toString('base64')}`);
    } catch { return undefined; }
  }

  /** Opens in flight per native app, so a double click cannot launch two copies. */
  const nativeOpens = new Map();

  async function openNative(record) {
    const electron = record.runtime.kind === 'electron';
    // Read before the broker is created: a copy started by an earlier Cortex
    // session, or from the Dock, holds no working capability.
    const connected = !electron || nativeBroker.serves(record.id);
    const environment = electron
      ? await nativeBrokerEnvironment({ appId: record.id, sourceHash: record.runtime.sourceHash, artifactHash: record.runtime.artifactHash })
      : null;
    return openNativeInstall({
      appId: record.id,
      installRoot: rootFor(launcherProductName),
      installReceiptFile: path.join(root, 'native-installs', `${record.id}.json`),
    }, { environment, restartRunning: !connected && !!environment });
  }

  async function open(id) {
    const record = readApp(root, id);
    if (!record) throw Object.assign(new Error('That installed app was not found.'), { code: 'INSTALLED_APP_NOT_FOUND' });
    if (record.runtime?.kind === 'electron' || record.runtime?.kind === 'tauri') {
      if (!nativeOpens.has(id)) nativeOpens.set(id, openNative(record).finally(() => nativeOpens.delete(id)));
      return nativeOpens.get(id);
    }
    const existing = windows.get(id);
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore();
      existing.show(); existing.focus();
      return { open: true, reused: true };
    }
    const partition = partitionFor(productProfile.id, id);
    const isolated = session.fromPartition(partition);
    if (!contentSessions.has(isolated)) {
      await isolated.protocol.handle(contentScheme, (request) => responseFor(root, request.url));
      contentSessions.add(isolated);
    }
    isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    const origin = `${contentScheme}://${id}`;
    const window = new BrowserWindow({
      width: 1180,
      height: 800,
      minWidth: 520,
      minHeight: 420,
      title: record.title,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#111318',
      icon: iconImage(record),
      webPreferences: {
        partition,
        preload: path.join(__dirname, 'installed-app-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        additionalArguments: [`--installed-app-level=${record.grant.level}`],
      },
    });
    const senderId = window.webContents.id;
    const userCloseRequested = { value: false };
    const userCloseReported = { value: false };
    windows.set(id, window);
    senders.set(senderId, { id, record, window });
    if (process.platform === 'win32' && typeof window.setAppDetails === 'function') {
      const launcherIcon = path.join(rootFor(launcherProductName), id, 'AppIcon.ico');
      window.setAppDetails({
        appId: `${productProfile.appId}.installed-app.${id}`,
        appIconPath: fs.existsSync(launcherIcon) ? launcherIcon : process.execPath,
        appIconIndex: 0,
        relaunchCommand: `"${process.execPath}" ${windowsLauncherArguments(id, app.isPackaged ? null : app.getAppPath(), developmentShell, productProfile.id)}`,
        relaunchDisplayNameResource: record.title,
      });
    }
    window.setMenu(null);
    window.on('page-title-updated', (event) => { event.preventDefault(); window.setTitle(record.title); });
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      if (url === `${origin}/` || url === `${origin}/index.html`) return;
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    });
    window.once('ready-to-show', () => { if (!window.isDestroyed()) { window.show(); window.focus(); } });
    window.on('close', () => { userCloseRequested.value = true; });
    window.on('closed', () => {
      windows.delete(id);
      senders.delete(senderId);
      reportLastUserClose(userCloseRequested, userCloseReported);
    });
    try { await window.loadURL(`${origin}/`); }
    catch (error) {
      windows.delete(id); senders.delete(senderId);
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
    return { open: true, reused: false };
  }

  async function openChildWindow(record, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some((key) => !['name', 'path', 'title', 'width', 'height'].includes(key))) {
      throw Object.assign(new Error('Hosted window request is invalid.'), { code: 'INSTALLED_APP_WINDOW_INVALID' });
    }
    const name = hostedWindowName(input.name);
    const children = childrenFor(record.id, true);
    const existing = children.get(name);
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore();
      existing.show(); existing.focus();
      return { open: true, reused: true, name };
    }
    if (existing) children.delete(name);
    if (children.size >= 3) throw Object.assign(new Error('This app already has the maximum of three secondary windows.'), { code: 'INSTALLED_APP_WINDOW_LIMIT' });
    const documentPath = resolveProjectDocument(root, record, input.path);
    if (!documentPath) throw Object.assign(new Error('Hosted windows can open only captured project HTML files.'), { code: 'INSTALLED_APP_WINDOW_PATH_FORBIDDEN' });
    const width = hostedWindowDimension(input.width, 760, 420, 1600);
    const height = hostedWindowDimension(input.height, 620, 320, 1200);
    const title = hostedWindowTitle(input.title, name);
    const partition = partitionFor(productProfile.id, record.id);
    const isolated = session.fromPartition(partition);
    if (!contentSessions.has(isolated)) {
      await isolated.protocol.handle(contentScheme, (request) => responseFor(root, request.url));
      contentSessions.add(isolated);
    }
    isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    const origin = `${contentScheme}://${record.id}`;
    const targetUrl = `${origin}${documentPath}`;
    const window = new BrowserWindow({
      width, height, minWidth: 360, minHeight: 260,
      title: `${record.title} — ${title}`,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#111318',
      icon: iconImage(record),
      webPreferences: {
        partition,
        preload: path.join(__dirname, 'installed-app-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        additionalArguments: [`--installed-app-level=${record.grant.level}`],
      },
    });
    const senderId = window.webContents.id;
    const userCloseRequested = { value: false };
    const userCloseReported = { value: false };
    children.set(name, window);
    senders.set(senderId, { id: record.id, record, window, windowName: name });
    window.setMenu(null);
    window.on('page-title-updated', (event) => { event.preventDefault(); window.setTitle(`${record.title} — ${title}`); });
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      let sameDocument = false;
      try {
        const candidate = new URL(url); const target = new URL(targetUrl);
        sameDocument = candidate.protocol === target.protocol && candidate.host === target.host
          && candidate.pathname === target.pathname && candidate.search === target.search;
      } catch { /* denied below */ }
      if (sameDocument) return;
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    });
    window.once('ready-to-show', () => { if (!window.isDestroyed()) { window.show(); window.focus(); } });
    window.on('close', () => { userCloseRequested.value = true; });
    window.on('closed', () => {
      children.delete(name);
      if (children.size === 0) childWindows.delete(record.id);
      senders.delete(senderId);
      reportLastUserClose(userCloseRequested, userCloseReported);
    });
    try { await window.loadURL(targetUrl); }
    catch (error) {
      children.delete(name);
      if (children.size === 0) childWindows.delete(record.id);
      senders.delete(senderId);
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
    return { open: true, reused: false, name };
  }

  async function startBackground(record, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some((key) => key !== 'path')) {
      throw Object.assign(new Error('Hosted background request is invalid.'), { code: 'INSTALLED_APP_BACKGROUND_INVALID' });
    }
    const documentPath = resolveProjectDocument(root, record, input.path);
    if (!documentPath) throw Object.assign(new Error('Hosted background can run only a captured project HTML file.'), { code: 'INSTALLED_APP_BACKGROUND_PATH_FORBIDDEN' });
    const existing = backgroundPages.get(record.id);
    if (existing && !existing.window.isDestroyed() && existing.path === documentPath) {
      return { running: true, reused: true, path: documentPath };
    }
    if (existing) stopBackground(record.id);
    const partition = partitionFor(productProfile.id, record.id);
    const isolated = session.fromPartition(partition);
    if (!contentSessions.has(isolated)) {
      await isolated.protocol.handle(contentScheme, (request) => responseFor(root, request.url));
      contentSessions.add(isolated);
    }
    isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    const origin = `${contentScheme}://${record.id}`;
    const targetUrl = `${origin}${documentPath}`;
    const window = new BrowserWindow({
      width: 480,
      height: 360,
      show: false,
      skipTaskbar: true,
      title: `${record.title} background`,
      webPreferences: {
        partition,
        preload: path.join(__dirname, 'installed-app-background-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        backgroundThrottling: false,
      },
    });
    const senderId = window.webContents.id;
    const binding = { id: record.id, record, window, windowName: 'background' };
    backgroundPages.set(record.id, { window, path: documentPath, senderId });
    senders.set(senderId, binding);
    window.setMenu(null);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => {
      let sameDocument = false;
      try {
        const candidate = new URL(url); const target = new URL(targetUrl);
        sameDocument = candidate.protocol === target.protocol && candidate.host === target.host
          && candidate.pathname === target.pathname && candidate.search === target.search;
      } catch { /* denied below */ }
      if (!sameDocument) event.preventDefault();
    });
    window.on('closed', () => {
      const current = backgroundPages.get(record.id);
      if (current?.window === window) backgroundPages.delete(record.id);
      senders.delete(senderId);
    });
    try { await window.loadURL(targetUrl); }
    catch (error) {
      const current = backgroundPages.get(record.id);
      if (current?.window === window) backgroundPages.delete(record.id);
      senders.delete(senderId);
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
    return { running: true, reused: false, path: documentPath };
  }

  function listHostedWindows(id) {
    const result = [];
    const main = windows.get(id);
    if (main && !main.isDestroyed()) result.push({ name: 'main', focused: typeof main.isFocused === 'function' ? main.isFocused() : false });
    for (const [name, window] of childrenFor(id)?.entries() || []) {
      if (!window.isDestroyed()) result.push({ name, focused: typeof window.isFocused === 'function' ? window.isFocused() : false });
    }
    return result.sort((left, right) => left.name === 'main' ? -1 : right.name === 'main' ? 1 : left.name.localeCompare(right.name));
  }

  /** What each installed app is running right now, for the session apps toolbar. */
  async function runStates() {
    const records = readIndex(root);
    const running = records.some((record) => record.runtime) ? await runningNativeApps(rootFor(launcherProductName)) : new Set();
    return records.map((record) => ({
      id: record.id,
      icon: record.icon,
      native: record.runtime?.kind ?? null,
      nativeRunning: running.has(record.id),
      windows: listHostedWindows(record.id).length,
      background: backgroundPages.has(record.id),
      dev: devRunner.status(record.id),
    }));
  }

  /** Stops everything Cortex runs for one app: windows, background page, development process and native app. */
  async function closeRuns(id) {
    stopBackground(id);
    const open = [windows.get(id), ...(childrenFor(id)?.values() || [])];
    for (const window of open) if (window && !window.isDestroyed()) window.destroy();
    childWindows.delete(id);
    await devRunner.stop(id);
    if (readApp(root, id)?.runtime) await stopNativeInstall({ appId: id, installRoot: rootFor(launcherProductName) });
  }

  async function removeNativeState(record, keepAudit) {
    const nativeStateTargets = [path.join(root, 'native-workspaces', record.id), path.join(root, 'native-trust', `${record.id}.json`)];
    for (const target of nativeStateTargets) {
      const stat = fs.lstatSync(target, { throwIfNoEntry: false });
      if (stat && (stat.isSymbolicLink() || (target.endsWith('.json') ? !stat.isFile() : !stat.isDirectory()))) {
        throw new Error('Installed app native workspace state is unsafe.');
      }
    }
    privileges?.revoke(record.id, 0);
    await devRunner.stop(record.id);
    await nativeBroker.close(record.id);
    await removeNativeInstall({
      appId: record.id,
      installRoot: rootFor(launcherProductName),
      installReceiptFile: path.join(root, 'native-installs', `${record.id}.json`),
    }).catch((error) => {
      if (record.runtime?.kind === 'electron' || record.runtime?.kind === 'tauri') throw error;
    });
    stopBackground(record.id);
    const window = windows.get(record.id);
    if (window && !window.isDestroyed()) window.destroy();
    for (const child of childrenFor(record.id)?.values() || []) if (!child.isDestroyed()) child.destroy();
    childWindows.delete(record.id);
    removeLaunchers(record, launcherProductName);
    const isolated = session.fromPartition(partitionFor(productProfile.id, record.id));
    await isolated.clearStorageData().catch(() => undefined);
    isolated.flushStorageData();
    portableStorage.remove(record.id);
    for (const target of nativeStateTargets) {
      const stat = fs.lstatSync(target, { throwIfNoEntry: false });
      if (stat) fs.rmSync(target, { recursive: stat.isDirectory(), force: true });
    }
    if (process.platform === 'win32') {
      const appData = await fs.promises.realpath(app.getPath('appData'));
      const nativeRoot = path.join(appData, `${path.basename(storageDir)} Installed Apps`);
      const nativeData = path.join(nativeRoot, record.id);
      try {
        for (const target of [nativeRoot, nativeData]) {
          const stat = await fs.promises.lstat(target).catch((error) => {
            if (error.code === 'ENOENT') return null;
            throw error;
          });
          if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw new Error('Unsafe app storage directory.');
        }
        await fs.promises.rm(nativeData, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      } catch {
        throw new Error('Windows app storage is busy or unavailable. Close its launcher window and try uninstalling again.');
      }
    }
    if (!keepAudit) fs.rmSync(path.join(root, 'audit', `${record.id}.ndjson`), { force: true });
  }

  async function removalPlan(key) {
    if (typeof key !== 'string' || !key || key.length > 128) throw new Error('That mini app was not found.');
    return (await hostRequest(`/api/installed-apps/removal?key=${encodeURIComponent(key)}`)).plan;
  }

  function registerIpc(ipcMain) {
    ipcMain.handle('installed-apps:list', async (event) => {
      assertWorkspaceSender(event);
      const payload = await hostRequest('/api/installed-apps');
      return { ...payload, apps: Array.isArray(payload.apps) ? payload.apps.map((record) => ({
        ...record,
        sourceConversationAvailable: !!latestAppConversation(root, record.id) && typeof openSourceProject === 'function',
      })) : [] };
    });
    ipcMain.handle('installed-apps:inspect', async (event, input) => { assertWorkspaceSender(event); return hostRequest('/api/installed-apps/inspect', { method: 'POST', body: input }); });
    ipcMain.handle('installed-apps:project', async (event, input) => { assertWorkspaceSender(event); return hostRequest('/api/installed-apps/project', { method: 'POST', body: input }); });
    ipcMain.handle('installed-apps:generate-icon', async (event, input) => { assertWorkspaceSender(event); return hostRequest('/api/installed-apps/icon', { method: 'POST', body: input }); });
    ipcMain.handle('installed-apps:install', async (event, input) => {
      assertWorkspaceSender(event);
      const requestInput = input && typeof input === 'object' ? { ...input } : {};
      delete requestInput.projectCopyConfirmed;
      const inspection = await hostRequest('/api/installed-apps/inspect', { method: 'POST', body: requestInput });
      const confirmation = await confirmProjectCopyInstall({ dialog, inspection, input: requestInput, parent: getMainWindow?.() });
      if (confirmation.cancelled) return { cancelled: true };
      const payload = await hostRequest('/api/installed-apps', {
        method: 'POST',
        body: confirmation.body,
      });
      await reconcileLauncher(payload.app);
      return { ...payload, cancelled: false };
    });
    ipcMain.handle('installed-apps:open', async (event, id) => { assertWorkspaceSender(event); return open(id); });
    ipcMain.handle('installed-apps:open-source-conversation', async (event, id) => {
      assertWorkspaceSender(event);
      const record = readApp(root, id);
      const conversation = record ? latestAppConversation(root, record.id) : null;
      if (!record || !conversation || typeof openSourceProject !== 'function') {
        throw Object.assign(new Error('This app has not started a Cortex conversation yet.'), { code: 'INSTALLED_APP_SOURCE_UNAVAILABLE' });
      }
      await openSourceProject(conversation, record);
      return { opened: true };
    });
    ipcMain.handle('installed-apps:update', async (event, id) => {
      assertWorkspaceSender(event);
      const payload = await hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/update`, { method: 'POST' });
      await reconcileLauncher(payload.app);
      const window = windows.get(id);
      if (window && !window.isDestroyed()) await window.reload();
      for (const child of childrenFor(id)?.values() || []) if (!child.isDestroyed()) await child.reload();
      const background = backgroundPages.get(id);
      if (background && !background.window.isDestroyed()) {
        if (resolveProjectDocument(root, payload.app, background.path)) await background.window.reload();
        else stopBackground(id);
      }
      return payload;
    });
    ipcMain.handle('installed-apps:check-update', async (event, id) => {
      assertWorkspaceSender(event);
      return hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/update`);
    });
    ipcMain.handle('installed-apps:prepare-runtime', async (event, id, rawOptions) => {
      assertWorkspaceSender(event);
      const options = nativeSetupOptions(rawOptions);
      const record = readApp(root, id);
      if (!record) throw Object.assign(new Error('That installed app was not found.'), { code: 'INSTALLED_APP_NOT_FOUND' });
      return joinStep(`prepare:${record.id}`, async () => {
        const inspected = await hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/runtime`);
        const preflight = inspected?.preflight;
        if (!preflight?.buildEligible || !['electron', 'tauri'].includes(preflight.runtime)) {
          throw Object.assign(new Error('Native source preflight is blocked.'), { code: 'INSTALLED_APP_NATIVE_PREFLIGHT_BLOCKED' });
        }
        const runtimeName = preflight.runtime === 'tauri' ? 'Tauri' : 'Electron';
        if (!(options.chain && setupConsent.has(record.id, preflight.sourceHash))) {
          const dialogOptions = nativeSetupDialog({
            kind: 'prepare', locale: options.locale, appTitle: record.title, runtimeName, chain: options.chain,
            technical: `Cortex will copy ${preflight.fileCount} hash-verified source files (${preflight.totalBytes} bytes) into an app-owned managed workspace.\n\nSource: ${preflight.sourceHash}\nAdapter: ${preflight.adapterId}@${preflight.adapterVersion}\nScripts: ${(preflight.scripts || []).join(', ') || 'none'}\nLifecycle scripts: ${(preflight.lifecycleScripts || []).join(', ') || 'none'}\n\nNo project code, dependency install, build, signing, publish, or Cortex Builder action runs in this step. A later step may execute native code only under a separate exact-revision gate.`,
          });
          const parent = getMainWindow?.();
          const confirmation = parent ? await dialog.showMessageBox(parent, dialogOptions) : await dialog.showMessageBox(dialogOptions);
          if (confirmation.response !== 0) { setupConsent.clear(record.id); return { cancelled: true }; }
          if (options.chain && confirmation.checkboxChecked) setupConsent.grant(record.id, preflight.sourceHash);
        }
        const payload = await hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/runtime`, {
          method: 'POST',
          body: {
            sourceHash: preflight.sourceHash,
            adapterId: preflight.adapterId,
            adapterVersion: preflight.adapterVersion,
            nativeTrustConfirmed: true,
          },
        });
        return { ...payload, cancelled: false };
      });
    });
    ipcMain.handle('installed-apps:prepare-dependencies', async (event, id, rawOptions) => {
      assertWorkspaceSender(event);
      const options = nativeSetupOptions(rawOptions);
      const record = readApp(root, id);
      if (!record) throw Object.assign(new Error('That installed app was not found.'), { code: 'INSTALLED_APP_NOT_FOUND' });
      return joinStep(`dependencies:${record.id}`, async () => {
        const inspected = await hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/runtime/dependencies`);
        if (inspected?.dependencies?.ready) return { ...inspected, cancelled: false };
        const preflight = inspected?.preflight;
        const dependencies = inspected?.dependencies;
        if (!preflight?.buildEligible || !inspected?.preparation?.prepared || !dependencies?.lockHash) {
          throw Object.assign(new Error('Native managed workspace is not ready.'), { code: 'INSTALLED_APP_NATIVE_WORKSPACE_MISSING' });
        }
        const runtimeName = preflight.runtime === 'tauri' ? 'Tauri' : 'Electron';
        const fixedCommand = preflight.runtime === 'tauri'
          ? 'bun install --frozen-lockfile --ignore-scripts\ncargo fetch --locked --manifest-path src-tauri/Cargo.toml'
          : 'bun install --frozen-lockfile --ignore-scripts';
        if (!(options.chain && setupConsent.has(record.id, preflight.sourceHash))) {
          const dialogOptions = nativeSetupDialog({
            kind: 'dependencies', locale: options.locale, appTitle: record.title, runtimeName, chain: options.chain,
            technical: `Cortex will run these fixed frozen commands inside the trusted managed workspace:\n\n${fixedCommand}\n\nSource: ${preflight.sourceHash}\nLock: ${dependencies.lockHash}\nAdapter: ${preflight.adapterId}@${preflight.adapterVersion}\n\nThe child receives an isolated HOME/temp/cache and an environment allowlist without Cortex, provider, GitHub, signing, proxy, NODE_OPTIONS, BUN_OPTIONS, CARGO_TOKEN or registry credentials. Package lifecycle scripts, project build/dev commands, native launch, signing, publish, and Cortex Builder remain disabled. Network access to Bun/Cargo registries may occur.`,
          });
          const parent = getMainWindow?.();
          const confirmation = parent ? await dialog.showMessageBox(parent, dialogOptions) : await dialog.showMessageBox(dialogOptions);
          if (confirmation.response !== 0) { setupConsent.clear(record.id); return { cancelled: true }; }
          if (options.chain && confirmation.checkboxChecked) setupConsent.grant(record.id, preflight.sourceHash);
        }
        try {
          const payload = await hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/runtime/dependencies`, {
            method: 'POST',
            timeoutMs: 11 * 60 * 1000,
            body: {
              sourceHash: preflight.sourceHash,
              lockHash: dependencies.lockHash,
              adapterId: preflight.adapterId,
              adapterVersion: preflight.adapterVersion,
              dependencyInstallConfirmed: true,
            },
          });
          return { ...payload, cancelled: false };
        } catch (error) {
          setupConsent.clear(record.id);
          if (error?.code === 'installed_app_native_step_cancelled') return { cancelled: true, userCancelled: true };
          throw error;
        }
      });
    });
    const prepareDevLaunch = async (record, runOptions = nativeSetupOptions(null)) => {
      const inspected = await hostRequest(`/api/installed-apps/${encodeURIComponent(record.id)}/runtime/dev`);
      const preflight = inspected?.preflight;
      const dependencies = inspected?.dependencies;
      const adapterRuntime = inspected?.adapterRuntime;
      if (!preflight?.buildEligible || !inspected?.preparation?.prepared || !dependencies?.ready || !adapterRuntime) {
        throw Object.assign(new Error('Native development runtime is not ready.'), { code: 'INSTALLED_APP_DEV_NOT_READY' });
      }
      const runtimeName = preflight.runtime === 'tauri' ? 'Tauri' : 'Electron';
      let nativeRunConfirmed = false;
      if (!adapterRuntime.consented) {
        const options = nativeSetupDialog({
          kind: 'run', locale: runOptions.locale, appTitle: record.title, runtimeName,
          technical: `${runtimeName} native code will run through the standard command “bun run cortex:run” with your OS account and may access the computer outside Cortex bridges. Cortex owns the process tree and captures redacted stdout/stderr, but cannot audit every native action.\n\nPackage manager: ${preflight.packageManager}\nProject script: ${preflight.commands?.run || 'missing'}\nSource: ${preflight.sourceHash}\nLock: ${dependencies.lockHash}\nAdapter: ${preflight.adapterId}@${preflight.adapterVersion}\nRuntime: ${preflight.runtime === 'tauri' ? `cargo/rustc ${adapterRuntime.cargoVersion || 'unknown'}` : `Electron ${adapterRuntime.electronVersion}`}\nRuntime binary: ${adapterRuntime.binaryHash || 'not prepared yet'}\n\nThe child receives isolated HOME/temp/cache and no Cortex, provider, GitHub, signing, proxy, NODE_OPTIONS, BUN_OPTIONS, Cargo registry or Apple credentials. No DMG, notarization, publish or Cortex Builder action runs. Source, script or binary changes require consent again.`,
        });
        const parent = getMainWindow?.();
        const confirmation = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
        if (confirmation.response !== 0) return null;
        nativeRunConfirmed = true;
      }
      return hostRequest(`/api/installed-apps/${encodeURIComponent(record.id)}/runtime/dev`, {
        method: 'POST',
        timeoutMs: 11 * 60 * 1000,
        body: {
          sourceHash: preflight.sourceHash,
          lockHash: dependencies.lockHash,
          adapterId: preflight.adapterId,
          adapterVersion: preflight.adapterVersion,
          ...(nativeRunConfirmed ? { nativeRunConfirmed: true } : { reuseConsent: true }),
        },
      });
    };
    const runNativeDev = async (event, id, restart = false, rawOptions = null) => {
      assertWorkspaceSender(event);
      const record = readApp(root, id);
      if (!record) throw Object.assign(new Error('That installed app was not found.'), { code: 'INSTALLED_APP_NOT_FOUND' });
      if (!restart) {
        const current = devRunner.status(record.id);
        if (current.running) return { cancelled: false, status: { ...current, reused: true } };
      }
      const payload = await prepareDevLaunch(record, nativeSetupOptions(rawOptions));
      if (!payload) return { cancelled: true, status: devRunner.status(record.id) };
      const launch = payload.launch;
      if (!launch) throw Object.assign(new Error('Native development launch plan is unavailable.'), { code: 'INSTALLED_APP_DEV_PLAN_MISSING' });
      const status = restart ? await devRunner.restart(record.id, launch) : await devRunner.start(record.id, launch);
      const { launch: _privateLaunch, ...publicPayload } = payload;
      return { ...publicPayload, cancelled: false, status };
    };
    ipcMain.handle('installed-apps:dev-status', (event, id) => {
      assertWorkspaceSender(event);
      if (!readApp(root, id)) throw Object.assign(new Error('That installed app was not found.'), { code: 'INSTALLED_APP_NOT_FOUND' });
      return devRunner.status(id);
    });
    ipcMain.handle('installed-apps:dev-diagnostics', (event, id) => {
      assertWorkspaceSender(event);
      if (!readApp(root, id)) throw Object.assign(new Error('That installed app was not found.'), { code: 'INSTALLED_APP_NOT_FOUND' });
      return devRunner.diagnostics(id);
    });
    ipcMain.handle('installed-apps:dev-start', (event, id, options) => runNativeDev(event, id, false, options));
    ipcMain.handle('installed-apps:dev-restart', (event, id, options) => runNativeDev(event, id, true, options));
    ipcMain.handle('installed-apps:dev-stop', async (event, id) => {
      assertWorkspaceSender(event);
      if (!readApp(root, id)) throw Object.assign(new Error('That installed app was not found.'), { code: 'INSTALLED_APP_NOT_FOUND' });
      return { cancelled: false, status: await devRunner.stop(id) };
    });
    ipcMain.handle('installed-apps:run-states', async (event) => {
      assertWorkspaceSender(event);
      return { apps: await runStates() };
    });
    ipcMain.handle('installed-apps:close-runs', async (event, id) => {
      assertWorkspaceSender(event);
      if (!readApp(root, id)) throw Object.assign(new Error('That installed app was not found.'), { code: 'INSTALLED_APP_NOT_FOUND' });
      await closeRuns(id);
      return { apps: await runStates() };
    });
    // Deleting a mini app from the session toolbar, which asked the user first.
    // The plan names what goes; the renderer only ever names the app.
    ipcMain.handle('installed-apps:removal-plan', async (event, key) => {
      assertWorkspaceSender(event);
      return removalPlan(key);
    });
    ipcMain.handle('installed-apps:delete-app', async (event, key) => {
      assertWorkspaceSender(event);
      const plan = await removalPlan(key);
      const installed = plan.installedAppId && readApp(root, plan.installedAppId) ? plan.installedAppId : null;
      if (installed) await closeRuns(installed);
      // The Trash first: if the system refuses, nothing else has changed.
      if (plan.removesFolder) await shell.trashItem(plan.folder);
      if (installed) await uninstall(installed, true);
      await hostRequest('/api/installed-apps/removal', { method: 'POST', body: { folder: plan.folder } });
      return { plan };
    });
    ipcMain.handle('installed-apps:artifact-status', async (event, id) => {
      assertWorkspaceSender(event);
      if (!readApp(root, id)) throw Object.assign(new Error('That installed app was not found.'), { code: 'INSTALLED_APP_NOT_FOUND' });
      return hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/runtime/artifact`);
    });
    ipcMain.handle('installed-apps:artifact-build', async (event, id, rawOptions) => {
      assertWorkspaceSender(event);
      const options = nativeSetupOptions(rawOptions);
      const record = readApp(root, id);
      if (!record) throw Object.assign(new Error('That installed app was not found.'), { code: 'INSTALLED_APP_NOT_FOUND' });
      return joinStep(`build:${record.id}`, async () => {
        const inspected = await hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/runtime/artifact`);
        if (inspected?.artifact?.ready) return { ...inspected, cancelled: false, reused: true };
        const preflight = inspected?.preflight;
        const dependencies = inspected?.dependencies;
        if (!preflight?.buildEligible || !dependencies?.ready || !['electron', 'tauri'].includes(preflight.runtime)) {
          throw Object.assign(new Error('Native local artifact prerequisites are not ready.'), { code: 'INSTALLED_APP_LOCAL_ARTIFACT_NOT_READY' });
        }
        const isTauri = preflight.runtime === 'tauri';
        const runtimeName = isTauri ? 'Tauri' : 'Electron';
        if (!(options.chain && setupConsent.has(record.id, preflight.sourceHash))) {
          const dialogOptions = nativeSetupDialog({
            kind: 'build', locale: options.locale, appTitle: record.title, runtimeName, chain: options.chain,
            technical: isTauri
              ? `Cortex will execute “bun run cortex:build” in the exact managed source to create bounded dist/index.html, then run the pinned Tauri v2 CLI with Cargo --locked, Tauri build/dev hooks disabled, app-only bundling and signing disabled. Rust build scripts and the app source compile as native code inside an isolated HOME/temp/Cargo target without Cortex, provider, GitHub, signing, proxy, registry or Apple credentials. Cortex then verifies bundle identity, architecture and bytes before applying an ad-hoc local signature.\n\nPackage manager: ${preflight.packageManager}\nProject script: ${preflight.commands?.build || 'missing'}\nSource: ${preflight.sourceHash}\nLock: ${dependencies.lockHash}\nAdapter: ${preflight.adapterId}@${preflight.adapterVersion}\n\nNo DMG, notarization, publishing, GitHub or Cortex Builder action runs.`
              : `Cortex will execute “bun run cortex:build” in the exact managed source to create bounded dist/index.html, then use its fixed local packager. It will copy the verified Electron runtime, exact source, build output and frozen dependencies, derive a bundle ID from this Installed App, inspect architecture and identity, then ${process.platform === 'win32' ? 'create an unsigned Windows .exe with its runtime files' : 'apply an ad-hoc local signature'}.\n\nPackage manager: ${preflight.packageManager}\nProject script: ${preflight.commands?.build || 'missing'}\nSource: ${preflight.sourceHash}\nLock: ${dependencies.lockHash}\nAdapter: ${preflight.adapterId}@${preflight.adapterVersion}\n\nDependency lifecycle scripts, DMG, notarization, publishing, GitHub and Cortex Builder are not used. Native dependencies remain blocked until exact Electron ABI rebuild support is available.`,
          });
          const parent = getMainWindow?.();
          const confirmation = parent ? await dialog.showMessageBox(parent, dialogOptions) : await dialog.showMessageBox(dialogOptions);
          if (confirmation.response !== 0) { setupConsent.clear(record.id); return { ...inspected, cancelled: true }; }
          if (options.chain && confirmation.checkboxChecked) setupConsent.grant(record.id, preflight.sourceHash);
        }
        const prepared = await hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/runtime/artifact`, {
          method: 'POST',
          timeoutMs: 11 * 60 * 1000,
          body: {
            sourceHash: preflight.sourceHash,
            lockHash: dependencies.lockHash,
            adapterId: preflight.adapterId,
            adapterVersion: preflight.adapterVersion,
            localCompileConfirmed: true,
          },
        });
        if (prepared?.artifact?.ready && !prepared?.buildPlan) return { ...prepared, cancelled: false, reused: true };
        if (!prepared?.buildPlan) throw Object.assign(new Error('Native local artifact build plan is unavailable.'), { code: 'INSTALLED_APP_LOCAL_ARTIFACT_PLAN_MISSING' });
        // Streams into the step's live progress, and Cancel kills it.
        const step = stepTracker.begin(record.id, 'build');
        try {
          if (prepared.buildPlan.runtime === 'tauri') await buildTauriLocalArtifact(prepared.buildPlan, { exec: step.exec });
          else await buildElectronLocalArtifact(prepared.buildPlan, { exec: step.exec });
        }
        catch (error) {
          setupConsent.clear(record.id);
          if (step.cancelled()) return { ...inspected, cancelled: true, userCancelled: true };
          const summary = nativeFailureSummary('build', options.locale, runtimeName);
          console.error('[installed-apps] local artifact build failed:', String(error?.message || error || 'unknown error').replaceAll(os.homedir(), '<home>').slice(0, 4000));
          throw Object.assign(new Error(failureWithLog(summary, error)), { code: 'INSTALLED_APP_LOCAL_ARTIFACT_BUILD_FAILED' });
        }
        finally { step.end(); }
        const completed = await hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/runtime/artifact`, {
          method: 'POST', body: { artifactCompleted: true },
        });
        const { buildPlan: _privatePlan, ...publicPrepared } = prepared;
        return { ...publicPrepared, ...completed, cancelled: false, reused: false };
      });
    });
    ipcMain.handle('installed-apps:native-install-status', async (event, id) => {
      assertWorkspaceSender(event);
      if (!readApp(root, id)) throw Object.assign(new Error('That installed app was not found.'), { code: 'INSTALLED_APP_NOT_FOUND' });
      return hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/runtime/install`);
    });
    ipcMain.handle('installed-apps:native-install', async (event, id, rawOptions) => {
      assertWorkspaceSender(event);
      const options = nativeSetupOptions(rawOptions);
      const record = readApp(root, id);
      if (!record) throw Object.assign(new Error('That installed app was not found.'), { code: 'INSTALLED_APP_NOT_FOUND' });
      return joinStep(`install:${record.id}`, () => installNativeStep(record, id, options));
    });
    const installNativeStep = async (record, id, options) => {
      const inspected = await hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/runtime/install`);
      if (inspected?.runtime && !inspected.runtimeStale && inspected.runtime.sourceHash === inspected.artifact?.sourceHash
        && inspected.runtime.artifactHash === inspected.artifact?.artifactHash) return { ...inspected, cancelled: false, reused: true };
      const artifact = inspected?.artifact;
      const preflight = inspected?.preflight;
      if (!artifact?.ready || !preflight?.buildEligible) {
        throw Object.assign(new Error('A verified local native artifact is required before install.'), { code: 'INSTALLED_APP_NATIVE_INSTALL_NOT_READY' });
      }
      const runtimeName = preflight.runtime === 'tauri' ? 'Tauri' : 'Electron';
      const updating = record.runtime?.kind === preflight.runtime;
      const chained = options.chain && setupConsent.has(record.id, artifact.sourceHash);
      // The chained consent covers one install; any later update asks again.
      setupConsent.clear(record.id);
      if (!chained) {
        const dialogOptions = nativeSetupDialog({
          kind: 'install', locale: options.locale, appTitle: record.title, runtimeName, updating,
          technical: `Cortex will stop only this app's owned processes, verify the artifact again, atomically swap its ID-owned application directory, launch the new app and commit the runtime record only after readback succeeds. Any copy, identity, signature, launch or record failure restores the last-known-good app.\n\nSource: ${artifact.sourceHash}\nArtifact: ${artifact.artifactHash}\nBundle: ${artifact.bundleId}\nArchitecture: ${artifact.architecture}\n\nNo DMG, notarization, publication, GitHub or Cortex Builder action runs.`,
        });
        const parent = getMainWindow?.();
        const confirmation = parent ? await dialog.showMessageBox(parent, dialogOptions) : await dialog.showMessageBox(dialogOptions);
        if (confirmation.response !== 0) return { ...inspected, cancelled: true };
      }
      const prepared = await hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/runtime/install`, {
        method: 'POST',
        body: {
          sourceHash: artifact.sourceHash,
          artifactHash: artifact.artifactHash,
          adapterId: artifact.adapterId,
          adapterVersion: artifact.adapterVersion,
          localInstallConfirmed: true,
        },
      });
      if (prepared?.runtime && !prepared?.installPlan) return { ...prepared, cancelled: false, reused: true };
      if (!prepared?.installPlan) throw Object.assign(new Error('Native install plan is unavailable.'), { code: 'INSTALLED_APP_NATIVE_INSTALL_PLAN_MISSING' });
      await devRunner.stop(record.id);
      stopBackground(record.id);
      const hosted = windows.get(record.id);
      if (hosted && !hosted.isDestroyed()) hosted.destroy();
      for (const child of childrenFor(record.id)?.values() || []) if (!child.isDestroyed()) child.destroy();
      childWindows.delete(record.id);
      let transaction;
      try {
        const environment = prepared.installPlan.runtime === 'tauri' ? null : await nativeBrokerEnvironment({
          appId: record.id, sourceHash: prepared.installPlan.sourceHash,
          artifactHash: prepared.installPlan.artifactHash, allowPendingStorage: true,
        });
        transaction = await prepareNativeInstall({ ...prepared.installPlan, installRoot: rootFor(launcherProductName) }, { environment });
        transaction.promoteReceipt();
        let completed;
        try {
          completed = await hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/runtime/install`, {
            method: 'POST', body: { installCompleted: true },
          });
        } catch (completionError) {
          // A transport can fail after the host atomically wrote index.json. Read
          // the authoritative record before rolling the bundle back so a lost
          // response cannot leave a new record pointing at restored old bytes.
          const recovered = await hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/runtime/install`).catch(() => null);
          const expected = transaction.receipt;
          if (!recovered?.runtime || recovered.runtime.sourceHash !== expected.sourceHash
            || recovered.runtime.artifactHash !== expected.artifactHash
            || recovered.runtime.bundleId !== expected.bundleId
            || recovered.runtime.validatedAt !== expected.validatedAt) throw completionError;
          completed = { ...recovered, recoveredAfterResponseLoss: true };
        }
        transaction.commit();
        const { installPlan: _privatePlan, ...publicPrepared } = prepared;
        return {
          ...publicPrepared,
          ...completed,
          cancelled: false,
          reused: false,
          spotlightIndexed: transaction.receipt.spotlightIndexed !== false,
        };
      } catch (error) {
        await nativeBroker.close(record.id).catch(() => undefined);
        if (transaction) await transaction.rollback().catch(() => undefined);
        const detail = String(error?.message || error || 'unknown error').replaceAll(os.homedir(), '<home>').slice(0, 4000);
        console.error('[installed-apps] native install failed:', detail);
        throw Object.assign(new Error(failureWithLog(nativeFailureSummary('install', options.locale), error)), { code: 'INSTALLED_APP_NATIVE_INSTALL_FAILED' });
      }
    };
    // Live progress of the running native step: build runs here, the
    // dependency install in the host.
    ipcMain.handle('installed-apps:native-progress', async (event, id) => {
      assertWorkspaceSender(event);
      if (!readApp(root, id)) throw Object.assign(new Error('That installed app was not found.'), { code: 'INSTALLED_APP_NOT_FOUND' });
      const local = stepTracker.progress(id);
      if (local) return { progress: local };
      return hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/runtime/progress`);
    });
    ipcMain.handle('installed-apps:native-cancel', async (event, id) => {
      assertWorkspaceSender(event);
      if (!readApp(root, id)) throw Object.assign(new Error('That installed app was not found.'), { code: 'INSTALLED_APP_NOT_FOUND' });
      setupConsent.clear(id);
      if (stepTracker.cancel(id)) return { cancelled: true };
      return hostRequest(`/api/installed-apps/${encodeURIComponent(id)}/runtime/progress`, { method: 'POST', body: {} });
    });
    ipcMain.handle('installed-apps:set-grant', async (event, input) => {
      assertWorkspaceSender(event);
      const record = readApp(root, input?.id);
      const level = input?.level;
      if (!record || ![1, 2, 3].includes(level)) throw Object.assign(new Error('The installed app permission request is invalid.'), { code: 'INSTALLED_APP_PERMISSION_INVALID' });
      if (level === 3 && record.source.origin !== 'authored') throw Object.assign(new Error('Downloaded apps cannot receive full computer access.'), { code: 'INSTALLED_APP_FULL_ACCESS_FORBIDDEN' });
      const warning = level === 3
        ? 'This app will be able to read, write, and delete files and run programs after separate action prompts. External executable assets are frozen into a new snapshot first.'
        : level === 2
          ? 'This app will be able to stay on top, register a global shortcut, show notifications, and create a tray item.'
          : 'App permissions and full computer access will be revoked immediately.';
      const options = {
        type: level === 3 ? 'warning' : 'question', buttons: [level > record.grant.level ? 'Grant access' : 'Apply', 'Cancel'], defaultId: 1, cancelId: 1,
        title: `Change permissions for ${record.title}`,
        message: `Permission level ${record.grant.level} → ${level}`,
        detail: `${warning}\n\nCurrent snapshot: ${record.snapshotHash}`,
      };
      const parent = getMainWindow?.();
      const confirmation = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
      if (confirmation.response !== 0) return { cancelled: true };
      const payload = await hostRequest(`/api/installed-apps/${encodeURIComponent(record.id)}/grant`, { method: 'POST', body: { level, noPromptActions: input?.noPromptActions } });
      privileges?.revoke(record.id, payload.app.grant.level);
      const current = windows.get(record.id);
      const reopen = current && !current.isDestroyed();
      if (reopen) current.destroy();
      stopBackground(record.id);
      for (const child of childrenFor(record.id)?.values() || []) if (!child.isDestroyed()) child.destroy();
      childWindows.delete(record.id);
      await reconcileLauncher(payload.app);
      if (reopen) await open(record.id);
      return { ...payload, cancelled: false };
    });
    ipcMain.handle('installed-apps:uninstall', async (event, input) => {
      assertWorkspaceSender(event);
      const record = readApp(root, input?.id);
      if (!record) throw Object.assign(new Error('That installed app was not found.'), { code: 'INSTALLED_APP_NOT_FOUND' });
      const options = {
        type: 'warning', buttons: ['Uninstall', 'Cancel'], defaultId: 1, cancelId: 1,
        title: `Uninstall ${record.title}?`, message: `Uninstall ${record.title}?`,
        detail: 'Its window, launcher, isolated browser data, and snapshot will be removed. Its project files stay.',
        checkboxLabel: 'Keep the local audit log', checkboxChecked: input?.keepAudit !== false,
      };
      const parent = getMainWindow?.();
      const confirmation = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
      if (confirmation.response !== 0) return { cancelled: true };
      await removeNativeState(record, confirmation.checkboxChecked);
      const payload = await hostRequest(`/api/installed-apps/${encodeURIComponent(record.id)}`, { method: 'DELETE' });
      return { ...payload, cancelled: false };
    });
    ipcMain.handle('installed-app:info', (event) => {
      const binding = boundApp(event);
      if (!binding) throw new Error('Installed app identity is unavailable.');
      const current = readApp(root, binding.id);
      if (!current) throw new Error('This app is no longer installed.');
      return { id: current.id, title: current.title, provider: 'cortex', inference: 'ag-ui', permissionLevel: current.grant.level, snapshotHash: current.snapshotHash, externalOrigins: current.externalOrigins,
        portableStorageVersion: 1,
        windowName: binding.windowName || 'main',
        sourceProjectAvailable: !!latestAppConversation(root, current.id) && typeof openSourceProject === 'function' };
    });
    ipcMain.handle('installed-app:source-project-info', (event) => {
      const binding = boundApp(event);
      const current = binding ? readApp(root, binding.id) : null;
      const conversation = current ? latestAppConversation(root, current.id) : null;
      return { available: !!conversation && typeof openSourceProject === 'function', label: 'Open conversation in Cortex' };
    });
    ipcMain.handle('installed-app:open-source-project', async (event) => {
      const binding = boundApp(event);
      const current = binding ? readApp(root, binding.id) : null;
      const conversation = current ? latestAppConversation(root, current.id) : null;
      if (!current || !conversation || typeof openSourceProject !== 'function') {
        throw Object.assign(new Error('This app has not started a Cortex conversation yet.'), { code: 'INSTALLED_APP_SOURCE_UNAVAILABLE' });
      }
      await openSourceProject(conversation, current);
      return { opened: true };
    });
    ipcMain.handle('installed-app:close', (event) => {
      const binding = boundApp(event);
      if (!binding) return false;
      binding.window.close();
      return true;
    });
    ipcMain.handle('installed-app:permission-request', async (event, input) => {
      const binding = boundApp(event);
      const record = binding ? readApp(root, binding.id) : null;
      if (!binding || !record) throw Object.assign(new Error('Installed app identity is unavailable.'), { code: 'INSTALLED_APP_FORBIDDEN' });
      if (input?.level !== 2) throw Object.assign(new Error('An installed app may request only level 2 app permissions. Full computer access is managed from Cortex Settings.'), { code: 'INSTALLED_APP_PERMISSION_INVALID' });
      if (record.grant.level >= 2) return { cancelled: false, permissionLevel: record.grant.level };
      const confirmation = await dialog.showMessageBox(binding.window, {
        type: 'question',
        buttons: ['Allow app permissions', 'Not now'],
        defaultId: 1,
        cancelId: 1,
        title: `${record.title} requests app permissions`,
        message: `Allow ${record.title} to use desktop app features?`,
        detail: 'This enables native desktop notifications, always-on-top, one validated global shortcut, and a tray item for the current app version. It does not grant file or process access.',
      });
      if (confirmation.response !== 0) return { cancelled: true, permissionLevel: record.grant.level };
      const payload = await hostRequest(`/api/installed-apps/${encodeURIComponent(record.id)}/grant`, {
        method: 'POST', body: { level: 2, noPromptActions: [] },
      });
      privileges?.revoke(record.id, payload.app.grant.level);
      return { cancelled: false, permissionLevel: payload.app.grant.level };
    });
    ipcMain.handle('installed-app:llm-invoke', async (event, input) => {
      const binding = boundApp(event);
      if (!binding) throw Object.assign(new Error('Installed app identity is unavailable.'), { code: 'INSTALLED_APP_FORBIDDEN' });
      const bytes = Buffer.byteLength(JSON.stringify(input ?? null));
      if (bytes > 2 * 1024 * 1024) throw Object.assign(new Error('The LLM request is too large.'), { code: 'APP_AG_UI_BODY_TOO_LARGE' });
      const payload = await hostRequest(`/api/installed-apps/${encodeURIComponent(binding.id)}/llm`, { method: 'POST', body: input });
      const conversation = latestAppConversation(root, binding.id);
      if (conversation && typeof openSourceProject === 'function' && !event.sender.isDestroyed?.()) {
        event.sender.send('installed-app:source-project-available', { label: 'Open conversation in Cortex' });
      }
      return payload;
    });
    ipcMain.handle('installed-app:storage', (event, input) => {
      const binding = boundApp(event);
      const current = binding ? readApp(root, binding.id) : null;
      if (!binding || !current) throw Object.assign(new Error('Installed app identity is unavailable.'), { code: 'INSTALLED_APP_FORBIDDEN' });
      return portableStorage.handle(current.id, input);
    });
    ipcMain.handle('installed-app:window-open', async (event, input) => {
      const binding = boundApp(event);
      const current = binding ? readApp(root, binding.id) : null;
      if (!binding || !current) throw Object.assign(new Error('Installed app identity is unavailable.'), { code: 'INSTALLED_APP_FORBIDDEN' });
      return openChildWindow(current, input);
    });
    ipcMain.handle('installed-app:window-list', (event) => {
      const binding = boundApp(event);
      if (!binding || !readApp(root, binding.id)) throw Object.assign(new Error('Installed app identity is unavailable.'), { code: 'INSTALLED_APP_FORBIDDEN' });
      return { windows: listHostedWindows(binding.id) };
    });
    ipcMain.handle('installed-app:window-focus', (event, input) => {
      const binding = boundApp(event);
      if (!binding || !readApp(root, binding.id)) throw Object.assign(new Error('Installed app identity is unavailable.'), { code: 'INSTALLED_APP_FORBIDDEN' });
      const name = input?.name === 'main' ? 'main' : hostedWindowName(input?.name);
      const target = name === 'main' ? windows.get(binding.id) : childrenFor(binding.id)?.get(name);
      if (!target || target.isDestroyed()) return { focused: false };
      if (target.isMinimized()) target.restore();
      target.show(); target.focus();
      return { focused: true };
    });
    ipcMain.handle('installed-app:window-close', (event, input) => {
      const binding = boundApp(event);
      if (!binding || !readApp(root, binding.id)) throw Object.assign(new Error('Installed app identity is unavailable.'), { code: 'INSTALLED_APP_FORBIDDEN' });
      const name = hostedWindowName(input?.name);
      const target = childrenFor(binding.id)?.get(name);
      if (!target || target.isDestroyed()) return { closed: false };
      target.close();
      return { closed: true };
    });
    ipcMain.handle('installed-app:background-start', async (event, input) => {
      const binding = boundApp(event);
      const current = binding ? readApp(root, binding.id) : null;
      if (!binding || !current || binding.windowName === 'background') throw Object.assign(new Error('Installed app identity is unavailable.'), { code: 'INSTALLED_APP_FORBIDDEN' });
      return startBackground(current, input);
    });
    ipcMain.handle('installed-app:background-status', (event) => {
      const binding = boundApp(event);
      if (!binding || !readApp(root, binding.id)) throw Object.assign(new Error('Installed app identity is unavailable.'), { code: 'INSTALLED_APP_FORBIDDEN' });
      const background = backgroundPages.get(binding.id);
      return background && !background.window.isDestroyed()
        ? { running: true, path: background.path }
        : { running: false };
    });
    ipcMain.handle('installed-app:background-stop', (event) => {
      const binding = boundApp(event);
      if (!binding || !readApp(root, binding.id)) throw Object.assign(new Error('Installed app identity is unavailable.'), { code: 'INSTALLED_APP_FORBIDDEN' });
      if (binding.windowName === 'background') {
        queueMicrotask(() => stopBackground(binding.id));
        return { stopped: true };
      }
      return { stopped: stopBackground(binding.id) };
    });
  }

  async function start() {
    if (started) return;
    started = true;
    await protocol.handle(contentScheme, (request) => responseFor(root, request.url));
    const registerArgs = app.isPackaged ? [] : [path.resolve(process.argv[1])];
    if (registerDeepLinks) app.setAsDefaultProtocolClient(deepLinkScheme, process.execPath, registerArgs);
    privileges = createInstalledAppPrivileges({ dialog, globalShortcut, ipcMain, Menu, Notification, Tray, root, boundApp, readApp, iconImage, openApp: open });
    privileges.registerIpc();
    registerIpc(agentBridge.ipc);
    if (reconcileLaunchers) for (const record of readIndex(root)) await reconcileLauncher(record);
  }

  async function uninstall(id, keepAudit = true) {
    const record = readApp(root, id);
    if (!record) return false;
    await removeNativeState(record, keepAudit);
    await hostRequest(`/api/installed-apps/${encodeURIComponent(id)}`, { method: 'DELETE' });
    return true;
  }

  async function handleDeepLink(value) {
    const id = parseDeepLink(value, deepLinkScheme);
    if (!id) return false;
    await open(id);
    return true;
  }

  async function handleSourceDeepLink(value) {
    const id = parseSourceDeepLink(value, deepLinkScheme);
    if (!id) return false;
    const record = readApp(root, id);
    const conversation = record ? latestAppConversation(root, record.id) : null;
    if (!record || !conversation || typeof openSourceProject !== 'function') return false;
    await openSourceProject(conversation, record);
    return true;
  }

  function dispose() {
    for (const channel of ['installed-apps:list', 'installed-apps:inspect', 'installed-apps:project', 'installed-apps:generate-icon', 'installed-apps:install', 'installed-apps:open', 'installed-apps:open-source-conversation', 'installed-apps:update', 'installed-apps:check-update', 'installed-apps:prepare-runtime', 'installed-apps:prepare-dependencies', 'installed-apps:dev-status', 'installed-apps:dev-diagnostics', 'installed-apps:dev-start', 'installed-apps:dev-restart', 'installed-apps:dev-stop', 'installed-apps:run-states', 'installed-apps:close-runs', 'installed-apps:removal-plan', 'installed-apps:delete-app', 'installed-apps:artifact-status', 'installed-apps:artifact-build', 'installed-apps:native-install-status', 'installed-apps:native-install', 'installed-apps:set-grant', 'installed-apps:uninstall', 'installed-app:info', 'installed-app:source-project-info', 'installed-app:open-source-project', 'installed-app:close', 'installed-app:permission-request', 'installed-app:llm-invoke', 'installed-app:storage', 'installed-app:window-open', 'installed-app:window-list', 'installed-app:window-focus', 'installed-app:window-close', 'installed-app:background-start', 'installed-app:background-status', 'installed-app:background-stop']) ipcMain.removeHandler(channel);
    agentBridge.clear();
    privileges?.dispose(); privileges = null;
    void nativeBroker.closeAll();
    void devRunner.stopAll();
    for (const window of windows.values()) if (!window.isDestroyed()) window.destroy();
    for (const children of childWindows.values()) for (const window of children.values()) if (!window.isDestroyed()) window.destroy();
    for (const id of [...backgroundPages.keys()]) stopBackground(id);
    windows.clear(); childWindows.clear(); backgroundPages.clear(); senders.clear();
    for (const isolated of contentSessions) void isolated.protocol.unhandle(contentScheme);
    contentSessions.clear();
    if (started) void protocol.unhandle(contentScheme);
    started = false;
  }

  return {
    agentAction: agentBridge.action,
    contentScheme,
    deepLinkScheme,
    deepLinkFromArgs: (args) => deepLinkFromArgs(args, deepLinkScheme),
    beginDevShutdown: () => devRunner.shutdown(),
    dispose,
    handleDeepLink,
    handleSourceDeepLink,
    open,
    start,
    uninstall,
    prepareCapture: (...args) => privileges?.overlay.prepareCapture(...args) ?? { hidden: false },
    restoreCapture: (...args) => privileges?.overlay.restoreCapture(...args) ?? { restored: false },
    beginClickArbitration: (...args) => privileges?.overlay.beginClickArbitration(...args) ?? { action: 'pass' },
    endClickArbitration: (...args) => privileges?.overlay.endClickArbitration(...args),
  };
}

module.exports = { createInstalledAppController, deepLinkFromArgs, parseDeepLink, parseSourceDeepLink, partitionFor, sourceDeepLink, sourceDeepLinkFromArgs, __testUtils: { confirmProjectCopyInstall } };
