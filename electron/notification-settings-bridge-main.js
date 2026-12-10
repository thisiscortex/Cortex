'use strict';

const http = require('node:http');
const crypto = require('node:crypto');

const MAX_BODY_BYTES = 4096;

/**
 * Loopback bridge that lets the Next server read and change the user's
 * notification settings (owned by Electron main) on behalf of chat or voice.
 * Same guard as the app approval bridge: bearer token, exact Host, no browser
 * origin headers.
 */
async function startNotificationSettingsBridge({ app, env = process.env, getPreferences, updatePreferences, importSound, preview }) {
  const token = env.ELECTRON_NOTIFICATION_SETTINGS_TOKEN || crypto.randomBytes(32).toString('hex');
  const configured = env.ELECTRON_NOTIFICATION_SETTINGS_URL;
  const port = configured ? new URL(configured).port : 0;
  let origin;

  async function readJson(req) {
    let raw = '';
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) throw Object.assign(new Error('Request too large.'), { status: 413 });
      raw += chunk;
    }
    try { return raw ? JSON.parse(raw) : {}; }
    catch { throw Object.assign(new Error('Invalid JSON.'), { status: 400 }); }
  }

  const server = http.createServer(async (req, res) => {
    const send = (status, value) => {
      if (res.destroyed) return;
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(value));
    };
    const supplied = Buffer.from(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    const expected = Buffer.from(token);
    if (req.headers.host !== new URL(origin).host || req.headers.origin || req.headers['sec-fetch-site']
      || supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return send(403, { error: 'denied' });
    try {
      if (req.method === 'GET' && req.url === '/preferences') return send(200, { preferences: getPreferences() });
      if (req.method === 'POST' && req.url === '/preferences') {
        return send(200, { preferences: updatePreferences(await readJson(req)) });
      }
      if (req.method === 'POST' && req.url === '/sound') return send(200, { preferences: importSound(await readJson(req)) });
      if (req.method === 'POST' && req.url === '/preview') return send(200, preview(await readJson(req)));
      return send(404, { error: 'not_found' });
    } catch (error) {
      if (error?.code === 'TASK_NOTIFICATION_PREFERENCES_INVALID') return send(400, { error: error.message });
      return send(error?.status || 500, { error: error?.status ? error.message : 'Notification settings are unavailable.' });
    }
  });
  server.requestTimeout = 10_000;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(Number(port), '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
  const close = () => { server.close(); server.closeAllConnections(); };
  app.once('will-quit', close);
  return { url: origin, token, close };
}

module.exports = { startNotificationSettingsBridge };
