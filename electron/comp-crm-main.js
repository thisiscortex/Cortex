'use strict';

const crypto = require('crypto');
const http = require('http');
const {
  captureExpression: crmOauthCaptureExpression,
  capturePlan: crmOauthCapturePlan,
  pageOriginAllowed: crmOauthPageOriginAllowed,
  sanitizeCapturedValues: sanitizeCrmOauthCapturedValues,
} = require('./crm-oauth-capture');
const { requireActiveAppStoreSubscription } = require('./appstore-entitlement');

const PRODUCT_PARTITION = 'persist:cortex-comp-crm';
const SETUP_PARTITION = 'persist:cortex-comp-crm-oauth-setup';
const SETUP_TIMEOUT_MS = 30 * 60 * 1000;
const SETUP_SCAN_MS = 1200;
const RUNTIME_POLL_MS = 5000;
const LIFECYCLE_RECOVERY_MS = 30 * 60 * 1000;
const LIFECYCLE_RECOVERY_RETRY_MS = 60 * 1000;
const LIFECYCLE_TOKEN_HEADER = 'x-cortex-comp-crm-host-token';
const LIFECYCLE_TRANSACTION_HEADER = 'x-cortex-comp-crm-lifecycle-transaction';
const LIFECYCLE_ACTION_HEADER = 'x-cortex-comp-crm-lifecycle-action';
const LIFECYCLE_ACTIONS = new Set(['restart', 'stop', 'install', 'repair', 'uninstall', 'purge']);

const IPC = Object.freeze({
  status: 'comp-crm:status',
  open: 'comp-crm:open',
  oauthStart: 'comp-crm:oauth-start',
  oauthCompleted: 'comp-crm:oauth-completed',
  windowError: 'comp-crm:window-error',
});

class CompCrmHostError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'CompCrmHostError';
    this.code = code;
  }
}

function hostError(message, code) {
  throw new CompCrmHostError(message, code);
}

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function exactRecord(value, allowed, label) {
  if (!isRecord(value) || Object.keys(value).some((key) => !allowed.includes(key))) {
    hostError(`The Comp AI CRM ${label} is invalid.`, 'comp_crm_oauth_setup_invalid');
  }
  return value;
}

function safeUrl(raw) {
  try { return new URL(String(raw || '')); } catch { return null; }
}

function validateRuntimeUrl(raw) {
  const url = safeUrl(raw);
  if (
    !url
    || url.protocol !== 'http:'
    || url.hostname !== 'localhost'
    || !Number.isSafeInteger(Number(url.port))
    || Number(url.port) < 1024
    || Number(url.port) > 65535
    || url.username
    || url.password
  ) {
    hostError('Comp AI CRM returned an invalid runtime URL.', 'comp_crm_invalid_runtime_url');
  }
  return url;
}

