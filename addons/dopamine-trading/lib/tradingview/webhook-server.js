'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const { SignalValidationError, normalizeSignalPayload } = require('./signal-adapter');

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8790;
const MAX_BODY_BYTES = 32 * 1024;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function suppliedSecret(request, url) {
  const authorization = String(request.headers.authorization || '');
  if (/^Bearer\s+/i.test(authorization)) return authorization.replace(/^Bearer\s+/i, '').trim();
  return String(request.headers['x-webhook-secret'] || url.searchParams.get('secret') || '');
}

function sendJson(response, status, body) {
  const data = `${JSON.stringify(body)}\n`;
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(data);
}

function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let exceeded = false;
    const chunks = [];
    request.on('data', (chunk) => {
      if (exceeded) return;
      size += chunk.length;
      if (size > maxBytes) {
        exceeded = true;
        const error = new Error('request body exceeds 32 KiB');
        error.statusCode = 413;
        reject(error);
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (exceeded) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        const error = new Error('request body must be valid JSON');
        error.statusCode = 400;
        reject(error);
      }
    });
    request.on('error', reject);
  });
}

function createTradingViewWebhookServer(options = {}) {
  const host = String(options.host || DEFAULT_HOST);
  const port = options.port === undefined ? DEFAULT_PORT : Number(options.port);
  const secret = String(options.secret || '');
  const onSignal = options.onSignal;
  const onError = typeof options.onError === 'function' ? options.onError : () => {};

  if (!LOOPBACK_HOSTS.has(host)) throw new Error('TradingView webhook must bind to loopback; expose it only through an HTTPS reverse proxy');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('TradingView webhook port is invalid');
  if (Buffer.byteLength(secret) < 24) throw new Error('TradingView webhook secret must contain at least 24 bytes');
  if (typeof onSignal !== 'function') throw new Error('TradingView webhook onSignal callback is required');

  const server = http.createServer(async (request, response) => {
    const authority = host.includes(':') ? `[${host}]` : host;
    const url = new URL(request.url || '/', `http://${authority}:${port}`);
    if (request.method === 'GET' && url.pathname === '/health/tradingview') {
      sendJson(response, 200, { ok: true, service: 'tradingview-webhook' });
      return;
    }
    if (request.method !== 'POST' || url.pathname !== '/webhook') {
      sendJson(response, 404, { error: 'not_found' });
      return;
    }
    if (!safeEqual(suppliedSecret(request, url), secret)) {
      sendJson(response, 401, { error: 'unauthorized' });
      return;
    }

    try {
      const payload = await readJsonBody(request, options.maxBodyBytes || MAX_BODY_BYTES);
      const signal = normalizeSignalPayload(payload);
      sendJson(response, 202, { ok: true, accepted: true, id: signal.id });
      Promise.resolve()
        .then(() => onSignal(signal))
        .catch((error) => onError(error));
    } catch (error) {
      const status = Number(error.statusCode || (error instanceof SignalValidationError ? 400 : 500));
      sendJson(response, status, {
        error: error.code || (status === 500 ? 'internal_error' : 'invalid_request'),
        message: status === 500 ? 'webhook processing failed' : error.message,
      });
      if (status === 500) onError(error);
    }
  });

  server.on('clientError', (_error, socket) => socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'));
  return { server, host, port };
}

function listenTradingViewWebhook(options = {}) {
  const instance = createTradingViewWebhookServer(options);
  return new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    instance.server.once('error', onError);
    instance.server.listen(instance.port, instance.host, () => {
      instance.server.off('error', onError);
      const address = instance.server.address();
      resolve({ ...instance, port: Number(address?.port || instance.port) });
    });
  });
}

module.exports = {
  DEFAULT_HOST,
  DEFAULT_PORT,
  MAX_BODY_BYTES,
  createTradingViewWebhookServer,
  listenTradingViewWebhook,
  safeEqual,
};
