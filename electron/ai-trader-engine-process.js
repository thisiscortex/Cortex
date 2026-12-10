const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL, fileURLToPath } = require('url');
const { webcrypto } = require('crypto');

const port = process.parentPort;
if (!port) throw new Error('AI Trader engine must run as an Electron utility process.');

const runtimePath = path.resolve(String(process.argv[2] || ''));
const bridgePath = path.resolve(String(process.argv[3] || ''));
const backgroundPath = path.join(runtimePath, 'js', 'background.js');
const pendingHostRequests = new Map();
const runtimeListeners = new Set();
const runtimeStartupListeners = new Set();
const runtimeInstalledListeners = new Set();
const storageListeners = new Set();
const alarmListeners = new Set();
const alarmTimers = new Map();
const notificationListeners = {
  button: new Set(),
  click: new Set(),
  close: new Set(),
};
const tabs = new Map();
let tabSequence = 20_000;
let offscreenCreated = false;
const vmDynamicImportLoader = vm.constants?.USE_MAIN_CONTEXT_DEFAULT_LOADER;

if (!vmDynamicImportLoader) {
  throw new Error('AI Trader engine requires Node VM dynamic import loader support.');
}

function runExtensionScript(source, filename) {
  vm.runInThisContext(source, {
    filename,
    importModuleDynamically: vmDynamicImportLoader,
  });
}

function messageData(value) {
  return value && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, 'data') ? value.data : value;
}