function isFederatedLoginUrl(raw) {
  const url = safeUrl(raw);
  if (!url || url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  return host === 'accounts.google.com'
    || host.endsWith('.accounts.google.com')
    || host === 'login.microsoftonline.com'
    || host.endsWith('.login.microsoftonline.com')
    || host === 'login.live.com';
}

function isFederatedLoginUrlForProvider(raw, provider) {
  const url = safeUrl(raw);
  if (!url || url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  if (provider === 'google') return host === 'accounts.google.com' || host.endsWith('.accounts.google.com');
  if (provider === 'microsoft') {
    return host === 'login.microsoftonline.com'
      || host.endsWith('.login.microsoftonline.com')
      || host === 'login.live.com';
  }
  return false;
}

function googleCoopHeaderOverride(details) {
  if (details?.resourceType !== 'mainFrame') return null;
  const url = safeUrl(details?.url);
  if (!url || url.hostname.toLowerCase() !== 'accounts.google.com') return null;
  const responseHeaders = { ...(details.responseHeaders || {}) };
  let changed = false;
  for (const name of Object.keys(responseHeaders)) {
    const normalized = name.toLowerCase();
    if (normalized === 'cross-origin-opener-policy' || normalized === 'cross-origin-opener-policy-report-only') {
      delete responseHeaders[name];
      changed = true;
    }
  }
  return changed ? { responseHeaders } : null;
}

function createCompCrmController({
  BrowserWindow,
  ipcMain,
  electronSession,
  shell,
  getMainWindow,
  getAppUrl,
  platform = process.platform,
  fetchImpl = global.fetch,
  requireSubscription = requireActiveAppStoreSubscription,
  setupScanMs = SETUP_SCAN_MS,
  runtimePollMs = RUNTIME_POLL_MS,
  lifecycleRecoveryMs = LIFECYCLE_RECOVERY_MS,
  lifecycleRecoveryRetryMs = LIFECYCLE_RECOVERY_RETRY_MS,
  lifecycleHostUrl = process.env.ELECTRON_COMP_CRM_HOST_URL,
  lifecycleHostToken = process.env.ELECTRON_COMP_CRM_HOST_TOKEN,
}) {
  if (
    typeof BrowserWindow !== 'function'
    || !ipcMain
    || !electronSession?.fromPartition
    || typeof getMainWindow !== 'function'
    || typeof getAppUrl !== 'function'
    || typeof fetchImpl !== 'function'
  ) throw new Error('Comp CRM host requires Electron window, IPC, session, shell, app URL, and fetch services.');

  let crmWindow = null;
  let currentRuntime = null;
  let currentApiPort = null;
  let openPromise = null;
  let runtimeTimer = null;
  let consecutiveRuntimeFailures = 0;
  let setupWindow = null;
  let setupFlow = null;
  let setupTimer = null;
  let generation = 0;
  let disposed = false;
  let lifecycleBarrier = false;
  let lifecycleTransaction = null;
  let lifecycleServer = null;
  let lifecycleUrl = null;
  let lifecycleRecoveryTimer = null;
  const lifecycleToken = /^[a-f0-9]{64}$/.test(String(lifecycleHostToken || ''))
    ? String(lifecycleHostToken)
    : crypto.randomBytes(32).toString('hex');
  const terminalTransactions = new Map();
  const loginWindows = new Set();
  const setupLoginWindows = new Set();
  const registeredChannels = [];

  const productSession = electronSession.fromPartition(PRODUCT_PARTITION);
  const setupSession = electronSession.fromPartition(SETUP_PARTITION);

  productSession?.setPermissionRequestHandler?.((_contents, _permission, callback) => callback(false));
  productSession?.setPermissionCheckHandler?.(() => false);
  setupSession?.setPermissionRequestHandler?.((_contents, _permission, callback) => callback(false));
  setupSession?.setPermissionCheckHandler?.(() => false);
  productSession?.webRequest?.onHeadersReceived?.((details, callback) => {
    callback(googleCoopHeaderOverride(details) || {});
  });

  const senderIsMainTopFrame = (event) => {
    const mainWindow = getMainWindow();
    return !!mainWindow
      && !mainWindow.isDestroyed()
      && !!event?.sender
      && event.sender.id === mainWindow.webContents.id
      && !!event.senderFrame
      && event.senderFrame === event.sender.mainFrame;
  };

  const assertMainSender = (event) => {
    if (!senderIsMainTopFrame(event)) {
      hostError('The Comp AI CRM window can only be controlled from the Cortex workspace.', 'comp_crm_ui_forbidden');
    }
  };

  const register = (channel, handler) => {
    ipcMain.handle(channel, async (event, ...args) => {
      assertMainSender(event);
      return handler(...args);
    });
    registeredChannels.push(channel);
  };

  const emitMain = (channel, payload) => {
    const mainWindow = getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
    mainWindow.webContents.send(channel, payload);
  };

  const baseStatus = (runtimeState = 'stopped', errorCode = null) => ({
    available: true,
    supported: platform === 'darwin',
    open: !!crmWindow && !crmWindow.isDestroyed(),
    surface: 'dedicated-comp-crm-window',
    runtimeState,
    errorCode,
  });

  const readConfig = async () => {
    const response = await fetchImpl(new URL('/api/appstore/crm-config', getAppUrl()).toString(), {
      method: 'GET',
      headers: { accept: 'application/json' },
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || 'Could not inspect Comp AI CRM.');
    return body;
  };

  const status = async () => {
    if (platform !== 'darwin') return baseStatus('stopped', 'comp_crm_unsupported_platform');
    try {
      const body = await readConfig();
      return baseStatus(body?.runtime?.state || 'stopped', body?.runtime?.error ? 'comp_crm_runtime_failed' : null);
    } catch {
      return baseStatus('error', 'comp_crm_runtime_failed');
    }
  };

  const closeWindowSet = (windows) => {
    for (const window of [...windows]) {
      if (!window.isDestroyed()) window.destroy();
    }
    windows.clear();
  };

  const clearRuntimePolling = () => {
    if (runtimeTimer) clearInterval(runtimeTimer);
    runtimeTimer = null;
    consecutiveRuntimeFailures = 0;
  };

  const clearSetup = ({ closeWindow = true } = {}) => {
    if (setupTimer) clearInterval(setupTimer);
    setupTimer = null;
    if (setupFlow) {
      setupFlow.values = {};
      setupFlow.actionAttempts = [];
      setupFlow.scanning = false;
    }
    setupFlow = null;
    closeWindowSet(setupLoginWindows);
    const window = setupWindow;
    setupWindow = null;
    if (closeWindow && window && !window.isDestroyed()) window.destroy();
  };

  const clearProductWindows = () => {
    clearRuntimePolling();
    closeWindowSet(loginWindows);
    const window = crmWindow;
    crmWindow = null;
    currentRuntime = null;
    currentApiPort = null;
    if (window && !window.isDestroyed()) window.destroy();
  };

  const notifyWindowError = (code, message) => emitMain(IPC.windowError, {
    code,
    message: String(message || 'Comp AI CRM window failed.').slice(0, 512),
  });

  const runtimeReady = (body) => body?.runtime?.state === 'running'
    && body.runtime.appReady === true
    && body.runtime.apiReady === true
    && body.runtime.agentReady === true
    && body.runtime.postgresReady === true;

  const ensureRunning = async () => {
    const response = await fetchImpl(new URL('/api/appstore/crm-config', getAppUrl()).toString(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'start' }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !runtimeReady(body) || typeof body.openUrl !== 'string') {
      const error = new CompCrmHostError(body.error || body?.runtime?.error || 'Could not start Comp AI CRM.', 'comp_crm_runtime_failed');
      throw error;
    }
    const runtimeUrl = validateRuntimeUrl(body.openUrl);
    const configBody = await readConfig();
    const apiPort = Number(configBody?.config?.ports?.api);
    if (!Number.isSafeInteger(apiPort) || apiPort < 1024 || apiPort > 65535) {
      hostError('Comp AI CRM returned an invalid API port.', 'comp_crm_invalid_runtime_url');
    }
    return { runtimeUrl, apiPort };
  };

  const callbackUrlFor = (provider) => currentApiPort
    ? `http://localhost:${currentApiPort}/api/auth/callback/${provider}`
    : null;

  const callbackProvider = (raw) => {
    const url = safeUrl(raw);
    if (!url || url.protocol !== 'http:' || url.hostname !== 'localhost' || Number(url.port) !== currentApiPort) return null;
    if (url.pathname === '/api/auth/callback/google') return 'google';
    if (url.pathname === '/api/auth/callback/microsoft') return 'microsoft';
    return null;
  };

  const productNavigationAllowed = (raw) => {
    const url = safeUrl(raw);
    if (!url || !currentRuntime) return false;
    return url.origin === currentRuntime.origin || callbackProvider(raw) !== null;
  };

  const externalize = (raw) => {
    const url = safeUrl(raw);
    if (url?.protocol === 'https:') void shell?.openExternal?.(url.toString());
  };

  const popupOptions = (partition, title, parent) => ({
    width: 560,
    height: 720,
    minWidth: 420,
    minHeight: 520,
    title,
    parent: parent || undefined,
    modal: false,
    show: true,
    backgroundColor: '#111111',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      partition,
    },
  });

  const completeProductCallback = async (popup, raw) => {
    if (!callbackProvider(raw) || !currentRuntime) return false;
    try { await productSession?.cookies?.flushStore?.(); } catch {}
    if (crmWindow && !crmWindow.isDestroyed()) {
      await crmWindow.loadURL(currentRuntime.toString());
      crmWindow.show();
      crmWindow.focus();
    }
    if (popup && !popup.isDestroyed()) popup.destroy();
    return true;
  };

  const wireProductPopup = (popup) => {
    loginWindows.add(popup);
    popup.setMenu?.(null);
    popup.webContents.setWindowOpenHandler(({ url }) => {
      if (callbackProvider(url)) {
        void completeProductCallback(popup, url);
        return { action: 'deny' };
      }
      if (isFederatedLoginUrl(url)) {
        // Google may continue a phone-confirmed sign-in with target=_blank.
        // Keep that provider-owned continuation in the existing CRM login
        // popup instead of handing it to the user's default browser or
        // creating a less-governed third window.
        void popup.loadURL(url).catch(() => {
          notifyWindowError('comp_crm_login_failed', 'The Comp AI CRM sign-in page could not continue.');
        });
        return { action: 'deny' };
      }
      externalize(url);
      return { action: 'deny' };
    });
    popup.webContents.on('will-navigate', (event, url) => {
      if (isFederatedLoginUrl(url)) return;
      if (callbackProvider(url)) {
        event.preventDefault();
        void completeProductCallback(popup, url);
        return;
      }
      event.preventDefault();
      externalize(url);
    });
    popup.webContents.on('will-redirect', (event, url) => {
      if (isFederatedLoginUrl(url)) return;
      if (callbackProvider(url)) {
        event.preventDefault();
        void completeProductCallback(popup, url);
        return;
      }
      event.preventDefault();
    });
    popup.webContents.on('will-attach-webview', (event) => event.preventDefault());
    popup.on('closed', () => loginWindows.delete(popup));
  };

  const wireProductWindow = (window, runtimeUrl) => {
    window.setMenu(null);
    window.on('page-title-updated', (event) => {
      event.preventDefault();
      if (!window.isDestroyed()) window.setTitle('Cortex Comp AI CRM');
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (isFederatedLoginUrl(url) || callbackProvider(url)) {
        return { action: 'allow', overrideBrowserWindowOptions: popupOptions(PRODUCT_PARTITION, 'Cortex CRM Login', crmWindow) };
      }
      externalize(url);
      return { action: 'deny' };
    });
    window.webContents.on('did-create-window', (popup) => wireProductPopup(popup));
    const guard = (event, url) => {
      if (productNavigationAllowed(url) || isFederatedLoginUrl(url)) return;
      event.preventDefault();
      externalize(url);
    };
    window.webContents.on('will-navigate', guard);
    window.webContents.on('will-redirect', guard);
    window.webContents.on('will-attach-webview', (event) => event.preventDefault());
    window.once('ready-to-show', () => {
      if (!window.isDestroyed()) {
        window.show();
        window.focus();
      }
    });
    window.webContents.on('render-process-gone', () => {
      if (crmWindow !== window) return;
      clearProductWindows();
      notifyWindowError('comp_crm_ui_load_failed', 'The Comp AI CRM window stopped unexpectedly.');
    });
    window.on('closed', () => {
      if (crmWindow !== window) return;
      crmWindow = null;
      currentRuntime = null;
      currentApiPort = null;
      closeWindowSet(loginWindows);
      clearRuntimePolling();
    });
    return window.loadURL(runtimeUrl.toString());
  };

  const focus = () => {
    if (!crmWindow || crmWindow.isDestroyed()) return false;
    if (crmWindow.isMinimized()) crmWindow.restore();
    crmWindow.show();
    crmWindow.focus();
    return true;
  };

  const startRuntimePolling = () => {
    clearRuntimePolling();
    const recordRuntimeFailure = () => {
      consecutiveRuntimeFailures += 1;
      if (consecutiveRuntimeFailures < 3) return;
      clearProductWindows();
      notifyWindowError('comp_crm_runtime_failed', 'The Comp AI CRM runtime is no longer ready.');
    };
    runtimeTimer = setInterval(() => {
      void readConfig().then((body) => {
        if (!crmWindow || crmWindow.isDestroyed()) return;
        if (runtimeReady(body)) {
          consecutiveRuntimeFailures = 0;
          return;
        }
        recordRuntimeFailure();
      }).catch(() => {
        if (!crmWindow || crmWindow.isDestroyed()) return;
        recordRuntimeFailure();
      });
    }, runtimePollMs);
    runtimeTimer.unref?.();
  };

  const open = async () => {
    if (disposed) hostError('The Comp AI CRM desktop host is unavailable.', 'comp_crm_desktop_required');
    if (platform !== 'darwin') hostError('Comp AI CRM v1 is supported only on macOS.', 'comp_crm_unsupported_platform');
    if (lifecycleBarrier) hostError('Comp AI CRM is changing state. Try again after it finishes.', 'comp_crm_lifecycle_in_progress');
    await requireSubscription(getAppUrl);
    if (disposed || lifecycleBarrier) hostError('Comp AI CRM is changing state. Try again after it finishes.', 'comp_crm_lifecycle_in_progress');
    if (focus()) return { ...(await status()), reused: true };
    if (openPromise) return openPromise;
    openPromise = (async () => {
      const { runtimeUrl, apiPort } = await ensureRunning();
      if (disposed || lifecycleBarrier) hostError('Comp AI CRM is changing state. Try again after it finishes.', 'comp_crm_lifecycle_in_progress');
      currentRuntime = runtimeUrl;
      currentApiPort = apiPort;
      const window = new BrowserWindow({
        width: 1440,
        height: 900,
        minWidth: 960,
        minHeight: 640,
        title: 'Cortex Comp AI CRM',
        show: false,
        autoHideMenuBar: true,
        backgroundColor: '#070d15',
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webviewTag: false,
          webSecurity: true,
          allowRunningInsecureContent: false,
          partition: PRODUCT_PARTITION,
        },
      });
      crmWindow = window;
      generation += 1;
      try {
        await wireProductWindow(window, runtimeUrl);
      } catch {
        if (crmWindow === window) clearProductWindows();
        hostError('The Comp AI CRM UI could not be loaded.', 'comp_crm_ui_load_failed');
      }
      startRuntimePolling();
      return { ...(await status()), reused: false, generation };
    })().finally(() => { openPromise = null; });
    return openPromise;
  };

  const lifecycleResponse = (response, statusCode, body) => {
    const encoded = Buffer.from(JSON.stringify(body), 'utf8');
    response.writeHead(statusCode, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(encoded.length),
      'cache-control': 'no-store',
    });
    response.end(encoded);
  };

  const lifecycleTokenMatches = (candidate) => {
    const received = Buffer.from(String(candidate || ''), 'utf8');
    const expected = Buffer.from(lifecycleToken, 'utf8');
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  };

  const clearLifecycleRecovery = () => {
    if (lifecycleRecoveryTimer) clearTimeout(lifecycleRecoveryTimer);
    lifecycleRecoveryTimer = null;
  };

  const rememberTerminalTransaction = (transactionId, result) => {
    terminalTransactions.set(transactionId, result);
    while (terminalTransactions.size > 32) terminalTransactions.delete(terminalTransactions.keys().next().value);
  };

  const finishLifecycleTransaction = (operation, transaction) => {
    if (lifecycleTransaction !== transaction) return null;
    lifecycleTransaction = null;
    lifecycleBarrier = false;
    clearLifecycleRecovery();
    const result = {
      ok: true,
      state: operation === 'complete' ? 'completed' : 'aborted',
      transactionId: transaction.id,
      action: transaction.action,
    };
    rememberTerminalTransaction(transaction.id, result);
    const shouldReopen = transaction.wasOpen
      && operation === 'complete'
      && (transaction.action === 'restart' || transaction.action === 'install' || transaction.action === 'repair');
    if (shouldReopen) {
      setTimeout(() => void open().catch((error) => {
        notifyWindowError(error?.code || 'comp_crm_runtime_failed', error?.message || 'Comp AI CRM could not reopen after its lifecycle operation.');
      }), 0);
    }
    return result;
  };

  const installerRecoveryOperation = Object.freeze({
    install: 'install',
    repair: 'install',
    uninstall: 'uninstall',
    purge: 'purge',
  });

  const recoverLifecycleTransaction = async (transaction) => {
    if (disposed || lifecycleTransaction !== transaction) return true;
    if (transaction.action === 'restart' || transaction.action === 'stop') {
      const body = await readConfig();
      const state = body?.runtime?.state;
      if (state === 'starting') return false;
      if (transaction.action === 'restart') {
        finishLifecycleTransaction(runtimeReady(body) ? 'complete' : 'abort', transaction);
      } else {
        finishLifecycleTransaction(state === 'stopped' ? 'complete' : 'abort', transaction);
      }
      return true;
    }
    const response = await fetchImpl(new URL('/api/appstore/install?productId=comp-crm', getAppUrl()).toString(), {
      method: 'GET',
      headers: { accept: 'application/json' },
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body?.state === 'running') return false;
    const expectedOp = installerRecoveryOperation[transaction.action];
    const belongsToTransaction = body?.op === expectedOp
      && Number.isFinite(body?.startedAt)
      && body.startedAt >= transaction.preparedAt;
    finishLifecycleTransaction(belongsToTransaction && body.state === 'success' ? 'complete' : 'abort', transaction);
    return true;
  };

  const scheduleLifecycleRecovery = (transaction, delay = lifecycleRecoveryMs) => {
    clearLifecycleRecovery();
    lifecycleRecoveryTimer = setTimeout(() => {
      lifecycleRecoveryTimer = null;
      void recoverLifecycleTransaction(transaction).then((recovered) => {
        if (!recovered && lifecycleTransaction === transaction) {
          scheduleLifecycleRecovery(transaction, lifecycleRecoveryRetryMs);
        }
      }).catch(() => {
        if (lifecycleTransaction === transaction) scheduleLifecycleRecovery(transaction, lifecycleRecoveryRetryMs);
      });
    }, Math.max(1, delay));
    lifecycleRecoveryTimer.unref?.();
  };

  const lifecycleRequest = async (request, response) => {
    if (!lifecycleTokenMatches(request.headers[LIFECYCLE_TOKEN_HEADER])) {
      lifecycleResponse(response, 403, { error: 'forbidden' });
      return;
    }
    if (
      request.method !== 'POST'
      || Number(request.headers['content-length'] || 0) !== 0
      || request.headers['transfer-encoding'] !== undefined
    ) {
      lifecycleResponse(response, 400, { error: 'invalid_request' });
      return;
    }
    const url = safeUrl(`http://127.0.0.1${request.url || ''}`);
    const operation = url?.pathname === '/prepare' ? 'prepare'
      : url?.pathname === '/complete' ? 'complete'
        : url?.pathname === '/abort' ? 'abort' : '';
    const transactionId = String(request.headers[LIFECYCLE_TRANSACTION_HEADER] || '');
    const action = String(request.headers[LIFECYCLE_ACTION_HEADER] || '');
    if (
      !operation
      || url.search
      || url.hash
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(transactionId)
      || !LIFECYCLE_ACTIONS.has(action)
    ) {
      lifecycleResponse(response, 400, { error: 'invalid_request' });
      return;
    }
    const terminal = terminalTransactions.get(transactionId);
    if (terminal) {
      if (terminal.action !== action) lifecycleResponse(response, 409, { error: 'transaction_mismatch' });
      else if (operation === 'prepare') lifecycleResponse(response, 409, { error: 'transaction_already_terminal' });
      else lifecycleResponse(response, 200, terminal);
      return;
    }
    if (operation === 'prepare') {
      if (lifecycleTransaction) {
        if (lifecycleTransaction.id === transactionId && lifecycleTransaction.action === action) {
          lifecycleResponse(response, 200, lifecycleTransaction.prepared);
        } else {
          lifecycleResponse(response, 409, { error: 'operation_in_progress' });
        }
        return;
      }
      const wasOpen = !!crmWindow && !crmWindow.isDestroyed();
      lifecycleBarrier = true;
      clearSetup();
      clearProductWindows();
      const prepared = { ok: true, state: 'prepared', transactionId, action, wasOpen, generation };
      lifecycleTransaction = { id: transactionId, action, wasOpen, prepared, preparedAt: Date.now() };
      scheduleLifecycleRecovery(lifecycleTransaction);
      lifecycleResponse(response, 200, prepared);
      return;
    }
    if (!lifecycleTransaction || lifecycleTransaction.id !== transactionId || lifecycleTransaction.action !== action) {
      lifecycleResponse(response, 409, { error: 'transaction_mismatch' });
      return;
    }
    const transaction = lifecycleTransaction;
    const result = finishLifecycleTransaction(operation, transaction);
    lifecycleResponse(response, 200, result);
  };

  const startLifecycleBridge = async () => {
    if (lifecycleServer && lifecycleUrl) return { url: lifecycleUrl, token: lifecycleToken };
    const configured = safeUrl(lifecycleHostUrl);
    if (lifecycleHostUrl && (
      !configured
      || configured.protocol !== 'http:'
      || configured.hostname !== '127.0.0.1'
      || !configured.port
      || configured.pathname !== '/'
      || configured.search
      || configured.hash
      || configured.username
      || configured.password
    )) throw new Error('Comp CRM lifecycle bridge received an invalid launch URL.');
    const port = configured ? Number(configured.port) : 0;
    lifecycleServer = http.createServer((request, response) => {
      void lifecycleRequest(request, response).catch(() => lifecycleResponse(response, 500, { error: 'lifecycle_failed' }));
    });
    await new Promise((resolve, reject) => {
      lifecycleServer.once('error', reject);
      lifecycleServer.listen(port, '127.0.0.1', resolve);
    });
    const address = lifecycleServer.address();
    if (!address || typeof address === 'string') throw new Error('Comp CRM lifecycle bridge did not bind an IPv4 port.');
    lifecycleUrl = `http://127.0.0.1:${address.port}`;
    lifecycleServer.unref?.();
    return { url: lifecycleUrl, token: lifecycleToken };
  };

  const stopLifecycleBridge = async () => {
    const server = lifecycleServer;
    lifecycleServer = null;
    lifecycleUrl = null;
    if (!server) return;
    await new Promise((resolve) => server.close(() => resolve()));
  };

  const setupComplete = (flow) => {
    const ready = !!flow?.plan?.requiredFields?.length
      && flow.plan.requiredFields.every((key) => typeof flow.values?.[key] === 'string' && flow.values[key]);
    return ready && (flow.mode !== 'auto-create' || flow.status === 'completed');
  };

  const scanSetup = async () => {
    const flow = setupFlow;
    const window = setupWindow;
    if (!flow || !window || window.isDestroyed() || flow.scanning) return;
    if (Date.now() > flow.expiresAt) {
      clearSetup();
      notifyWindowError('comp_crm_oauth_setup_expired', 'Comp AI CRM OAuth setup expired.');
      return;
    }
    if (!crmOauthPageOriginAllowed(window.webContents.getURL(), flow.plan)) return;
    flow.scanning = true;
    try {
      const raw = await window.webContents.executeJavaScript(crmOauthCaptureExpression(flow.provider, flow.actionAttempts, {
        callbackUrl: flow.callbackUrl,
        autoCreate: flow.mode === 'auto-create',
        credentialsReady: flow.plan.requiredFields.every((key) => typeof flow.values?.[key] === 'string' && flow.values[key]),
        knownValues: {
          ALLOWED_SIGN_IN: flow.values.ALLOWED_SIGN_IN,
          GOOGLE_CLIENT_ID: flow.values.GOOGLE_CLIENT_ID,
          MICROSOFT_CLIENT_ID: flow.values.MICROSOFT_CLIENT_ID,
          MICROSOFT_TENANT_ID: flow.values.MICROSOFT_TENANT_ID,
        },
      }), true);
      if (setupFlow !== flow || setupWindow !== window || lifecycleBarrier || disposed) return;
      const result = isRecord(raw) ? raw : { status: 'waiting', values: {} };
      const values = sanitizeCrmOauthCapturedValues(result.values, flow.plan);
      if (typeof result.actionAttempted === 'string' && result.actionAttempted.length <= 2048 && flow.actionAttempts.length < 64) {
        flow.actionAttempts = [...new Set([...flow.actionAttempts, result.actionAttempted])];
      }
      flow.values = { ...flow.values, ...values };
      flow.status = typeof result.status === 'string' ? result.status : 'waiting';
      if (setupComplete(flow) && !flow.completionSent) {
        flow.status = 'completed';
        flow.completionSent = true;
        const payload = { provider: flow.provider, values: { ...flow.values } };
        emitMain(IPC.oauthCompleted, payload);
        clearSetup();
      }
    } catch (error) {
      flow.status = 'waiting';
      flow.message = String(error?.message || error).slice(0, 512);
    } finally {
      flow.scanning = false;
    }
  };

  const setupUrlAllowed = (raw, plan, provider) => crmOauthPageOriginAllowed(raw, plan)
    || isFederatedLoginUrlForProvider(raw, provider);

  const wireSetupPopup = (popup, plan, provider) => {
    setupLoginWindows.add(popup);
    popup.setMenu?.(null);
    popup.webContents.setWindowOpenHandler(({ url }) => {
      externalize(url);
      return { action: 'deny' };
    });
    const guard = (event, url) => {
      if (setupUrlAllowed(url, plan, provider)) return;
      event.preventDefault();
      externalize(url);
    };
    popup.webContents.on('will-navigate', guard);
    popup.webContents.on('will-redirect', guard);
    popup.webContents.on('will-attach-webview', (event) => event.preventDefault());
    popup.on('closed', () => setupLoginWindows.delete(popup));
  };

  const startOauthSetup = async (raw) => {
    if (platform !== 'darwin') hostError('Comp AI CRM v1 is supported only on macOS.', 'comp_crm_unsupported_platform');
    if (lifecycleBarrier) hostError('Comp AI CRM is changing state. Try again after it finishes.', 'comp_crm_lifecycle_in_progress');
    const input = exactRecord(raw, ['provider', 'mode', 'apiPort', 'confirmed'], 'OAuth setup request');
    if (Buffer.byteLength(JSON.stringify(input), 'utf8') > 2_048) {
      hostError('The Comp AI CRM OAuth setup request is too large.', 'comp_crm_oauth_setup_invalid');
    }
    const provider = input.provider === 'google' || input.provider === 'microsoft' ? input.provider : '';
    const mode = input.mode === 'auto-create' || input.mode === 'capture-existing' ? input.mode : '';
    const apiPort = Number(input.apiPort);
    if (!provider || !mode || !Number.isSafeInteger(apiPort) || apiPort < 1024 || apiPort > 65535) {
      hostError('The Comp AI CRM OAuth setup request is invalid.', 'comp_crm_oauth_setup_invalid');
    }
    await requireSubscription(getAppUrl);
    if (disposed || lifecycleBarrier) hostError('Comp AI CRM is changing state. Try again after it finishes.', 'comp_crm_lifecycle_in_progress');
    const configBody = await readConfig();
    const configuredApiPort = Number(configBody?.config?.ports?.api);
    if (apiPort !== configuredApiPort) {
      hostError('Save the CRM API port before starting OAuth setup.', 'comp_crm_oauth_setup_invalid');
    }
    if (disposed || lifecycleBarrier) hostError('Comp AI CRM is changing state. Try again after it finishes.', 'comp_crm_lifecycle_in_progress');
    if (mode === 'auto-create' && input.confirmed !== true) {
      hostError('Confirm the fixed provider resources before Cortex creates them.', 'comp_crm_oauth_setup_invalid');
    }
    const plan = crmOauthCapturePlan(provider);
    if (!plan) hostError('Unsupported Comp AI CRM OAuth provider.', 'comp_crm_oauth_setup_invalid');
    clearSetup();
    const flow = {
      provider,
      mode,
      plan,
      callbackUrl: `http://localhost:${apiPort}${plan.callbackPath}`,
      values: {},
      actionAttempts: [],
      status: 'starting',
      message: '',
      completionSent: false,
      scanning: false,
      expiresAt: Date.now() + SETUP_TIMEOUT_MS,
    };
    setupFlow = flow;
    const window = new BrowserWindow({
      width: 1280,
      height: 860,
      minWidth: 900,
      minHeight: 620,
      title: `Cortex CRM OAuth Setup · ${provider === 'google' ? 'Google' : 'Microsoft'}`,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#111111',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        partition: SETUP_PARTITION,
      },
    });
    setupWindow = window;
    window.setMenu(null);
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (setupUrlAllowed(url, plan, provider)) {
        return { action: 'allow', overrideBrowserWindowOptions: popupOptions(SETUP_PARTITION, 'Cortex CRM OAuth Login', setupWindow) };
      }
      externalize(url);
      return { action: 'deny' };
    });
    window.webContents.on('did-create-window', (popup) => wireSetupPopup(popup, plan, provider));
    const guard = (event, url) => {
      if (setupUrlAllowed(url, plan, provider)) return;
      event.preventDefault();
      externalize(url);
    };
    window.webContents.on('will-navigate', guard);
    window.webContents.on('will-redirect', guard);
    window.webContents.on('will-attach-webview', (event) => event.preventDefault());
    window.once('ready-to-show', () => {
      if (!window.isDestroyed()) { window.show(); window.focus(); }
    });
    window.on('closed', () => {
      if (setupWindow === window) clearSetup({ closeWindow: false });
    });
    try {
      await window.loadURL(plan.openUrl);
    } catch {
      if (setupFlow === flow && setupWindow === window) clearSetup();
      hostError('The Comp AI CRM OAuth setup window could not be loaded.', 'comp_crm_oauth_setup_invalid');
    }
    if (disposed || lifecycleBarrier || setupFlow !== flow || setupWindow !== window || window.isDestroyed()) {
      if (!window.isDestroyed()) window.destroy();
      hostError('The Comp AI CRM OAuth setup was superseded or cancelled.', 'comp_crm_oauth_setup_cancelled');
    }
    setupTimer = setInterval(() => void scanSetup(), setupScanMs);
    setupTimer.unref?.();
    void scanSetup();
    return {
      ok: true,
      status: 'open',
      provider,
      mode,
      callbackUrl: flow.callbackUrl,
      expiresAt: flow.expiresAt,
    };
  };

  register(IPC.status, status);
  register(IPC.open, open);
  register(IPC.oauthStart, startOauthSetup);

  return {
    status,
    open,
    startOauthSetup,
    startLifecycleBridge,
    setLifecycleBarrier(value) {
      if (lifecycleTransaction && value !== true) return;
      lifecycleBarrier = value === true;
      if (lifecycleBarrier) {
        clearSetup();
        clearProductWindows();
      }
    },
    async dispose() {
      disposed = true;
      lifecycleBarrier = true;
      clearLifecycleRecovery();
      clearSetup();
      clearProductWindows();
      for (const channel of registeredChannels) ipcMain.removeHandler(channel);
      await stopLifecycleBridge();
    },
  };
}

module.exports = {
  CompCrmHostError,
  createCompCrmController,
  __testUtils: {
    IPC,
    PRODUCT_PARTITION,
    SETUP_PARTITION,
    googleCoopHeaderOverride,
    isFederatedLoginUrl,
    isFederatedLoginUrlForProvider,
    validateRuntimeUrl,
  },
};
