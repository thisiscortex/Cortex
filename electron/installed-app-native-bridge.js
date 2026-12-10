'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const IPC_CHANNEL = 'cortex-miniapp:bridge-call';
const METHODS = new Set(['storage.get', 'storage.set', 'storage.delete', 'storage.keys', 'storage.info', 'storage.transaction', 'llm.invoke', 'app.info', 'app.openCortex']);

class CortexNativeBridgeError extends Error {
  constructor(message, code = 'host_unavailable', status = 503) {
    super(message);
    this.name = 'CortexNativeBridgeError';
    this.code = code;
    this.status = status;
  }
}

function appDataDirectory() {
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support');
  if (process.platform === 'win32') return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
}

function localRuntime(runtimeDirectory = __dirname, appData = appDataDirectory()) {
  const marker = path.join(runtimeDirectory, 'runtime.json');
  const markerStat = fs.lstatSync(marker, { throwIfNoEntry: false });
  if (!markerStat) return null;
  if (!markerStat.isFile() || markerStat.isSymbolicLink() || markerStat.size < 2 || markerStat.size > 16 * 1024) {
    throw new CortexNativeBridgeError('The local app runtime descriptor is unsafe.', 'INSTALLED_APP_STORAGE_UNSAFE', 500);
  }
  let descriptor;
  try { descriptor = JSON.parse(fs.readFileSync(marker, 'utf8')); }
  catch { throw new CortexNativeBridgeError('The local app runtime descriptor is invalid.', 'INSTALLED_APP_STORAGE_CORRUPT', 500); }
  if (descriptor?.version !== 1 || !ID.test(descriptor.appId || '')
    || typeof descriptor.title !== 'string' || !descriptor.title.trim() || descriptor.title.length > 80
    || typeof descriptor.storageOwnerName !== 'string' || !descriptor.storageOwnerName.trim() || descriptor.storageOwnerName.length > 120
    || /[\\/\0\r\n]/.test(descriptor.storageOwnerName)) {
    throw new CortexNativeBridgeError('The local app runtime descriptor is invalid.', 'INSTALLED_APP_STORAGE_CORRUPT', 500);
  }
  const storageModule = path.join(runtimeDirectory, 'portable-storage.cjs');
  const storageStat = fs.lstatSync(storageModule, { throwIfNoEntry: false });
  if (!storageStat?.isFile() || storageStat.isSymbolicLink() || storageStat.size < 1 || storageStat.size > 512 * 1024) {
    throw new CortexNativeBridgeError('The local app storage runtime is unavailable.', 'INSTALLED_APP_STORAGE_UNAVAILABLE', 500);
  }
  const root = path.join(appData, descriptor.storageOwnerName, 'installed-apps');
  const { createInstalledAppPortableStorage } = require(storageModule);
  return Object.freeze({
    appId: descriptor.appId,
    title: descriptor.title,
    storage: createInstalledAppPortableStorage({ root }),
  });
}

function localInfo(local, hostAvailable) {
  return {
    id: local.appId,
    title: local.title,
    provider: 'cortex',
    inference: 'ag-ui',
    runtime: 'electron',
    portableStorageVersion: 1,
    hostAvailable,
  };
}

function localStorageCall(local, method, params) {
  const action = method.slice('storage.'.length);
  const fields = action === 'set' ? ['key', 'value']
    : action === 'get' || action === 'delete' ? ['key']
      : action === 'keys' ? ['prefix'] : action === 'transaction' ? ['transaction'] : [];
  if (!params || typeof params !== 'object' || Array.isArray(params)
    || Object.keys(params).some((key) => !fields.includes(key))) {
    throw new CortexNativeBridgeError('Portable storage request is invalid.', 'invalid_request', 400);
  }
  return local.storage.handle(local.appId, { action, ...(params || {}) });
}

function bridgeCall({ binding, local, timeoutMs }, method, params) {
  if (local && method.startsWith('storage.')) return Promise.resolve(localStorageCall(local, method, params));
  if (method === 'app.info' && local) {
    if (!binding) return Promise.resolve(localInfo(local, false));
    return request(binding, method, params, timeoutMs).catch(() => localInfo(local, false));
  }
  if (!binding) return Promise.reject(new CortexNativeBridgeError('Cortex is unavailable.', 'host_unavailable', 503));
  return request(binding, method, params, timeoutMs);
}

function connection(environment = process.env) {
  const endpoint = String(environment.CORTEX_MINIAPP_BROKER_ENDPOINT || '');
  const match = /^(unix|npipe):(.+)$/.exec(endpoint);
  const token = String(environment.CORTEX_MINIAPP_BROKER_TOKEN || '');
  const appId = String(environment.CORTEX_MINIAPP_APP_ID || '');
  const sourceHash = String(environment.CORTEX_MINIAPP_SOURCE_HASH || '');
  const artifactHash = String(environment.CORTEX_MINIAPP_ARTIFACT_HASH || '');
  if (!match || !/^[a-f0-9]{64}$/.test(token) || !ID.test(appId) || !HASH.test(sourceHash) || !HASH.test(artifactHash)) return null;
  return { socketPath: match[2], token, appId, sourceHash, artifactHash };
}

