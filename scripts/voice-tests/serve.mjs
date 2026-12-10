/** Loopback-only manual voice fixture. Leaves Cortex and provider processes alone. */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { port: { type: 'string', default: '43117' }, manifest: { type: 'string' } } });
const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid fixture port');
const html = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'manual.html'));
const timers = new Set();
const server = http.createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
  if (req.url === '/delayed-result') {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (res.destroyed) return;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ token: 'LIME-73', delaySeconds: 20 }));
    }, 20_000);
    timers.add(timer);
    res.on('close', () => { clearTimeout(timer); timers.delete(timer); });
    return;
  }
  if (req.url === '/' || req.url === '/manual.html') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html); return;
  }
  if (req.url === '/health') { res.setHeader('Content-Type', 'application/json'); res.end('{"ready":true}'); return; }
  res.writeHead(404); res.end('This voice-test resource does not exist.');
});
server.listen(port, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}/`;
  const manifest = { pid: process.pid, url, startedAt: new Date().toISOString(), delaySeconds: 20 };
  if (values.manifest) fs.writeFileSync(path.resolve(values.manifest), JSON.stringify(manifest, null, 2));
  console.log(`Voice test page: ${url}`);
});
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
const stop = () => {
  for (const timer of timers) clearTimeout(timer);
  timers.clear(); server.closeAllConnections(); server.close();
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
