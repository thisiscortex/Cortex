'use strict';

const http = require('node:http');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const path = require('node:path');

const ENGINE_KINDS = new Set(['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi']);
const MAX_BODY_BYTES = 16 * 1024;

function boundedIdentity(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 512
    && !/[\u0000-\u001f\u007f]/.test(value);
}

function normalizeTarget(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !ENGINE_KINDS.has(value.provider)) return null;
  if (value.draft === true) {
    if (Object.keys(value).some((key) => !['provider', 'draft', 'cwd', 'sidebarFolderId', 'surface'].includes(key))
      || value.surface !== 'workspace'
      || value.sidebarFolderId !== undefined && !boundedIdentity(value.sidebarFolderId)
      || value.cwd !== undefined && (typeof value.cwd !== 'string' || value.cwd.length > 4096
        || /[\u0000-\u001f\u007f]/.test(value.cwd) || !path.isAbsolute(value.cwd))) return null;
    return { provider: value.provider, draft: true, ...(value.cwd ? { cwd: value.cwd } : {}), ...(value.sidebarFolderId ? { sidebarFolderId: value.sidebarFolderId } : {}), surface: 'workspace' };
  }
  if (Object.keys(value).some((key) => !['provider', 'slug', 'sessionId', 'surface'].includes(key))
    || !boundedIdentity(value.slug) || !boundedIdentity(value.sessionId) || !['workspace', 'popup'].includes(value.surface)) return null;
  return { provider: value.provider, slug: value.slug, sessionId: value.sessionId, surface: value.surface };
}

function preferredPort(env) {
  try {
    const url = new URL(env.ELECTRON_SESSION_OPEN_URL || '');
    return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.pathname === '/'
      && !url.username && !url.password && !url.search && !url.hash ? Number(url.port) : 0;
  } catch { return 0; }
}

function createSessionOpenHost({ openWorkspace, openPopup, openDraft, sidebar, report = () => {}, env = process.env }) {
  if (typeof openWorkspace !== 'function' || typeof openPopup !== 'function' || typeof openDraft !== 'function') {
    throw new Error('Session open host requires workspace and popup owners.');
  }
  const inherited = env.ELECTRON_SESSION_OPEN_TOKEN || '';
  const token = /^[a-f0-9]{64}$/.test(inherited) ? inherited : randomBytes(32).toString('hex');
  let url = null;
  const server = http.createServer(async (request, response) => {
    const supplied = request.headers.authorization;
    const expected = `Bearer ${token}`;
    if (request.headers.origin || typeof supplied !== 'string'
      || Buffer.byteLength(supplied) !== Buffer.byteLength(expected)
      || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
      response.writeHead(403).end(); return;
    }
    response.setHeader('Cache-Control', 'no-store');
    if (request.method !== 'POST' || !['/open', '/sidebar'].includes(request.url)
      || request.headers['content-type'] !== 'application/json') {
      response.writeHead(404).end(); return;
    }
    let size = 0; const parts = [];
    try {
      for await (const part of request) {
        size += part.length;
        if (size > MAX_BODY_BYTES) { response.writeHead(413).end(); return; }
        parts.push(part);
      }
      const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
      if (request.url === '/sidebar') {
        if (typeof sidebar !== 'function') { response.writeHead(503).end(); return; }
        const result = await sidebar(body);
        response.setHeader('Content-Type', 'application/json');
        response.writeHead(200).end(JSON.stringify(result)); return;
      }
      const target = normalizeTarget(body);
      if (!target) { response.writeHead(400).end(); return; }
      const identity = target.draft === true
        ? { provider: target.provider, draft: true, ...(target.cwd ? { cwd: target.cwd } : {}), ...(target.sidebarFolderId ? { sidebarFolderId: target.sidebarFolderId } : {}) }
        : { provider: target.provider, slug: target.slug, sessionId: target.sessionId };
      if (target.draft === true) await openDraft(identity);
      else if (target.surface === 'popup') await openPopup(identity);
      else await openWorkspace(identity);
      response.setHeader('Content-Type', 'application/json');
      response.writeHead(202).end(JSON.stringify({ accepted: true, surface: target.surface, target: identity }));
    } catch (error) {
      report(error, { runtime: 'main', operation: 'ipc', surface: 'workspace' });
      response.setHeader('Content-Type', 'application/json');
      response.writeHead(503).end(JSON.stringify({ accepted: false, code: 'session_open_failed' }));
    }
  });
  server.headersTimeout = 5000; server.requestTimeout = 10000; server.keepAliveTimeout = 1000;
  const start = () => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(preferredPort(env), '127.0.0.1', () => {
      server.removeListener('error', reject); server.on('error', () => {});
      url = `http://127.0.0.1:${server.address().port}`;
      server.unref(); resolve({ url, token });
    });
  });
  return { start, get url() { return url; }, token, dispose: () => server.close() };
}

module.exports = { createSessionOpenHost, normalizeTarget };
