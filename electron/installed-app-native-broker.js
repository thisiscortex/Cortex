'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const TOKEN = /^[a-f0-9]{64}$/;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const METHODS = new Set(['storage.get', 'storage.set', 'storage.delete', 'storage.keys', 'storage.info', 'storage.transaction', 'llm.invoke', 'app.info', 'app.openCortex']);

function failure(message, code = 'INSTALLED_APP_NATIVE_BROKER_INVALID') {
  return Object.assign(new Error(message), { code });
}

function tokenMatches(expected, supplied) {
  const left = Buffer.from(expected || '', 'utf8');
  const right = Buffer.from(supplied || '', 'utf8');
  return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

function exactObject(value, keys) {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every((key) => keys.includes(key));
}

function endpointFor({ productId, root, appId, platform, tempRoot }) {
  const namespace = crypto.createHash('sha256').update(`${productId}\0${root}`).digest('hex').slice(0, 12);
  if (platform === 'win32') return path.join('\\\\.\\pipe', `cortex-miniapp-${namespace}-${appId}`);
  const candidate = path.join(tempRoot, `cortex-miniapp-${namespace}-${appId}.sock`);
  if (Buffer.byteLength(candidate) <= 96) return candidate;
  const compact = crypto.createHash('sha256').update(candidate).digest('hex').slice(0, 24);
  return path.join('/tmp', `cortex-miniapp-${compact}-${appId.slice(0, 8)}.sock`);
}

function createInstalledAppNativeBroker({
  root,
  productId,
  portableStorage,
  hostRequest,
  readApp,
  openCortex,
  platform = process.platform,
  tempRoot = os.tmpdir(),
}) {
  if (!path.isAbsolute(root || '') || typeof productId !== 'string' || !productId
    || !portableStorage?.handle || typeof hostRequest !== 'function' || typeof readApp !== 'function' || typeof openCortex !== 'function') {
    throw failure('Native broker configuration is invalid.');
  }
  const brokers = new Map();

  async function close(appId) {
    const current = brokers.get(appId);
    if (!current) return false;
    brokers.delete(appId);
    await new Promise((resolve) => {
      current.server.close(() => resolve());
      current.server.closeAllConnections?.();
    });
    if (platform !== 'win32') {
      try { fs.unlinkSync(current.endpoint); } catch { /* already gone */ }
    }
    return true;
  }

  async function dispatch(binding, method, params) {
    const app = readApp(binding.appId);
    if (!app) throw failure('This app is no longer installed.', 'installed_app_not_found');
    const runtimeMatches = app.runtime?.kind === 'electron' && app.runtime.sourceHash === binding.sourceHash && app.runtime.artifactHash === binding.artifactHash;
    if (!runtimeMatches && !(binding.allowPendingStorage && method.startsWith('storage.'))) {
      throw failure('The native runtime record is not ready for this exact app build.', 'installed_app_native_runtime_mismatch');
    }
    if (method.startsWith('storage.')) {
      const action = method.slice('storage.'.length);
      const fields = action === 'set' ? ['key', 'value']
        : action === 'get' || action === 'delete' ? ['key']
          : action === 'keys' ? ['prefix'] : action === 'transaction' ? ['transaction'] : [];
      if (!exactObject(params, fields)) throw failure('Portable storage request is invalid.', 'invalid_request');
      if (action === 'transaction') return portableStorage.handle(binding.appId, { action, transaction: params.transaction });
      return portableStorage.handle(binding.appId, { action, ...params });
    }
    if (method === 'llm.invoke') return hostRequest(`/api/installed-apps/${encodeURIComponent(binding.appId)}/llm`, { method: 'POST', body: params });
    if (method === 'app.info') {
      if (!exactObject(params, [])) throw failure('App info request is invalid.', 'invalid_request');
      return {
        id: app.id, title: app.title, provider: 'cortex', inference: 'ag-ui', runtime: 'electron',
        permissionLevel: app.grant.level, portableStorageVersion: 1,
        sourceHash: binding.sourceHash, artifactHash: binding.artifactHash,
      };
    }
    if (method === 'app.openCortex') {
      if (!exactObject(params, [])) throw failure('Open Cortex request is invalid.', 'invalid_request');
      await openCortex();
      return { opened: true };
    }
    throw failure('That native broker method is unavailable.', 'unknown_method');
  }

  async function readBody(request) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) throw failure('The native broker request is too large.', 'body_too_large');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  async function environment(input) {
    if (!input || !ID.test(input.appId || '') || !HASH.test(input.sourceHash || '') || !HASH.test(input.artifactHash || '')) {
      throw failure('Native broker binding is invalid.');
    }
    const allowPendingStorage = input.allowPendingStorage === true;
    const existing = brokers.get(input.appId);
    if (existing && existing.sourceHash === input.sourceHash && existing.artifactHash === input.artifactHash && existing.server.listening) return existing.env;
    await close(input.appId);
    const endpoint = endpointFor({ productId, root, appId: input.appId, platform, tempRoot });
    if (platform !== 'win32') {
      const stat = fs.lstatSync(endpoint, { throwIfNoEntry: false });
      if (stat && !stat.isSocket()) throw failure('Native broker endpoint is occupied by an unsafe filesystem entry.');
      if (stat) fs.unlinkSync(endpoint);
    }
    const binding = {
      appId: input.appId,
      sourceHash: input.sourceHash,
      artifactHash: input.artifactHash,
      allowPendingStorage,
      token: crypto.randomBytes(32).toString('hex'),
    };
    const server = http.createServer((request, response) => {
      const send = (status, body) => {
        const payload = JSON.stringify(body);
        response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(payload) });
        response.end(payload);
      };
      void (async () => {
        if (request.method !== 'POST' || (request.url || '').split('?')[0] !== '/v1/call') return send(404, { ok: false, error: { code: 'not_found', message: 'Unknown native broker endpoint.' } });
        const supplied = request.headers['x-cortex-miniapp-token'];
        if (typeof supplied !== 'string' || !TOKEN.test(supplied) || !tokenMatches(binding.token, supplied)) return send(401, { ok: false, error: { code: 'unauthorized', message: 'A valid native app capability is required.' } });
        let body;
        try { body = JSON.parse(await readBody(request)); }
        catch (error) { return send(error?.code === 'body_too_large' ? 413 : 400, { ok: false, error: { code: error?.code || 'invalid_json', message: error?.message || 'The request is invalid.' } }); }
        if (!exactObject(body, ['method', 'params']) || !METHODS.has(body.method)
          || !body.params || typeof body.params !== 'object' || Array.isArray(body.params)) {
          return send(400, { ok: false, error: { code: 'invalid_request', message: 'The native broker request is invalid.' } });
        }
        try { return send(200, { ok: true, result: await dispatch(binding, body.method, body.params) }); }
        catch (error) {
          const code = typeof error?.code === 'string' ? error.code : 'host_error';
          const status = code === 'installed_app_not_found' ? 404 : code === 'installed_app_native_runtime_mismatch' ? 409 : 500;
          return send(status, { ok: false, error: { code, message: String(error?.message || 'The Cortex host could not complete that call.').slice(0, 500) } });
        }
      })();
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(endpoint, () => { server.removeListener('error', reject); resolve(); });
    });
    if (platform !== 'win32') try { fs.chmodSync(endpoint, 0o600); } catch { /* best effort */ }
    const env = Object.freeze({
      CORTEX_MINIAPP_BROKER_ENDPOINT: `${platform === 'win32' ? 'npipe' : 'unix'}:${endpoint}`,
      CORTEX_MINIAPP_BROKER_TOKEN: binding.token,
      CORTEX_MINIAPP_APP_ID: binding.appId,
      CORTEX_MINIAPP_SOURCE_HASH: binding.sourceHash,
      CORTEX_MINIAPP_ARTIFACT_HASH: binding.artifactHash,
    });
    brokers.set(input.appId, { ...binding, endpoint, env, server });
    return env;
  }

  /** Whether this Cortex session is serving the app, so a running copy can reach it. */
  const serves = (appId) => !!brokers.get(appId)?.server.listening;

  async function closeAll() { await Promise.all([...brokers.keys()].map((id) => close(id))); }
  return { close, closeAll, environment, serves, __testUtils: { endpointFor: (appId) => endpointFor({ productId, root, appId, platform, tempRoot }) } };
}

module.exports = { createInstalledAppNativeBroker, __testUtils: { endpointFor, tokenMatches } };
