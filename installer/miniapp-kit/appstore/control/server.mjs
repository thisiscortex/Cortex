// Managed by Cortex Builder: the service behind the Store card's Open button.
// The mini app has its own window, so Cortex opens none (the launch window
// surface): POST starts or focuses the app and answers at once, GET reports.

import http from 'node:http';
import { isRunning, loadApp, openApp } from '../lib/native.mjs';

const PORT = Number(process.env.MINIAPP_CONTROL_PORT);
if (!Number.isInteger(PORT) || PORT <= 0) {
  process.stderr.write('miniapp-control: MINIAPP_CONTROL_PORT is not set\n');
  process.exit(1);
}

const START_TIMEOUT_MS = 60_000;
const app = loadApp();
let startedAt = 0;

const state = (value, message, log = []) => ({ state: value, message, log });
const ready = () => state('ready', `${app.name} is running.`);

function status() {
  if (isRunning(app)) { startedAt = 0; return ready(); }
  if (!startedAt) return state('failed', `${app.name} is not running. Click Open to start it.`);
  if (Date.now() - startedAt > START_TIMEOUT_MS) {
    startedAt = 0;
    return state('failed', `${app.name} did not start within ${START_TIMEOUT_MS / 1000} seconds.`);
  }
  return { ...state('starting', `Starting ${app.name}…`, [`Opening ${app.bundleName}`]), expectedSeconds: 5 };
}

function launch() {
  try {
    openApp(app);
  } catch (error) {
    return state('failed', error instanceof Error ? error.message : String(error));
  }
  startedAt ||= Date.now();
  return status();
}

function send(res, code, value) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}

http.createServer((req, res) => {
  const { pathname } = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  // Only Cortex calls this service: a web page's request carries an Origin.
  if (req.headers.origin) return send(res, 403, { error: 'forbidden' });
  if (req.method === 'GET' && pathname === '/health') return send(res, 200, { ok: true });
  if (pathname === '/api/launch' && req.method === 'POST') return send(res, 200, launch());
  if (pathname === '/api/launch' && req.method === 'GET') return send(res, 200, status());
  return send(res, 404, { error: 'not found' });
}).listen(PORT, '127.0.0.1', () => process.stdout.write(`miniapp-control listening on 127.0.0.1:${PORT}\n`));
