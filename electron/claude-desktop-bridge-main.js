'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const { validateDesktopHostInput, projectDesktopSnapshot, equalDesktopBearer } = require('./claude-desktop-bridge-policy');

async function startClaudeDesktopHost({ app, env = process.env, nativeAdapter, platform = process.platform }) {
  if (platform !== 'darwin') return null;
  const configured = env.ELECTRON_CLAUDE_DESKTOP_HOST_URL;
  if (configured && !/^http:\/\/127\.0\.0\.1:\d+$/.test(configured)) throw new Error('Invalid Claude Desktop host address.');
  const token = env.ELECTRON_CLAUDE_DESKTOP_HOST_TOKEN || crypto.randomBytes(32).toString('hex');
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid Claude Desktop host token.');
  let adapter = nativeAdapter;
  let adapterVersion = '';
  let origin;
  let mutationPending = false;
  const native = () => {
    if (nativeAdapter) return nativeAdapter;
    if (app.isPackaged) {
      if (!adapter) adapter = require(path.join(process.resourcesPath, 'claude-desktop-bridge.node'));
    } else {
      const source = path.join(__dirname, '../native/claude-desktop-bridge/build/bridge.node');
      const stat = fs.statSync(source);
      const version = `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
      if (!adapter || version !== adapterVersion) {
        const bytes = fs.readFileSync(source);
        const digest = crypto.createHash('sha256').update(bytes).digest('hex');
        const immutable = path.join(path.dirname(source), `bridge-${digest}.node`);
        if (!fs.existsSync(immutable)) fs.writeFileSync(immutable, bytes, { flag: 'wx', mode: 0o600 });
        if (crypto.createHash('sha256').update(fs.readFileSync(immutable)).digest('hex') !== digest) throw new Error('Invalid native bridge build.');
        adapter = require(immutable); adapterVersion = version;
      }
    }
    return adapter;
  };
  const run = async input => JSON.parse(await native().run(JSON.stringify(input)));
  const server = http.createServer(async (req, res) => {
    const send = (status, value) => {
      if (res.destroyed) return;
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(value));
    };
    if (req.headers.host !== new URL(origin).host || req.headers.origin || req.headers['sec-fetch-site']
      || !equalDesktopBearer(String(req.headers.authorization || '').replace(/^Bearer /, ''), token)) {
      return send(403, { error: 'denied' });
    }
    if (req.method !== 'POST' || !['/snapshot', '/action'].includes(req.url)) return send(404, { error: 'not_found' });
    let input;
    try {
      let raw = '', bytes = 0;
      for await (const chunk of req) { bytes += chunk.length; if (bytes > 4096) throw new Error(); raw += chunk; }
      input = validateDesktopHostInput(JSON.parse(raw));
      if ((req.url === '/action') !== !!input.action) throw new Error();
    } catch { return send(400, { error: 'invalid_request' }); }
    if (!input.action) {
      try {
        const snapshot = await run(input);
        const projected = projectDesktopSnapshot(snapshot, input.sessionId);
        return send(200, { ...snapshot, capabilities: { canStop: projected.canStop } });
      }
      catch { return send(503, { error: 'native_unavailable' }); }
    }
    if (mutationPending) return send(409, { error: 'control_busy' });
    mutationPending = true;
    try {
      const snapshot = await run({ sessionId: input.sessionId });
      const projected = projectDesktopSnapshot(snapshot, input.sessionId);
      if (snapshot.signature !== input.expectedSignature) return send(409, { error: 'stale_request' });
      const allowed = projected.canStop;
      if (!allowed) return send(409, { error: 'action_unavailable' });
      const result = await run(input);
      return send(result.status === 'action_requested' ? 200 : 409, result);
    } catch { return send(503, { error: 'native_unavailable' }); }
    finally { mutationPending = false; }
  });
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(configured ? Number(new URL(configured).port) : 0, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  const close = () => { server.close(); server.closeAllConnections(); };
  app.once('will-quit', close);
  return { url: origin, token, close };
}
module.exports = { startClaudeDesktopHost };
