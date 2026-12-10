'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { createQueue, MAX_EVENT_BYTES } = require('./queue');
const { sanitizeEvent, exceptionEvent } = require('./policy');
const { sanitizeAppEvent, appRelease } = require('./app-policy');

// One app cannot crowd out Cortex's own reports or the other apps' budget.
const APP_QUEUE_BYTES = 2 * 1024 * 1024;
const APP_EVENTS_PER_MINUTE = 30;

async function sendReport(config, event, signal) {
  // Metadata-only/unknown external errors have no approved app frames. Omit an
  // empty stack rather than asking Sentry to process an invalid frames array.
  const payload = JSON.stringify(event, (key, value) => key === 'stacktrace'
    && Array.isArray(value?.frames) && value.frames.length === 0 ? undefined : value);
  const body = `${JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString() })}\n${JSON.stringify({ type: 'event' })}\n${payload}`;
  const response = await fetch(config.endpoint, { method: 'POST', signal, redirect: 'error',
    headers: { 'Content-Type': 'application/x-sentry-envelope', 'X-Sentry-Auth': `Sentry sentry_version=7,sentry_key=${config.key},sentry_client=cortex-observability/1` }, body });
  return response.status;
}

function createHost({ directory, config, defaultEnabled = false, send, sendApps = null, token = randomBytes(32).toString('hex'), port = 0 }) {
  const preferencesPath = path.join(directory, 'preferences.json');
  let enabled = !!defaultEnabled;
  try {
    const saved = JSON.parse(fs.readFileSync(preferencesPath, 'utf8'));
    enabled = saved.schemaVersion === 1 && typeof saved.enabled === 'boolean' ? saved.enabled : false;
  } catch (error) { if (error.code !== 'ENOENT') enabled = false; }
  const transmit = send || ((event, signal) => sendReport(config, event, signal));
  const queue = createQueue({ directory: path.join(directory, 'queue'), config, enabled: () => enabled, send: transmit });
  const appsConfig = config.apps || { configured: false };
  const appQueue = createQueue({ directory: path.join(directory, 'queue-apps'), config: appsConfig, enabled: () => enabled,
    send: sendApps || ((event, signal) => sendReport(appsConfig, event, signal)),
    sanitize: sanitizeAppEvent, releaseFor: appsConfig.shared ? () => config.release : appRelease, maxBytes: APP_QUEUE_BYTES });
  if (!enabled) { queue.revoke(); appQueue.revoke(); }
  let lastDropped = 0;
  const appRates = new Map();
  const appDropped = new Map();
  const timer = setInterval(() => {
    const dropped = queue.status().dropped;
    if (enabled && dropped > lastDropped) queue.enqueue({}, { runtime: 'main', operation: 'reports_dropped',
      category: 'operational', dropped: Math.min(65535, dropped - lastDropped) });
    lastDropped = dropped;
    if (enabled) for (const [appId, count] of appDropped) appQueue.enqueue({}, { app_id: appId, operation: 'reports_dropped',
      cortex_release: config.release, dropped: Math.min(65535, count) });
    appDropped.clear();
    void queue.drain();
    void appQueue.drain();
  }, 30000); timer.unref();
  const capture = (event, metadata) => queue.enqueue(event, metadata);
  // Metadata here is host-owned (app id from the install, never from the app).
  function captureApp(event, metadata) {
    if (!enabled || !appsConfig.configured || !metadata || typeof metadata.app_id !== 'string') return false;
    const now = Date.now();
    const rate = appRates.get(metadata.app_id);
    if (rate && now - rate.at < 60000 && rate.count >= APP_EVENTS_PER_MINUTE) {
      appDropped.set(metadata.app_id, (appDropped.get(metadata.app_id) || 0) + 1);
      return false;
    }
    appRates.set(metadata.app_id, rate && now - rate.at < 60000 ? { at: rate.at, count: rate.count + 1 } : { at: now, count: 1 });
    if (appRates.size > 256) appRates.delete(appRates.keys().next().value);
    return appQueue.enqueue(event, { ...metadata, cortex_release: config.release });
  }
  const status = () => ({ schemaVersion: 1, configured: config.configured, enabled,
    active: enabled && config.configured, environment: config.environment, nativeDumps: false });
  function setEnabled(value) {
    if (typeof value !== 'boolean') throw new Error('Invalid reporting preference');
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temp = `${preferencesPath}.${randomBytes(8).toString('hex')}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ schemaVersion: 1, enabled: value }), { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, preferencesPath);
    enabled = value;
    if (!enabled) { queue.revoke(); appQueue.revoke(); appDropped.clear(); } else { void queue.drain(); void appQueue.drain(); }
    return status();
  }
  const server = http.createServer(async (req, res) => {
    const supplied = req.headers.authorization;
    const expected = `Bearer ${token}`;
    if (req.headers.origin || typeof supplied !== 'string' || Buffer.byteLength(supplied) !== Buffer.byteLength(expected)
      || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) { res.writeHead(403).end(); return; }
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'GET' && req.url === '/status') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(status())); return; }
    if (req.method !== 'POST' || !['/event', '/app-event'].includes(req.url) || req.headers['content-type'] !== 'application/json') { res.writeHead(404).end(); return; }
    let size = 0; const parts = [];
    try {
      for await (const part of req) { size += part.length; if (size > MAX_EVENT_BYTES) { res.writeHead(413).end(); return; } parts.push(part); }
      const event = JSON.parse(Buffer.concat(parts).toString('utf8'));
      if (req.url === '/app-event') {
        // Next observes app processes it supervises. It sends lifecycle
        // metadata only; the app policy rebuilds the event from it.
        if (!event || typeof event !== 'object' || Array.isArray(event)) { res.writeHead(400).end(); return; }
        captureApp({}, event);
      } else {
        // The fixed server bridge is only allowed to label reports as Next.
        capture(sanitizeEvent(event, { runtime: 'next' }));
      }
      res.writeHead(202).end();
    } catch { res.writeHead(400).end(); }
  });
  server.headersTimeout = 5000; server.requestTimeout = 5000; server.keepAliveTimeout = 1000;
  let url = null;
  const start = () => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      server.on('error', () => {});
      url = `http://127.0.0.1:${server.address().port}`;
      server.unref(); void queue.drain(); resolve({ url, token });
    });
  });
  return { status, setEnabled, capture, captureApp, report: (error, metadata) => capture(exceptionEvent(error, metadata)),
    start, get url() { return url; }, token, drain: queue.drain, drainApps: appQueue.drain,
    dispose() { clearInterval(timer); queue.dispose(); appQueue.dispose(); server.close(); } };
}
module.exports = { createHost, sendReport };
