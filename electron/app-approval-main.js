'use strict';

const appLocale = require('./app-locale');
const http = require('node:http');
const crypto = require('node:crypto');

// No renderer/IPC endpoint can answer these requests. Only the native dialog
// returns a verdict; Full mode and remembered session permissions do not apply.
async function startAppApprovalBridge({ dialog, getMainWindow, app, env = process.env }) {
  const productName = app.getName();
  const token = env.ELECTRON_APP_APPROVAL_TOKEN || crypto.randomBytes(32).toString('hex');
  const configured = env.ELECTRON_APP_APPROVAL_URL;
  const port = configured ? new URL(configured).port : 0;
  let origin, active = null;
  const seen = new Map();
  const server = http.createServer(async (req, res) => {
    const send = (status, value) => {
      if (res.destroyed) return;
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(value));
    };
    const supplied = Buffer.from(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    const expected = Buffer.from(token);
    if (req.headers.host !== new URL(origin).host || req.headers.origin || req.headers['sec-fetch-site'] ||
        supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return send(403, { error: 'denied' });
    if (req.method !== 'POST' || req.url !== '/request') return send(404, { error: 'not_found' });
    let input;
    try {
      let raw = '', bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 16384) throw new Error();
        raw += chunk;
      }
      input = JSON.parse(raw);
      if (Object.keys(input).some(k => !['appId', 'requestId', 'tool', 'arguments', 'expiresAt'].includes(k)) ||
          typeof input.appId !== 'string' || typeof input.requestId !== 'string' || typeof input.tool !== 'string' ||
          !/^[a-z0-9-]{1,80}$/.test(input.appId) || !/^[a-zA-Z0-9_-]{16,100}$/.test(input.requestId) ||
          !/^[a-zA-Z0-9_.:-]{1,160}$/.test(input.tool) || !input.arguments ||
          typeof input.arguments !== 'object' || Array.isArray(input.arguments) ||
          !Number.isSafeInteger(input.expiresAt) || input.expiresAt <= Date.now() || input.expiresAt > Date.now() + 300000 ||
          JSON.stringify(input.arguments).length > 8000 || /[\u202a-\u202e\u2066-\u2069]/u.test(JSON.stringify(input.arguments))) throw new Error();
    } catch { return send(400, { error: 'invalid_request' }); }
    for (const [key, expires] of seen) if (expires <= Date.now()) seen.delete(key);
    const key = input.appId + ':' + input.requestId;
    if (active || seen.has(key) || seen.size >= 1000) return send(409, { error: 'approval_busy_or_replayed' });
    seen.set(key, input.expiresAt);
    const controller = new AbortController();
    active = controller;
    const timer = setTimeout(() => controller.abort(), input.expiresAt - Date.now());
    const disconnected = () => controller.abort();
    req.socket.once('close', disconnected);
    req.once('aborted', disconnected);
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const options = {
        type: 'warning', title: appLocale.t('approvalTitle', { product: productName }),
        message: appLocale.t('approvalMsg', { app: input.appId, tool: input.tool }),
        detail: appLocale.t('approvalDetailHead') + '\n\n' + JSON.stringify(input.arguments, null, 2),
        buttons: [appLocale.t('btnCancel'), appLocale.t('approvalBtn')], defaultId: 0, cancelId: 0,
        noLink: true, normalizeAccessKeys: false, signal: controller.signal,
      };
      const window = getMainWindow();
      const verdict = window && !window.isDestroyed()
        ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options);
      send(200, { requestId: input.requestId, tool: input.tool, arguments: input.arguments,
        expiresAt: input.expiresAt, approved: verdict.response === 1 && !controller.signal.aborted && Date.now() < input.expiresAt });
    } catch { send(200, { requestId: input.requestId, approved: false }); }
    finally { clearTimeout(timer); req.socket.removeListener('close', disconnected); req.removeListener('aborted', disconnected); if (active === controller) active = null; }
  });
  server.requestTimeout = 15000;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(Number(port), '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;
  const close = () => { active?.abort(); server.close(); server.closeAllConnections(); };
  app.on('before-quit', () => active?.abort());
  app.once('will-quit', close);
  return { url: origin, token, close };
}

module.exports = { startAppApprovalBridge };
