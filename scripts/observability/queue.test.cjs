'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createQueue, TTL_MS } = require('../../electron/observability/queue');
const { createHost } = require('../../electron/observability/host');
const config = { configured: true, release: 'cortex@v1.0.1+abcdefabcdef', environment: 'staging', dist: 'darwin-arm64' };
const scratch = t => { const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-observability-')); t.after(() => fs.rmSync(directory, { recursive: true, force: true })); return directory; };

test('offline queue persists, retries after relaunch, retains original release and strips secrets', async t => {
  const directory = scratch(t); let online = false; const sent = [];
  const send = async event => { if (!online) throw new Error('offline'); sent.push(event); return 200; };
  const first = createQueue({ directory, config, enabled: () => true, send });
  assert(first.enqueue({ message: 'PRIVATE_CANARY', extra: { key: 'PRIVATE_CANARY' } }, { operation: 'startup', runtime: 'main' }));
  await first.drain(); first.dispose();
  assert.equal(fs.readdirSync(directory).filter(f => f.endsWith('.json')).length, 1);
  assert(!fs.readFileSync(path.join(directory, fs.readdirSync(directory).find(f => f.endsWith('.json'))), 'utf8').includes('PRIVATE_CANARY'));
  online = true;
  const second = createQueue({ directory, config: { ...config, release: 'cortex@v1.0.2+aaaaaaaaaaaa' }, enabled: () => true, send });
  await second.drain(); second.dispose();
  assert.equal(sent.length, 1); assert.equal(sent[0].release, config.release);
  assert.equal(fs.readdirSync(directory).filter(f => f.endsWith('.json')).length, 0);
});
test('the host product tag survives re-sanitizing a persisted report and cannot be spoofed', async t => {
  const directory = scratch(t); const sent = [];
  const queue = createQueue({ directory, config: { ...config, productId: 'w3i' }, enabled: () => true, send: async event => { sent.push(event); return 200; } });
  assert(queue.enqueue({ tags: { product: 'cortex' } }, { operation: 'startup', runtime: 'main' }));
  await queue.drain(); queue.dispose();
  assert.equal(sent.length, 1); assert.equal(sent[0].tags.product, 'w3i');
});
test('tampered queue file and symlink cannot bypass event policy', async t => {
  const directory = scratch(t); const sent = [];
  const queue = createQueue({ directory, config, enabled: () => true, send: async event => { sent.push(event); return 200; } });
  queue.enqueue({});
  const filename = fs.readdirSync(directory).find(f => f.endsWith('.json'));
  const target = path.join(directory, filename);
  const saved = JSON.parse(fs.readFileSync(target, 'utf8')); saved.payload.event.release = 'PRIVATE_CANARY';
  fs.writeFileSync(target, JSON.stringify(saved));
  await queue.drain(); assert.equal(sent.length, 0);
  const outside = path.join(directory, 'private.txt'); fs.writeFileSync(outside, 'PRIVATE_CANARY');
  fs.symlinkSync(outside, path.join(directory, 'a'.repeat(32) + '.json'));
  await queue.drain(); assert.equal(sent.length, 0); assert.equal(fs.readFileSync(outside, 'utf8'), 'PRIVATE_CANARY'); queue.dispose();
});
test('queued reports cannot move to another Sentry destination after a config change', async t => {
  const directory = scratch(t); const sent = [];
  const first = createQueue({ directory, config: { ...config, dsn: 'first' }, enabled: () => true, send: async () => 503 });
  first.enqueue({}); first.dispose();
  const second = createQueue({ directory, config: { ...config, dsn: 'second' }, enabled: () => true,
    send: async event => { sent.push(event); return 200; } });
  await second.drain(); assert.equal(sent.length, 0); second.dispose();
});
test('opt-out blocks, aborts in-flight upload, purges pending reports and survives relaunch', async t => {
  const directory = scratch(t); let requests = 0;
  const send = async (_event, signal) => { requests++; return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }); };
  const host = createHost({ directory, config, defaultEnabled: true, send });
  host.capture({}, { operation: 'startup' }); const draining = host.drain();
  await new Promise(resolve => setTimeout(resolve, 10));
  host.setEnabled(false); await draining;
  assert.equal(requests, 1); assert.equal(host.capture({}), false);
  assert.equal(fs.readdirSync(path.join(directory, 'queue')).filter(f => f.endsWith('.json')).length, 0);
  host.dispose();
  const relaunched = createHost({ directory, config, defaultEnabled: true, send });
  assert.equal(relaunched.status().enabled, false); await relaunched.drain(); assert.equal(requests, 1); relaunched.dispose();
});
test('expired reports are discarded and storms are bounded without dropping a new error', async t => {
  const directory = scratch(t); let time = 100000; const sent = [];
  const queue = createQueue({ directory, config, enabled: () => true, now: () => time, send: async event => { sent.push(event); return 200; } });
  for (let i = 0; i < 30; i++) queue.enqueue({}, { operation: 'startup' });
  assert.equal(fs.readdirSync(directory).filter(f => f.endsWith('.json')).length, 20);
  assert(queue.enqueue({}, { operation: 'worker' })); time += TTL_MS + 1;
  await queue.drain(); assert.equal(sent.length, 0); queue.dispose();
});
test('private loopback host requires launch token, fixed method/path and bounded body', async t => {
  const host = createHost({ directory: scratch(t), config, defaultEnabled: true, send: async () => 200 });
  t.after(() => host.dispose()); const bridge = await host.start();
  assert.equal((await fetch(`${bridge.url}/status`)).status, 403);
  const headers = { Authorization: `Bearer ${bridge.token}`, 'Content-Type': 'application/json' };
  assert.equal((await fetch(`${bridge.url}/event`, { method: 'POST', headers: { ...headers, Origin: 'http://localhost' }, body: '{}' })).status, 403);
  assert.equal((await fetch(`${bridge.url}/event`, { method: 'POST', headers, body: '{}' })).status, 202);
  assert.equal((await fetch(`${bridge.url}/status`, { headers })).status, 200);
  assert.equal((await fetch(`${bridge.url}/arbitrary`, { method: 'POST', headers, body: '{}' })).status, 404);
});
