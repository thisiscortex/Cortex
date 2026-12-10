'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sanitizeAppEvent, appRelease, classifyExit } = require('../../electron/observability/app-policy');
const { createHost } = require('../../electron/observability/host');

const release = 'cortex@v1.0.170+abcdefabcdef';
const config = { configured: true, release, environment: 'staging', dist: 'darwin-arm64',
  apps: { configured: true, release, environment: 'staging', dist: 'darwin-arm64' } };
const scratch = t => { const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-app-reporting-')); t.after(() => fs.rmSync(directory, { recursive: true, force: true })); return directory; };
const queued = directory => fs.existsSync(directory) ? fs.readdirSync(directory).filter(name => name.endsWith('.json')) : [];
const CANARY = 'PRIVATE_CANARY';

test('app events are rebuilt from host metadata only', () => {
  const clean = sanitizeAppEvent({
    message: CANARY, extra: { secret: CANARY }, request: { url: `http://127.0.0.1:4100/?q=${CANARY}` },
    user: { email: `${CANARY}@example.com` }, breadcrumbs: [{ message: CANARY }],
    exception: { values: [{ type: 'Error', value: CANARY, stacktrace: { frames: [{ filename: `/Users/${CANARY}/app.js` }] } }] },
  }, { app_id: 'book-to-skill', app_version: '0.1.0', surface: 'app-service', service: 'web', operation: 'process_exit',
    reason: 'abnormal-exit', exit_code: 3, code: CANARY, cortex_release: release, runtime: 'main' });
  assert(!JSON.stringify(clean).includes(CANARY));
  assert.deepEqual(clean.tags, { runtime: 'app', app_id: 'book-to-skill', observed_by: 'host', operation: 'process_exit',
    app_version: '0.1.0', surface: 'app-service', service: 'web', cortex_release: release, reason: 'abnormal-exit',
    exit_code: '3', category: 'defect' });
  assert.equal(clean.exception, undefined);
  assert.equal(appRelease(clean), 'book-to-skill@0.1.0');
});

test('invalid app identity, operation and out-of-range values are refused', () => {
  assert.equal(sanitizeAppEvent({}, { app_id: '../escape', operation: 'process_exit' }), null);
  assert.equal(sanitizeAppEvent({}, { app_id: 'demo', operation: 'exception' }), null);
  assert.equal(sanitizeAppEvent({ type: 'transaction' }, { app_id: 'demo', operation: 'load' }), null);
  const clean = sanitizeAppEvent({}, { app_id: 'demo', operation: 'load', app_version: 'latest', exit_code: 3221225477,
    surface: 'cortex-workspace', service: 'Has Spaces', cortex_release: `x\n${CANARY}` });
  assert.deepEqual(clean.tags, { runtime: 'app', app_id: 'demo', observed_by: 'host', operation: 'load', category: 'operational' });
  assert.equal(appRelease(clean), 'demo@unknown');
});

test('app MCP failures retain only fixed host-mediated metadata', () => {
  const clean = sanitizeAppEvent({ message: CANARY, extra: { toolArgs: CANARY } }, {
    app_id: 'rea', app_version: '0.1.0', surface: 'app-mcp', operation: 'startup',
    code: 'mcp_startup_failed', provider: CANARY, path: `C:\\${CANARY}`,
  });
  assert(!JSON.stringify(clean).includes(CANARY));
  assert.deepEqual(clean.tags, { runtime: 'app', app_id: 'rea', observed_by: 'host', operation: 'startup',
    app_version: '0.1.0', surface: 'app-mcp', code: 'mcp_startup_failed', category: 'defect' });
});

test('exit classification ignores clean exits and recognises crashes on every platform', () => {
  assert.equal(classifyExit(0, null), null);
  assert.equal(classifyExit(null, null), null);
  assert.deepEqual(classifyExit(1, null), { operation: 'process_exit', reason: 'abnormal-exit', exit_code: 1 });
  assert.deepEqual(classifyExit(null, 'SIGSEGV'), { operation: 'process_crash', reason: 'crashed' });
  assert.deepEqual(classifyExit(null, 'SIGKILL'), { operation: 'process_exit', reason: 'killed', category: 'operational' });
  // Windows access violation (0xC0000005) as Node reports it.
  assert.deepEqual(classifyExit(3221225477, null), { operation: 'process_crash', reason: 'crashed' });
  assert.deepEqual(classifyExit(-1073741819, null), { operation: 'process_crash', reason: 'crashed' });
});

test('app reports use their own queue, destination and release, never the Cortex queue', async t => {
  const directory = scratch(t); const cortex = []; const apps = [];
  const host = createHost({ directory, config, defaultEnabled: true,
    send: async event => { cortex.push(event); return 200; }, sendApps: async event => { apps.push(event); return 200; } });
  t.after(() => host.dispose());
  assert(host.captureApp({}, { app_id: 'book-to-skill', app_version: '0.1.0', surface: 'app-window', operation: 'process_crash', reason: 'crashed' }));
  assert.equal(queued(path.join(directory, 'queue')).length, 0);
  assert.equal(queued(path.join(directory, 'queue-apps')).length, 1);
  await host.drainApps(); await host.drain();
  assert.equal(cortex.length, 0); assert.equal(apps.length, 1);
  assert.equal(apps[0].release, 'book-to-skill@0.1.0');
  assert.equal(apps[0].tags.cortex_release, release);
  assert.equal(apps[0].tags.runtime, 'app');
});

test('without an app destination nothing is queued or sent', async t => {
  const directory = scratch(t); const apps = [];
  const host = createHost({ directory, config: { ...config, apps: { configured: false } }, defaultEnabled: true,
    send: async () => 200, sendApps: async event => { apps.push(event); return 200; } });
  t.after(() => host.dispose());
  assert.equal(host.captureApp({}, { app_id: 'demo', operation: 'process_crash' }), false);
  await host.drainApps();
  assert.equal(queued(path.join(directory, 'queue-apps')).length, 0); assert.equal(apps.length, 0);
});

test('opt-out blocks and purges app reports together with Cortex reports', async t => {
  const directory = scratch(t); const apps = [];
  const host = createHost({ directory, config, defaultEnabled: true, send: async () => 503,
    sendApps: async event => { apps.push(event); return 503; } });
  t.after(() => host.dispose());
  host.captureApp({}, { app_id: 'demo', operation: 'process_crash' });
  assert.equal(queued(path.join(directory, 'queue-apps')).length, 1);
  host.setEnabled(false);
  assert.equal(queued(path.join(directory, 'queue-apps')).length, 0);
  assert.equal(host.captureApp({}, { app_id: 'demo', operation: 'process_crash' }), false);
});

test('one app is rate limited without affecting another app', async t => {
  const host = createHost({ directory: scratch(t), config, defaultEnabled: true, send: async () => 200, sendApps: async () => 200 });
  t.after(() => host.dispose());
  let accepted = 0;
  // Distinct exit codes so the queue's identical-storm cap is not what limits.
  for (let index = 1; index <= 40; index++) if (host.captureApp({}, { app_id: 'noisy', operation: 'process_exit', exit_code: index })) accepted++;
  assert.equal(accepted, 30);
  assert(host.captureApp({}, { app_id: 'quiet', operation: 'process_exit', exit_code: 1 }));
});

test('the private listener accepts app lifecycle metadata on its own path only', async t => {
  const directory = scratch(t); const apps = []; const cortex = [];
  const host = createHost({ directory, config, defaultEnabled: true, send: async event => { cortex.push(event); return 200; },
    sendApps: async event => { apps.push(event); return 200; } });
  t.after(() => host.dispose()); const bridge = await host.start();
  const headers = { Authorization: `Bearer ${bridge.token}`, 'Content-Type': 'application/json' };
  const body = JSON.stringify({ app_id: 'demo', app_version: '1.2.3', surface: 'app-service', service: 'web',
    operation: 'health_failed', message: CANARY, url: `http://127.0.0.1:4100/${CANARY}` });
  assert.equal((await fetch(`${bridge.url}/app-event`, { method: 'POST', body })).status, 403);
  assert.equal((await fetch(`${bridge.url}/app-event`, { method: 'POST', headers: { ...headers, Origin: 'http://localhost' }, body })).status, 403);
  assert.equal((await fetch(`${bridge.url}/app-event`, { method: 'POST', headers, body: '[]' })).status, 400);
  assert.equal((await fetch(`${bridge.url}/app-event`, { method: 'POST', headers, body })).status, 202);
  // A Cortex event cannot be relabelled as an app event through /event.
  assert.equal((await fetch(`${bridge.url}/event`, { method: 'POST', headers,
    body: JSON.stringify({ tags: { runtime: 'app', app_id: 'demo' } }) })).status, 202);
  await host.drainApps(); await host.drain();
  assert.equal(apps.length, 1); assert(!JSON.stringify(apps).includes(CANARY));
  assert.equal(apps[0].tags.operation, 'health_failed'); assert.equal(apps[0].tags.category, 'operational');
  assert.equal(cortex.length, 1); assert.equal(cortex[0].tags.runtime, 'next'); assert.equal(cortex[0].tags.app_id, undefined);
});

test('without a separate apps destination, app reports share the Cortex project but keep the Cortex release', async t => {
  const { readConfig } = require('../../electron/observability/config');
  const root = scratch(t);
  fs.mkdirSync(path.join(root, 'products', 'cortex'), { recursive: true });
  const dsn = 'https://0123456789abcdef0123456789abcdef@o1.ingest.de.sentry.io/42';
  fs.writeFileSync(path.join(root, 'products', 'cortex', 'observability.json'), JSON.stringify({ dsn }));
  const shared = readConfig({ productId: 'cortex', root, env: {} });
  assert.equal(shared.apps.configured, true); assert.equal(shared.apps.shared, true);
  assert.equal(shared.apps.endpoint, shared.endpoint);
  const separate = readConfig({ productId: 'cortex', root,
    env: { CORTEX_SENTRY_APPS_DSN: 'https://fedcba9876543210fedcba9876543210@o1.ingest.de.sentry.io/43' } });
  assert.equal(separate.apps.shared, false); assert.notEqual(separate.apps.endpoint, separate.endpoint);
  // W3I has no destination of its own and never inherits Cortex's.
  assert.equal(readConfig({ productId: 'w3i', root, env: {} }).apps.configured, false);

  const apps = [];
  const host = createHost({ directory: scratch(t), config: { ...config, apps: { ...config.apps, shared: true } }, defaultEnabled: true,
    send: async () => 200, sendApps: async event => { apps.push(event); return 200; } });
  t.after(() => host.dispose());
  host.captureApp({}, { app_id: 'book-to-skill', app_version: '0.1.0', surface: 'app-service', operation: 'process_crash' });
  await host.drainApps();
  assert.equal(apps.length, 1);
  assert.equal(apps[0].release, release);
  assert.equal(apps[0].tags.app_version, '0.1.0');
  assert.equal(apps[0].tags.runtime, 'app');
});
