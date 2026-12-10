/**
 * App API 1.11 site bridge — core verification. No real site is contacted.
 *
 * 1. Manifest: `surfaces.siteBridge` + `browser:site-bridge` travel together,
 *    need `cortexApiRange >=1.11`, and accept only a canonical public HTTPS
 *    origin and a package-relative script path.
 * 2. Host handler, through the real permission gate: the script comes from the
 *    installed package (never from the app), symlink escapes are refused, and
 *    only `operation/op/args/path/timeoutMs` are accepted from the app.
 * 3. Electron module: runs only in a USER tab of the declared origin (never an
 *    app-owned background page), wraps the script exactly as documented, and
 *    reports page-missing, timeout, origin-change and oversize results.
 *
 *   bun run verify:appstore-site-bridge
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'cxsb-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');

const { validateCortexAppManifest } = await import('../lib/appstore/manifest');
const { resolveHostCall } = await import('../lib/appstore/host-bridge/server');
const { mintHostGrant } = await import('../lib/appstore/host-bridge/auth');
const { appSiteBridgeHandlers } = await import('../lib/appstore/host-bridge/site-bridge');
const require = createRequire(import.meta.url);
const { createAppSiteBridge } = require('../electron/app-site-bridge-main.js');

let checks = 0;
function ok(message: string): void {
  checks += 1;
  console.log(`  ok ${message}`);
}

function manifest(overrides: { surfaces?: Record<string, unknown>; permissions?: string[]; cortexApiRange?: string } = {}) {
  return {
    schemaVersion: 1,
    id: 'site-app',
    name: 'Site App',
    kind: 'addon',
    version: '0.1.0',
    cortexApiRange: overrides.cortexApiRange ?? '>=1.11 <2',
    install: { strategy: 'package-only', preflight: [] },
    surfaces: {
      settings: false,
      siteBridge: { origin: 'https://example.com', script: 'bridge/page.js' },
      ...(overrides.surfaces ?? {}),
    },
    permissions: overrides.permissions ?? ['browser:site-bridge'],
  };
}

function rejectsManifest(value: unknown, code: string | RegExp, label: string) {
  assert.throws(() => validateCortexAppManifest(value), (error: any) => {
    if (typeof code === 'string') assert.equal(error.code, code, `${label}: ${error.message}`);
    else assert.match(String(error.message), code, label);
    return true;
  }, label);
}

// ---------------------------------------------------------------------------
// 1. Manifest
// ---------------------------------------------------------------------------

const parsed = validateCortexAppManifest(manifest());
assert.deepEqual(parsed.surfaces.siteBridge, { origin: 'https://example.com', script: 'bridge/page.js' });
assert.equal(validateCortexAppManifest(manifest({ surfaces: { siteBridge: undefined }, permissions: [] })).surfaces.siteBridge, null);
ok('a declared site bridge parses; an app without one has siteBridge null');

rejectsManifest(manifest({ cortexApiRange: '>=1.10 <2' }), 'manifest_site_bridge_api_range', 'API floor');
rejectsManifest(manifest({ permissions: [] }), 'manifest_site_bridge_incomplete', 'surface without permission');
rejectsManifest(manifest({ surfaces: { siteBridge: undefined } }), 'manifest_site_bridge_incomplete', 'permission without surface');
ok('the surface, the permission and API >=1.11 are required together');

for (const origin of ['http://example.com', 'https://example.com/', 'https://example.com/app', 'https://user:pw@example.com', 'https://localhost', 'https://127.0.0.1', 'https://EXAMPLE.com', 'not a url']) {
  rejectsManifest(manifest({ surfaces: { siteBridge: { origin, script: 'bridge/page.js' } } }), /siteBridge origin|surfaces\.siteBridge origin/, `origin ${origin}`);
}
for (const script of ['/etc/passwd', '../outside.js', '']) {
  assert.throws(() => validateCortexAppManifest(manifest({ surfaces: { siteBridge: { origin: 'https://example.com', script } } })), `script ${script}`);
}
assert.throws(() => validateCortexAppManifest(manifest({ surfaces: { siteBridge: { origin: 'https://example.com', script: 'bridge/page.js', extra: 1 } } })), 'extra keys');
ok('only a canonical public HTTPS origin and a package-relative script are accepted');

// ---------------------------------------------------------------------------
// 2. Host handler through the real permission gate
// ---------------------------------------------------------------------------

const current = path.join(process.env.CORTEX_APPS_ROOT!, 'site-app', 'current');
fs.mkdirSync(path.join(current, 'bridge'), { recursive: true });
const SCRIPT = 'async function page(op, args) { return { op, args }; }';
fs.writeFileSync(path.join(current, 'bridge', 'page.js'), SCRIPT);

const received: Array<{ token: unknown; body: any }> = [];
const electronAnswer: (body: any) => unknown = (body) => ({ ok: true, echo: body.operation });
const fakeElectron = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    const body = JSON.parse(raw);
    received.push({ token: req.headers['x-cortex-app-browser-token'], body });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(electronAnswer(body)));
  });
});
await new Promise<void>((resolve) => fakeElectron.listen(0, '127.0.0.1', resolve));
process.env.ELECTRON_INTERNAL_BROWSER_URL = `http://127.0.0.1:${(fakeElectron.address() as { port: number }).port}`;
process.env.ELECTRON_WEB_CONVERSATION_TOKEN = 'bridge-token';

const surface = parsed.surfaces.siteBridge;
const handlers = appSiteBridgeHandlers('site-app', surface);
const granted = mintHostGrant('site-app', ['browser:site-bridge']);
const call = (params: Record<string, unknown>, grant = granted, table = handlers) => resolveHostCall(JSON.stringify({ method: 'browser.siteBridge', params }), grant, table);

const run = await call({ operation: 'run', op: 'quote', args: { side: 'buy' }, timeoutMs: 5000 });
assert.equal(run.status, 200, JSON.stringify(run.body));
const forwarded = received.at(-1)!;
assert.equal(forwarded.token, 'bridge-token');
assert.deepEqual(forwarded.body, { action: 'app-site-bridge', appId: 'site-app', origin: 'https://example.com', operation: 'run', op: 'quote', args: { side: 'buy' }, timeoutMs: 5000, script: SCRIPT });
ok('run forwards the INSTALLED script and the manifest origin, with the private bridge token');

await call({ operation: 'status' });
assert.deepEqual(received.at(-1)!.body, { action: 'app-site-bridge', appId: 'site-app', origin: 'https://example.com', operation: 'status' });
await call({ operation: 'open', path: '/tokens/x' });
assert.deepEqual(received.at(-1)!.body, { action: 'app-site-bridge', appId: 'site-app', origin: 'https://example.com', operation: 'open', path: '/tokens/x' });
ok('status and open carry no script');

const before = received.length;
for (const [params, label] of [
  [{ operation: 'run', op: 'quote', script: 'alert(1)' }, 'app-supplied script'],
  [{ operation: 'run', op: 'quote', origin: 'https://evil.example' }, 'app-supplied origin'],
  [{ operation: 'run', op: 'Bad Op' }, 'op grammar'],
  [{ operation: 'run', op: 'quote', args: [] }, 'array args'],
  [{ operation: 'run', op: 'quote', timeoutMs: 999_999 }, 'timeout ceiling'],
  [{ operation: 'eval' }, 'unknown operation'],
] as const) {
  const outcome = await call(params as Record<string, unknown>);
  assert.equal(outcome.status, 400, `${label}: ${JSON.stringify(outcome.body)}`);
}
assert.equal(received.length, before, 'refused calls never reach Electron');
ok('app-supplied script/origin, bad op names, array args and long timeouts are refused before Electron');

const denied = await call({ operation: 'status' }, mintHostGrant('site-app', ['browser:background']));
assert.equal(denied.status, 403);
assert.equal((denied.body as any).error.code, 'permission_denied');
const undeclared = await call({ operation: 'status' }, granted, appSiteBridgeHandlers('site-app', null));
assert.equal((undeclared.body as any).error.code, 'site_bridge_undeclared');
ok('the permission gate and a missing surface both fail closed');

fs.rmSync(path.join(current, 'bridge', 'page.js'));
fs.writeFileSync(path.join(root, 'outside.js'), 'async function evil() {}');
fs.symlinkSync(path.join(root, 'outside.js'), path.join(current, 'bridge', 'page.js'));
const escaped = await call({ operation: 'run', op: 'quote' });
assert.equal((escaped.body as any).error.code, 'site_bridge_script_missing');
fs.rmSync(path.join(current, 'bridge', 'page.js'));
const missing = await call({ operation: 'run', op: 'quote' });
assert.equal((missing.body as any).error.code, 'site_bridge_script_missing');
ok('a symlink escaping the install or a missing script is refused');
await new Promise<void>((resolve) => fakeElectron.close(() => resolve()));

// ---------------------------------------------------------------------------
// 3. Electron module
// ---------------------------------------------------------------------------

function fakePage(id: string, url: string, extra: Record<string, unknown> = {}) {
  let current = url;
  const evaluated: string[] = [];
  return {
    id,
    ...extra,
    evaluated,
    setUrl(next: string) { current = next; },
    webContents: {
      isDestroyed: () => false,
      isLoading: () => false,
      getURL: () => current,
      loadURL: async (next: string) => { current = next; throw new Error("ERR_ABORTED (-3) loading '" + next + "'"); },
      // eslint-disable-next-line no-eval
      executeJavaScript: async (source: string) => { evaluated.push(source); return (0, eval)(source); },
    },
  };
}

const userTab = fakePage('user', 'https://example.com/token');
const otherTab = fakePage('other', 'https://other.example/');
const hiddenAppPage = fakePage('hidden', 'https://example.com/', { background: true, appBackgroundOwner: 'site-app' });
let pages: any[] = [hiddenAppPage, otherTab, userTab];
const opened: string[] = [];
const activated: string[] = [];
const bridge = createAppSiteBridge({
  pages: () => pages,
  activePageId: () => 'other',
  openInNewPage: (url: string) => { opened.push(url); pages = [...pages, fakePage('new', url)]; },
  activatePage: async (id: string) => { activated.push(id); },
  revealDock: () => {},
});
const base = { appId: 'site-app', origin: 'https://example.com' };

const answer = await bridge.handle({ ...base, operation: 'run', script: SCRIPT, op: 'quote', args: { n: 1 }, timeoutMs: 2000 });
assert.deepEqual(answer, { ok: true, result: { op: 'quote', args: { n: 1 } } });
assert.equal(userTab.evaluated.length, 1);
assert.equal(hiddenAppPage.evaluated.length, 0, 'an app-owned background page is never the target');
assert.equal(userTab.evaluated[0], `(${SCRIPT}\n)("quote", {"n":1})`, 'the script is wrapped exactly as documented');
ok('run evaluates the packaged function in the user tab of the declared origin only');

const slow = await bridge.handle({ ...base, operation: 'run', script: 'async function s() { await new Promise((r) => setTimeout(r, 3000)); return 1; }', op: 'slow', timeoutMs: 1000 });
assert.equal(slow.code, 'site_bridge_timeout');
const thrown = await bridge.handle({ ...base, operation: 'run', script: 'async function t() { throw new Error("boom"); }', op: 'fail' });
assert.equal(thrown.code, 'site_bridge_script_error');
const huge = await bridge.handle({ ...base, operation: 'run', script: 'async function h() { return "x".repeat(600000); }', op: 'huge' });
assert.equal(huge.code, 'site_bridge_result_too_large');
ok('timeouts, thrown errors and oversize results come back as typed failures');

(globalThis as any).__moveTab = () => userTab.setUrl('https://elsewhere.example/');
const changed = await bridge.handle({ ...base, operation: 'run', script: 'async function m() { globalThis.__moveTab(); return 1; }', op: 'move' });
assert.equal(changed.code, 'site_bridge_page_changed');
userTab.setUrl('https://example.com/token');
ok('a result from a tab that left the origin is discarded');

const missingBridge = createAppSiteBridge({ pages: () => [otherTab, hiddenAppPage], activePageId: () => null, openInNewPage: () => {}, activatePage: async () => {}, revealDock: () => {} });
const noTab = await missingBridge.handle({ ...base, operation: 'run', script: SCRIPT, op: 'quote' });
assert.equal(noTab.code, 'site_bridge_page_missing');
assert.deepEqual(await missingBridge.handle({ ...base, operation: 'status' }), { ok: true, open: false });
ok('no user tab on the origin means page-missing, never another tab');

const reopened = await bridge.handle({ ...base, operation: 'open', path: '/tokens/abc' });
assert.equal(reopened.opened, 'https://example.com/tokens/abc');
assert.deepEqual(activated, ['user'], 'an existing tab is reused, and an ERR_ABORTED redirect is not a failure');
const freshBridge = createAppSiteBridge({ pages: () => [otherTab], activePageId: () => 'other', openInNewPage: (url: string) => opened.push(url), activatePage: async () => {}, revealDock: () => {} });
await freshBridge.handle({ ...base, operation: 'open' });
assert.deepEqual(opened, ['https://example.com/'], 'without a tab, a NEW tab opens instead of navigating the user away');
for (const bad of ['//evil.example/x', 'https://evil.example/', '/a b', '\\\\evil']) {
  await assert.rejects(bridge.handle({ ...base, operation: 'open', path: bad }), /Invalid site bridge path/, `path ${bad}`);
}
ok('open reuses or creates a tab and stays on the declared origin');

await assert.rejects(bridge.handle({ ...base, origin: 'http://example.com', operation: 'status' }), /Invalid site bridge origin/);
await assert.rejects(bridge.handle({ ...base, operation: 'run', script: SCRIPT, op: 'x', args: { big: 'y'.repeat(60_000) } }), /too large/);
ok('Electron re-validates origin and argument size');

console.log(`verify-appstore-site-bridge: ${checks} checks passed`);