function publicError(error) {
  return String(error?.message || error || 'AI Trader engine failed')
    .replace(/((?:api|secret|token|password|credential|private)[-_ ]?(?:key)?\s*[:=]\s*)\S+/gi, '$1[redacted]')
    .replace(/\b(?:0x)?[0-9a-fA-F]{64}\b/g, '[redacted-private-key]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 2000);
}

function hostRequest(method, payload = {}, timeoutMs = 420_000) {
  const id = `host_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingHostRequests.delete(id);
      reject(new Error(`AI Trader Electron host operation timed out: ${method}`));
    }, timeoutMs);
    timer.unref?.();
    pendingHostRequests.set(id, { resolve, reject, timer });
    port.postMessage({ type: 'host-request', id, method, payload });
  });
}

function extensionEvent(listeners) {
  return {
    addListener(listener) { if (typeof listener === 'function') listeners.add(listener); },
    removeListener(listener) { listeners.delete(listener); },
    hasListener(listener) { return listeners.has(listener); },
    hasListeners() { return listeners.size > 0; },
  };
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

async function storageGet(area, selector) {
  return hostRequest('storage', { area, operation: 'get', ...(selector === undefined ? {} : { value: selector }) }, 30_000);
}

async function emitStorageMutation(area, before, after) {
  const changes = {};
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const key of keys) {
    const oldValue = before?.[key];
    const newValue = after?.[key];
    if (JSON.stringify(oldValue) === JSON.stringify(newValue)) continue;
    changes[key] = {
      ...(oldValue === undefined ? {} : { oldValue: clone(oldValue) }),
      ...(newValue === undefined ? {} : { newValue: clone(newValue) }),
    };
  }
  if (!Object.keys(changes).length) return;
  for (const listener of [...storageListeners]) {
    try { listener(changes, area); } catch {}
  }
}

// The Electron native runtime is the only owner of the Hyperliquid socket and
// of the `socketState` flag the reviewed status indicator renders. Reviewed
// bundle code still tries to publish it from its own socket manager; dropping
// those writes here keeps a single writer even if that manager is revived.
const HOST_OWNED_STORAGE_KEYS = new Set(['socketState']);

function withoutHostOwnedKeys(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const keys = Object.keys(value).filter((key) => HOST_OWNED_STORAGE_KEYS.has(key));
  if (!keys.length) return value;
  const filtered = { ...value };
  for (const key of keys) delete filtered[key];
  return filtered;
}

function storageArea(area) {
  return {
    async get(selector) { return storageGet(area, selector); },
    async set(input) {
      const value = area === 'local' ? withoutHostOwnedKeys(input) : input;
      const keys = Object.keys(value || {});
      if (!keys.length) return;
      const before = await storageGet(area, keys);
      await hostRequest('storage', { area, operation: 'set', value }, 30_000);
      const after = await storageGet(area, keys);
      await emitStorageMutation(area, before, after);
    },
    async remove(value) {
      const keys = Array.isArray(value) ? value : [value];
      const before = await storageGet(area, keys);
      await hostRequest('storage', { area, operation: 'remove', value }, 30_000);
      await emitStorageMutation(area, before, {});
    },
    async clear() {
      const before = await storageGet(area, null);
      const keys = Object.keys(before || {});
      if (keys.length) await hostRequest('storage', { area, operation: 'remove', value: keys }, 30_000);
      await emitStorageMutation(area, before, {});
    },
    async getBytesInUse(selector) {
      const values = await storageGet(area, selector);
      return Buffer.byteLength(JSON.stringify(values || {}));
    },
  };
}

async function dispatchRuntimeMessage(message, sender = {}) {
  return new Promise((resolve) => {
    let settled = false;
    let asynchronous = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    for (const listener of [...runtimeListeners]) {
      try {
        const returned = listener(message, sender, finish);
        if (returned === true) asynchronous = true;
        else if (returned && typeof returned.then === 'function') {
          asynchronous = true;
          void returned.then(finish, () => finish(undefined));
        } else if (returned !== undefined && returned !== false) finish(returned);
      } catch {}
    }
    if (!asynchronous && !settled) finish(undefined);
    if (asynchronous) {
      const timer = setTimeout(() => finish(undefined), 420_000);
      timer.unref?.();
    }
  });
}

function parseSymbolFromUrl(value) {
  try {
    const raw = new URL(String(value)).searchParams.get('symbol') || '';
    const compact = raw.split(':').at(-1).toUpperCase();
    if (compact === 'BTCUSDC') return 'BTC/USDC:USDC';
    const match = compact.match(/^([A-Z0-9._-]+)(USDT|USDC)$/);
    return match ? `${match[1]}/${match[2]}:${match[2]}` : null;
  } catch {
    return null;
  }
}

function createChromeShim() {
  const runtime = {
    id: 'cortex-ai-trader-electron-engine',
    lastError: null,
    getURL(value = '') { return pathToFileURL(path.join(runtimePath, String(value))).toString(); },
    onMessage: extensionEvent(runtimeListeners),
    onStartup: extensionEvent(runtimeStartupListeners),
    onInstalled: extensionEvent(runtimeInstalledListeners),
    sendMessage(...args) {
      const callback = typeof args.at(-1) === 'function' ? args.pop() : null;
      const message = args.length > 1 && typeof args[0] === 'string' ? args[1] : args[0];
      const request = dispatchRuntimeMessage(message, {});
      if (callback) { void request.then(callback); return undefined; }
      return request;
    },
  };

  return {
    runtime,
    storage: { local: storageArea('local'), session: storageArea('session'), onChanged: extensionEvent(storageListeners) },
    alarms: {
      create(name, details = {}) {
        const alarmName = String(name || '');
        const previous = alarmTimers.get(alarmName);
        if (previous) clearTimeout(previous.timer);
        const periodMs = Number(details.periodInMinutes) > 0 ? Number(details.periodInMinutes) * 60_000 : 0;
        const delayMs = Number(details.when) > Date.now()
          ? Number(details.when) - Date.now()
          : Number(details.delayInMinutes) > 0
            ? Number(details.delayInMinutes) * 60_000
            : periodMs || 0;
        const fire = () => {
          const alarm = { name: alarmName, scheduledTime: Date.now(), ...(periodMs ? { periodInMinutes: periodMs / 60_000 } : {}) };
          for (const listener of [...alarmListeners]) { try { listener(alarm); } catch {} }
          if (periodMs && alarmTimers.has(alarmName)) {
            const timer = setTimeout(fire, periodMs);
            timer.unref?.();
            alarmTimers.set(alarmName, { timer, alarm });
          } else alarmTimers.delete(alarmName);
        };
        const timer = setTimeout(fire, Math.max(0, delayMs));
        timer.unref?.();
        alarmTimers.set(alarmName, { timer, alarm: { name: alarmName, scheduledTime: Date.now() + Math.max(0, delayMs) } });
      },
      async clear(name) {
        const row = alarmTimers.get(String(name || ''));
        if (!row) return false;
        clearTimeout(row.timer);
        alarmTimers.delete(String(name || ''));
        return true;
      },
      async getAll() { return [...alarmTimers.values()].map((row) => row.alarm); },
      onAlarm: extensionEvent(alarmListeners),
    },
    tabs: {
      async create(properties = {}) {
        const id = ++tabSequence;
        const tab = { id, url: String(properties.url || ''), active: properties.active === true, status: 'complete', symbol: parseSymbolFromUrl(properties.url) };
        tabs.set(id, tab);
        return clone(tab);
      },
      async get(id) { if (!tabs.has(Number(id))) return { id: Number(id), status: 'complete' }; return clone(tabs.get(Number(id))); },
      async update(id, patch = {}) {
        const tab = { ...(tabs.get(Number(id)) || { id: Number(id), status: 'complete' }), ...patch };
        tabs.set(Number(id), tab);
        return clone(tab);
      },
      async remove(id) { tabs.delete(Number(id)); },
      async sendMessage(id, message) { return dispatchRuntimeMessage(message, { tab: await this.get(id) }); },
      async captureTab(id) {
        const stored = await storageGet('local', ['cortexTradingViewSymbolsByTab', 'openingTabIds']);
        let symbol = stored.cortexTradingViewSymbolsByTab?.[String(id)] || tabs.get(Number(id))?.symbol || null;
        if (!symbol) symbol = Object.entries(stored.openingTabIds || {}).find(([, value]) => String(value) === String(id))?.[0] || null;
        if (!symbol) throw new Error('TradingView chart mapping is unavailable.');
        const result = await hostRequest('captureCharts', { symbols: [symbol], includeBtc: false }, 120_000);
        const capture = result?.captures?.[0];
        if (!capture?.data) throw new Error(`TradingView returned no screenshot for ${symbol}.`);
        return `data:image/jpeg;base64,${capture.data}`;
      },
    },
    scripting: {
      async executeScript(details = {}) {
        if (typeof details.func === 'function' && String(details.func).includes('HEALTH_CHECK_CHART_REPORT')) {
          queueMicrotask(() => { void dispatchRuntimeMessage({ type: 'HEALTH_CHECK_CHART_REPORT', payload: { date: new Date() } }, {}); });
        }
        return [{ result: null }];
      },
    },
    offscreen: {
      async hasDocument() { return offscreenCreated; },
      async createDocument() { offscreenCreated = true; },
      async closeDocument() { offscreenCreated = false; },
    },
    tabCapture: {
      getMediaStreamId(_options, callback) { callback?.('cortex-tradingview-mcp'); },
    },
    notifications: {
      async create(id, options = {}) { return hostRequest('notification', { id: String(id || ''), options }, 15_000); },
      async clear() { return true; },
      onButtonClicked: extensionEvent(notificationListeners.button),
      onClicked: extensionEvent(notificationListeners.click),
      onClosed: extensionEvent(notificationListeners.close),
    },
  };
}

globalThis.self = globalThis;
globalThis.location = pathToFileURL(backgroundPath).toString();
globalThis.crypto ||= webcrypto;
globalThis.chrome = createChromeShim();
globalThis.importScripts = (...urls) => {
  for (const raw of urls) {
    const file = String(raw).startsWith('file:') ? fileURLToPath(raw) : path.resolve(path.dirname(backgroundPath), String(raw));
    runExtensionScript(fs.readFileSync(file, 'utf8'), file);
  }
};
globalThis.__cortexAiTraderElectron = {
  openCharts: (payload) => hostRequest('openCharts', payload, 120_000),
  captureCharts: (payload) => hostRequest('captureCharts', payload, 180_000),
  writeScreenshot: (payload) => hostRequest('writeScreenshot', payload, 30_000),
  deleteScreenshots: (payload) => hostRequest('deleteScreenshots', payload, 30_000),
  cleanupScreenshots: (payload) => hostRequest('cleanupScreenshots', payload, 30_000),
  appendOrderFailureLog: (payload) => hostRequest('appendOrderFailureLog', payload, 30_000),
  legacyInference: (payload) => hostRequest('legacyInference', payload, 420_000),
  hyperliquidExecutionState: (payload) => hostRequest('hyperliquidExecutionState', payload, 45_000),
  hyperliquidOrderReadback: (payload) => hostRequest('hyperliquidOrderReadback', payload, 60_000),
};

function loadEngine() {
  const manifest = JSON.parse(fs.readFileSync(path.join(runtimePath, 'manifest.json'), 'utf8'));
  if (manifest?.version !== '1.0.148') throw new Error('AI Trader engine version is not approved.');
  const source = fs.readFileSync(backgroundPath, 'utf8');
  const bridge = fs.readFileSync(bridgePath, 'utf8').trim();
  const anchor = 'let Nd=null;const Bd={';
  const schedulerFailureAnchor = '}catch(e){(0,sd.E)(`background:utils:processSingleJob:${t.symbol}`,String(e)),mr.w.playSoundFailed().then().catch(),f&&(await Yn.updateJobStatus(f,u),await Yn.markJobAsDone(f))}}';
  const schedulerFailurePatch = '}catch(e){await globalThis.__cortexAiTrader.recordSchedulerFailure(t,e),(0,sd.E)(`background:utils:processSingleJob:${t.symbol}`,String(e)),mr.w.playSoundFailed().then().catch(),f&&(await Yn.updateJobStatus(f,u),await Yn.markJobAsDone(f))}}';
  const schedulerProcessingAnchor = 'if(await Yn.isProcessing())return;await Yn.updateGlobalNextRunAt(t),await Yn.setPendingStatusForReadyJobs(),await Yn.preStartWithCronJob()';
  const schedulerProcessingPatch = 'if(await Yn.isProcessing())return await Yn.updateGlobalNextRunAt(t);await Yn.updateGlobalNextRunAt(t),await Yn.setPendingStatusForReadyJobs(),await Yn.preStartWithCronJob()';
  if (!source.includes(anchor) || source.split(schedulerFailureAnchor).length - 1 !== 1
    || source.split(schedulerProcessingAnchor).length - 1 !== 1
    || !bridge.includes('CORTEX_AI_TRADER_BRIDGE_START')) {
    throw new Error('AI Trader engine bundle no longer matches its reviewed bridge anchors.');
  }
  const patched = source
    .replace(anchor, `let Nd=null;${bridge}\nconst Bd={`)
    .replace(schedulerFailureAnchor, schedulerFailurePatch)
    .replace(schedulerProcessingAnchor, schedulerProcessingPatch);
  runExtensionScript(patched, backgroundPath);
}

async function invoke(method, payload) {
  const bridge = globalThis.__cortexAiTrader;
  if (!bridge || typeof bridge[method] !== 'function') throw new Error(`Unknown AI Trader engine operation: ${method}`);
  return bridge[method](payload || {});
}

port.on('message', (raw) => {
  const message = messageData(raw);
  if (!message || typeof message !== 'object') return;
  if (message.type === 'host-result') {
    const pending = pendingHostRequests.get(message.id);
    if (!pending) return;
    pendingHostRequests.delete(message.id);
    clearTimeout(pending.timer);
    if (message.ok) pending.resolve(message.result);
    else pending.reject(new Error(String(message.error || 'AI Trader Electron host operation failed')));
    return;
  }
  if (message.type !== 'invoke') return;
  void invoke(String(message.method || ''), message.payload).then(
    (result) => port.postMessage({ type: 'invoke-result', id: message.id, ok: true, result }),
    (error) => port.postMessage({ type: 'invoke-result', id: message.id, ok: false, error: publicError(error) }),
  );
});

void Promise.resolve().then(async () => {
  loadEngine();
  const ready = await invoke('engineReady', {});
  for (const listener of [...runtimeStartupListeners]) { try { listener(); } catch {} }
  port.postMessage({ type: 'engine-ready', ready });
}).catch((error) => {
  port.postMessage({ type: 'engine-failed', error: publicError(error) });
  setTimeout(() => process.exit(1), 10).unref?.();
});
