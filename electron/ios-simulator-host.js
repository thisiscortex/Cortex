'use strict';

const crypto = require('crypto');
const http = require('http');

const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 32 * 1024;
const CAPABILITY_TTL_MS = 2 * 60 * 60_000;
const BUILD_APPROVAL_TTL_MS = 60_000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,512}$/;
const TURN_PATTERN = /^[A-Za-z0-9._:-]{1,512}$/;
const MAX_WORKSPACE_CHARS = 4096;

function tokensEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function tokenDigest(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function json(response, status, body) {
  const bytes = Buffer.from(JSON.stringify(body));
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(bytes.length),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(bytes);
}

async function readJson(request, namespace = 'ios_simulator') {
  if (!/^application\/json(?:;|$)/i.test(String(request.headers['content-type'] || ''))) {
    throw Object.assign(new Error('JSON required.'), { status: 415, code: `${namespace}_content_type` });
  }
  const declared = Number(request.headers['content-length'] || 0);
  if (declared > MAX_BODY_BYTES) throw Object.assign(new Error('Request too large.'), { status: 413, code: `${namespace}_body_too_large` });
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('Request too large.'), { status: 413, code: `${namespace}_body_too_large` });
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('object required');
    return value;
  } catch {
    throw Object.assign(new Error('Invalid JSON.'), { status: 400, code: `${namespace}_invalid_json` });
  }
}

function exactKeys(value, required) {
  const keys = Object.keys(value).sort();
  return keys.length === required.length && keys.every((key, index) => key === [...required].sort()[index]);
}

function bearer(request) {
  const value = String(request.headers.authorization || '');
  return value.startsWith('Bearer ') ? value.slice(7) : '';
}