function request(binding, method, params, timeoutMs) {
  let payload;
  try { payload = JSON.stringify({ method, params: params ?? {} }); }
  catch { return Promise.reject(new CortexNativeBridgeError('The request must be JSON-serializable.', 'invalid_request', 400)); }
  return new Promise((resolve, reject) => {
    const call = http.request({
      socketPath: binding.socketPath,
      path: '/v1/call',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        'x-cortex-miniapp-token': binding.token,
      },
    }, (response) => {
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) response.destroy(new CortexNativeBridgeError('The host response is too large.', 'bad_response', 502));
        else chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
        catch { reject(new CortexNativeBridgeError('The host sent an unreadable response.', 'bad_response', response.statusCode || 502)); return; }
        if (body?.ok === true) { resolve(body.result); return; }
        reject(new CortexNativeBridgeError(
          body?.error?.message || 'The Cortex host refused the call.',
          body?.error?.code || 'host_error',
          response.statusCode || 500,
        ));
      });
    });
    call.setTimeout(timeoutMs, () => call.destroy(new CortexNativeBridgeError('The Cortex host did not respond in time.', 'timeout', 504)));
    call.on('error', (error) => reject(error instanceof CortexNativeBridgeError
      ? error : new CortexNativeBridgeError('Cortex is unavailable.', 'host_unavailable', 503)));
    call.end(payload);
  });
}

function connectNativeBridge(options = {}) {
  const binding = connection(options.environment || process.env);
  const local = localRuntime(options.runtimeDirectory || __dirname, options.appData || appDataDirectory());
  if (!binding && !local) return null;
  const timeoutMs = Number.isSafeInteger(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 185_000;
  const call = (method, params) => bridgeCall({ binding, local, timeoutMs }, method, params);
  const storage = {
    get: async (key) => { const result = await call('storage.get', { key }); return result?.exists ? result.value : undefined; },
    set: (key, value) => call('storage.set', { key, value }),
    delete: (key) => call('storage.delete', { key }),
    keys: async (prefix = '') => (await call('storage.keys', { prefix }))?.keys || [],
    info: () => call('storage.info', {}),
    transaction: async (callbackOrTransaction) => {
      if (typeof callbackOrTransaction !== 'function') return call('storage.transaction', { transaction: callbackOrTransaction });
      const info = await call('storage.info', {});
      const operations = [];
      const assertRevision = (revision) => {
        if (revision !== info.revision) throw new CortexNativeBridgeError('Portable storage changed during this transaction.', 'INSTALLED_APP_STORAGE_CONFLICT', 409);
      };
      const transaction = Object.freeze({
        get: async (key) => { const result = await call('storage.get', { key }); assertRevision(result.revision); return result.exists ? result.value : undefined; },
        keys: async (prefix = '') => { const result = await call('storage.keys', { prefix }); assertRevision(result.revision); return result.keys || []; },
        set: async (key, value) => { operations.push({ type: 'set', key, value }); },
        delete: async (key) => { operations.push({ type: 'delete', key }); },
      });
      const result = await callbackOrTransaction(transaction);
      const committed = await call('storage.transaction', { transaction: { expectedRevision: info.revision, operations } });
      return { ...committed, result };
    },
  };
  return Object.freeze({
    llm: Object.freeze({ invoke: (input) => call('llm.invoke', input) }),
    storage: Object.freeze(storage),
    app: Object.freeze({ info: () => call('app.info', {}) }),
    openCortex: () => call('app.openCortex', {}),
  });
}

function installNativeBridgeMain({ ipcMain, environment = process.env, timeoutMs = 185_000, runtimeDirectory = __dirname, appData } = {}) {
  const binding = connection(environment);
  const local = localRuntime(runtimeDirectory, appData || appDataDirectory());
  if ((!binding && !local) || !ipcMain?.handle || !ipcMain?.removeHandler) return null;
  ipcMain.removeHandler(IPC_CHANNEL);
  ipcMain.handle(IPC_CHANNEL, async (event, input) => {
    if (event?.senderFrame && event.sender?.mainFrame && event.senderFrame !== event.sender.mainFrame) {
      throw new CortexNativeBridgeError('Native bridge calls require the top frame.', 'forbidden', 403);
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some((key) => !['method', 'params'].includes(key))
      || !METHODS.has(input.method) || !input.params || typeof input.params !== 'object' || Array.isArray(input.params)) {
      throw new CortexNativeBridgeError('The native bridge call is invalid.', 'invalid_request', 400);
    }
    return bridgeCall({ binding, local, timeoutMs }, input.method, input.params);
  });
  return Object.freeze({
    appId: local?.appId || binding.appId,
    dispose() { ipcMain.removeHandler(IPC_CHANNEL); },
  });
}

module.exports = {
  CortexNativeBridgeError,
  IPC_CHANNEL,
  connectNativeBridge,
  installNativeBridgeMain,
  __testUtils: { appDataDirectory, connection, localRuntime, request },
};
