'use strict';

const http = require('node:http');
const crypto = require('node:crypto');

// Loopback bridge from the Next server to Electron main. `POST /open` opens
// (or focuses) the Web3Intelligence Earning Dashboard window; `POST /sign-in` does what the
// page's sign-in button does — hands a host-issued one-time start path to the
// system browser. It carries no credentials and cannot drive the page.
const SIGN_IN_PATH = /^\/api\/appstore\/sweet-wallet-dashboard\/auth\/start\/google\?ticket=[A-Za-z0-9_-]{16,256}$/;

async function readJson(req, limit = 2048) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > limit) throw new Error('too_large');
  }
  return JSON.parse(raw || '{}');
}

async function startSweetWalletDashboardBridge({ open, openSignIn, alchemy, env = process.env }) {
  if (typeof open !== 'function' || typeof openSignIn !== 'function') {
    throw new Error('Web3Intelligence Earning Dashboard bridge requires open() and openSignIn() owners.');
  }
  // In development Next starts before Electron, so scripts/electron-dev.js
  // hands both the same address and token up front; packaged builds mint here.
  const token = env.ELECTRON_SWEET_DASHBOARD_BRIDGE_TOKEN || crypto.randomBytes(32).toString('hex');
  const expected = Buffer.from(token);
  let origin;
  const server = http.createServer(async (req, res) => {
    const send = (status, value) => {
      if (res.destroyed) return;
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(value));
    };
    const supplied = Buffer.from(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    if (req.headers.host !== new URL(origin).host || req.headers.origin || req.headers['sec-fetch-site'] ||
        supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
      return send(403, { error: 'denied' });
    }
    // Alchemy connection: the Next route asks main to run the user's own
    // Alchemy sign-in. Replies carry state only, never the key.
    const alchemyVerb = req.method === 'POST' ? /^\/alchemy\/(start|status|cancel|disconnect|recheck)$/.exec(req.url || '')?.[1] : undefined;
    if (alchemyVerb) {
      if (!alchemy) return send(404, { error: 'not_found' });
      try {
        const result = await alchemy[alchemyVerb]();
        return send(200, { ok: true, alchemy: result });
      } catch (error) {
        return send(500, { ok: false, error: error instanceof Error ? error.message : 'Alchemy connection failed.' });
      }
    }
    if (req.method !== 'POST' || (req.url !== '/open' && req.url !== '/sign-in')) return send(404, { error: 'not_found' });
    let signInPath = null;
    if (req.url === '/sign-in') {
      try {
        const body = await readJson(req);
        signInPath = typeof body?.path === 'string' && SIGN_IN_PATH.test(body.path) ? body.path : null;
      } catch { /* rejected below */ }
      if (!signInPath) return send(400, { error: 'invalid_request' });
    }
    try {
      const status = signInPath ? await openSignIn(signInPath) : await open();
      send(200, { ok: true, open: status?.open === true });
    } catch (error) {
      send(500, { ok: false, error: error instanceof Error ? error.message : 'Could not open Web3Intelligence Earning Dashboard.' });
    }
  });
  server.requestTimeout = 15000;
  const configured = env.ELECTRON_SWEET_DASHBOARD_BRIDGE_URL;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(configured ? Number(new URL(configured).port) : 0, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  return {
    url: origin,
    token,
    close() { server.close(); server.closeAllConnections?.(); },
  };
}

module.exports = { startSweetWalletDashboardBridge };