function createIosSimulatorHost({
  launchToken = crypto.randomBytes(32).toString('base64url'),
  preferredPort = 0,
  attachmentAuthority,
  performAction,
  now = Date.now,
  namespace = 'ios_simulator',
} = {}) {
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(namespace)) throw new Error('Invalid simulator host namespace.');
  const code = (suffix) => `${namespace}_${suffix}`;
  if (!TOKEN_PATTERN.test(launchToken)) throw new Error('Invalid iOS Simulator host launch token.');
  if (typeof attachmentAuthority !== 'function' || typeof performAction !== 'function') {
    throw new Error('iOS Simulator host requires attachment and action owners.');
  }
  const capabilities = new Map();
  let server = null;
  let origin = null;

  function revokeDigest(digest) {
    const capability = capabilities.get(digest);
    if (!capability) return;
    capabilities.delete(digest);
    capability.abortController.abort();
  }

  function revokeOwner(owner) {
    for (const [digest, capability] of capabilities) {
      if (capability.owner === owner) revokeDigest(digest);
    }
  }

  function revokeToken(token) {
    if (TOKEN_PATTERN.test(token || '')) revokeDigest(tokenDigest(token));
  }

  function capabilityFor(request) {
    const token = bearer(request);
    if (!TOKEN_PATTERN.test(token)) return null;
    const capability = capabilities.get(tokenDigest(token));
    if (!capability || capability.expiresAt <= now()) {
      if (capability) revokeDigest(tokenDigest(token));
      return null;
    }
    const authority = attachmentAuthority(capability.owner);
    if (!authority || authority.generation !== capability.generation) {
      revokeDigest(tokenDigest(token));
      return null;
    }
    return capability;
  }

  async function handle(request, response) {
    if (request.socket.remoteAddress !== HOST || request.headers.origin) {
      json(response, 403, { error: 'Forbidden.', code: code('forbidden') });
      return;
    }
    try {
      const url = new URL(request.url || '/', origin || `http://${HOST}`);
      if (url.search) {
        json(response, 404, { error: 'Not found.', code: code('not_found') });
        return;
      }
      if (request.method !== 'POST') {
        json(response, 405, { error: 'Method not allowed.', code: code('method') });
        return;
      }
      if (url.pathname === '/v1/capability') {
        if (!tokensEqual(bearer(request), launchToken)) {
          json(response, 403, { error: 'Forbidden.', code: code('forbidden') });
          return;
        }
        const body = await readJson(request, namespace);
        if (!exactKeys(body, ['mutations', 'owner', 'turnId', 'workspaceRoot'])
          || typeof body.owner !== 'string' || !TURN_PATTERN.test(body.turnId || '')
          || typeof body.mutations !== 'boolean'
          || typeof body.workspaceRoot !== 'string' || body.workspaceRoot.length > MAX_WORKSPACE_CHARS
          || (body.workspaceRoot && !body.workspaceRoot.startsWith('/'))) {
          json(response, 400, { error: 'Invalid capability request.', code: code('invalid_request') });
          return;
        }
        const authority = attachmentAuthority(body.owner);
        if (!authority || !body.owner.startsWith('session:')) {
          json(response, 200, { available: false });
          return;
        }
        revokeOwner(body.owner);
        const token = crypto.randomBytes(32).toString('base64url');
        const expiresAt = now() + CAPABILITY_TTL_MS;
        capabilities.set(tokenDigest(token), {
          owner: body.owner,
          turnId: body.turnId,
          generation: authority.generation,
          mutations: body.mutations && Boolean(body.workspaceRoot),
          workspaceRoot: body.workspaceRoot,
          expiresAt,
          buildApprovalExpiresAt: 0,
          abortController: new AbortController(),
        });
        json(response, 200, { available: true, token, expiresAt, mutations: body.mutations && Boolean(body.workspaceRoot) });
        return;
      }
      if (url.pathname === '/v1/revoke') {
        if (!tokensEqual(bearer(request), launchToken)) {
          json(response, 403, { error: 'Forbidden.', code: code('forbidden') });
          return;
        }
        const body = await readJson(request, namespace);
        if (!exactKeys(body, ['token']) || !TOKEN_PATTERN.test(body.token || '')) {
          json(response, 400, { error: 'Invalid revoke request.', code: code('invalid_request') });
          return;
        }
        revokeToken(body.token);
        json(response, 200, { ok: true });
        return;
      }
      if (url.pathname === '/v1/approve-build') {
        if (!tokensEqual(bearer(request), launchToken)) {
          json(response, 403, { error: 'Forbidden.', code: code('forbidden') });
          return;
        }
        const body = await readJson(request, namespace);
        if (!exactKeys(body, ['token', 'turnId', 'workspaceRoot']) || !TOKEN_PATTERN.test(body.token || '')
          || !TURN_PATTERN.test(body.turnId || '') || typeof body.workspaceRoot !== 'string'
          || !body.workspaceRoot.startsWith('/') || body.workspaceRoot.length > MAX_WORKSPACE_CHARS) {
          json(response, 400, { error: 'Invalid build approval.', code: code('invalid_request') });
          return;
        }
        const capability = capabilities.get(tokenDigest(body.token));
        const authority = capability ? attachmentAuthority(capability.owner) : null;
        if (!capability || capability.expiresAt <= now() || capability.turnId !== body.turnId
          || capability.workspaceRoot !== body.workspaceRoot || capability.mutations !== true
          || !authority || authority.generation !== capability.generation) {
          json(response, 403, { error: 'Simulator capability is invalid or cannot build.', code: code('capability_invalid') });
          return;
        }
        capability.buildApprovalExpiresAt = now() + BUILD_APPROVAL_TTL_MS;
        json(response, 200, { ok: true });
        return;
      }
      if (url.pathname === '/v1/action') {
        const capability = capabilityFor(request);
        if (!capability) {
          json(response, 403, { error: 'Simulator capability is invalid or expired.', code: code('capability_invalid') });
          return;
        }
        const body = await readJson(request, namespace);
        if (!exactKeys(body, ['action', 'args']) || typeof body.action !== 'string'
          || !body.args || typeof body.args !== 'object' || Array.isArray(body.args)) {
          json(response, 400, { error: 'Invalid simulator action.', code: code('invalid_action') });
          return;
        }
        if (body.action === 'build_start') {
          if (capability.mutations !== true || capability.buildApprovalExpiresAt <= now()) {
            json(response, 403, { error: 'Simulator build approval is missing or expired.', code: code('build_approval_required') });
            return;
          }
          capability.buildApprovalExpiresAt = 0;
        }
        const { abortController, ...authority } = capability;
        const result = await performAction({ ...authority, signal: abortController.signal }, body.action, body.args);
        json(response, 200, { ok: true, result });
        return;
      }
      json(response, 404, { error: 'Not found.', code: code('not_found') });
    } catch (error) {
      json(response, Number(error?.status) || 500, {
        error: Number(error?.status) && error.message ? error.message : 'The iOS Simulator host request failed.',
        code: typeof error?.code === 'string' ? error.code : code('host_failed'),
      });
    }
  }

  async function start() {
    if (origin) return origin;
    server = http.createServer((request, response) => { void handle(request, response); });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(preferredPort, HOST, () => {
        server.off('error', reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('The iOS Simulator host did not bind TCP.');
    origin = `http://${HOST}:${address.port}`;
    return origin;
  }

  async function stop() {
    for (const digest of [...capabilities.keys()]) revokeDigest(digest);
    const active = server;
    server = null;
    origin = null;
    if (!active) return;
    await new Promise((resolve) => active.close(() => resolve()));
  }

  return {
    start,
    stop,
    origin: () => origin,
    launchToken: () => launchToken,
    revokeOwner,
    capabilityCount: () => capabilities.size,
  };
}

module.exports = { createIosSimulatorHost };
