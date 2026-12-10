import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
// @ts-expect-error Bun's verifier-only module has no project ambient types.
const { mock } = await import('bun:test');
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-lifecycle-mcp-'));
process.env.CORTEX_PROJECT_DIR = path.join(scratch, 'state');
process.env.CORTEX_DATA_DIR = path.join(scratch, 'data');
process.env.CORTEX_APPS_ROOT = path.join(scratch, 'apps');
process.env.NEXT_PUBLIC_APP_STORE_LISTINGS_URL_OVERRIDE = 'https://catalog.invalid/listings';
for (const dir of [process.env.CORTEX_PROJECT_DIR, process.env.CORTEX_DATA_DIR, process.env.CORTEX_APPS_ROOT]) fs.mkdirSync(dir, { recursive: true });
const fixtureSource = path.join(scratch, 'package');
fs.mkdirSync(fixtureSource);
process.env.CORTEX_APPSTORE_ENGINE = '1';
process.env.CORTEX_APP_SOURCE_LIFECYCLE_FIXTURE = fixtureSource;
const fixtureManifest = { schemaVersion: 1, id: 'lifecycle-fixture', name: 'Lifecycle fixture', kind: 'addon', version: '1.0.0', cortexApiRange: '>=1.3 <2', install: { strategy: 'package-only' }, run: {}, surfaces: { settings: false }, permissions: [] };
fs.writeFileSync(path.join(fixtureSource, 'cortex-app.json'), JSON.stringify(fixtureManifest));
fs.writeFileSync(path.join(fixtureSource, 'README.md'), 'reviewed fixture bytes');
const subscription = await import('../lib/appstore-subscription');
let subscribed = true;
mock.module('../lib/appstore-subscription', () => ({ ...subscription, requireActiveAppStoreSubscription: async () => {
  if (!subscribed) throw Object.assign(new Error('private license value'), { code: 'subscription_required' });
} }));

const { loadSettings, saveSettings } = await import('../lib/settings');
const { writeAppInstallState } = await import('../lib/appstore/state');
const { POST } = await import('../app/api/appstore/mcp/route');
const { cortexMcpSpawnSpec } = await import('../lib/cortex-mcp');
const { registerActiveTurn, unregisterActiveTurn, requestActiveTurnStop } = await import('../lib/turn-control-registry');
const { registerApprovalTurn, unregisterApprovalTurn, resolvePending } = await import('../lib/approval-registry');
const { mintInternalBrowserCapability } = await import('../lib/internal-browser-capability');
const { validateAppStoreTool } = await import('../lib/appstore/lifecycle-contract');
const { scrubLocalConciergeProviderEnvironment } = await import('../lib/local-concierge/mcp');
assert.deepEqual(scrubLocalConciergeProviderEnvironment({ ELECTRON_APP_APPROVAL_TOKEN: 'fixture', SAFE: 'yes' }), { SAFE: 'yes' });
assert.deepEqual(scrubLocalConciergeProviderEnvironment({ ELECTRON_TASK_NOTIFICATION_TOKEN: 'fixture', SAFE: 'yes' }), { SAFE: 'yes' });
const realInstallerRoute = await import('../app/api/appstore/install/route');
const realFetch = globalThis.fetch;
const secret = 'TEST_SECRET_MUST_NEVER_REACH_THE_MODEL';
const requests: Array<{ action: string; productId: string }> = [];
let mode: 'success' | 'already_current' | 'transport_lost' | 'error' | 'identity_changed' | 'malformed' = 'success';
let current: Record<string, any> = {};
let version = '1.0.0';
let catalogOffline = false;
let settingsWrites = 0;
let nativeRequests = 0;
let nativeMalformed = false;
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

globalThis.fetch = (async (input: any, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname === 'catalog.invalid') {
    if (catalogOffline) throw new Error('offline');
    return response({ listings: ['mcp-probe', 'other-probe', 'lifecycle-fixture', 'malformed-status'].map((id) => ({ id, name: id, kind: 'app', status: 'available', installer: 'script', tagline: 'Fixture', description: 'Fixture' })) });
  }
  assert.equal(url.origin, origin, 'no external endpoint may be invoked by this fixture');
  if (url.pathname === '/native-fixture') {
    assert.equal(new Headers(init?.headers).get('X-Cortex-Appstore-Token'), 'fixture-host-token');
    assert.deepEqual(Object.keys(JSON.parse(String(init?.body))).sort(), ['action', 'operation']);
    assert.equal(JSON.parse(String(init?.body)).action, 'appstore-ai-trader');
    nativeRequests += 1;
    return response(nativeMalformed ? { privateToken: secret } : { installed: false, cancelled: true, privateToken: secret });
  }
  if (url.pathname === '/api/appstore/install') {
    const target = init?.method === 'POST' ? JSON.parse(String(init.body)).productId : url.searchParams.get('productId');
    if (target === 'lifecycle-fixture') {
      const req = new Request(url, init);
      return init?.method === 'POST' ? realInstallerRoute.POST(req) : realInstallerRoute.GET(req);
    }
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      assert.deepEqual(Object.keys(body).sort(), ['action', 'productId']);
      requests.push(body);
      if (mode === 'transport_lost') throw new Error(secret);
      if (mode === 'already_current') return response({ code: 'already_current', error: secret }, 409);
      current = { op: body.action === 'uninstall' ? 'uninstall' : 'install', state: 'running', progress: 5, phase: secret, startedAt: Date.now(), productId: body.productId, error: null, log: [secret] };
      return response(mode === 'malformed' ? { unexpected: secret } : current);
    }
    if (mode === 'identity_changed') return response({ ...current, startedAt: current.startedAt + 1, state: 'success', progress: 100 });
    if (mode === 'error') return response({ ...current, state: 'error', error: secret, progress: 10 });
    const removed = current.op === 'uninstall';
    writeAppInstallState(current.productId, { status: removed ? 'absent' : 'installed', version: removed ? null : version });
    const settings = loadSettings();
    if (removed) delete settings.installedProducts[current.productId]; else settings.installedProducts[current.productId] = true;
    saveSettings(settings);
    return response({ ...current, state: 'success', progress: 100 });
  }
  if (url.pathname === '/api/settings') {
    settingsWrites += 1;
    assert.equal(init?.method, 'PATCH');
    const body = JSON.parse(String(init.body));
    assert.deepEqual(Object.keys(body), ['installedProducts']);
    const settings = loadSettings();
    for (const [id, enabled] of Object.entries(body.installedProducts)) {
      if (enabled) settings.installedProducts[id] = true; else delete settings.installedProducts[id];
    }
    saveSettings(settings);
    return response({ ...settings, fixtureCredential: secret });
  }
  if (url.pathname.endsWith('/update')) return mode === 'error' ? response({ code: secret, error: secret }, 502)
    : response({ installedVersion: version, availableVersion: '3.0.0', updateAvailable: true, privateToken: secret });
  throw new Error(`Unexpected fixture route: ${url.pathname}`);
}) as typeof fetch;

const approvals: Array<Record<string, any>> = [];
let origin = '';
let turnId = 'appstore-test-turn';
const sessionId = 'appstore-test-session';
let token = '';
function registerTurn() {
  registerActiveTurn({ turnId, provider: 'codex', sessionId, slug: 'fixture' });
  registerApprovalTurn({ turnId, sessionId, permissionMode: 'full', send: (event: any) => { if (event.type === 'approval') approvals.push(event); } });
  token = mintInternalBrowserCapability(sessionId, origin);
}
async function call(tool: string, args: unknown = {}, overrides: Record<string, string> = {}) {
  return POST(new Request(`${origin}/api/appstore/mcp`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': token, 'X-Cortex-Turn-Id': turnId, ...overrides },
    body: JSON.stringify({ tool, arguments: args }),
  }));
}
async function until<T>(read: () => T, accept: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 8000;
  for (;;) { const value = read(); if (accept(value)) return value; if (Date.now() > deadline) throw new Error('Fixture wait timed out'); await new Promise((resolve) => setTimeout(resolve, 10)); }
}
const { readLifecycleJob } = await import('../lib/appstore/lifecycle-jobs');
async function begin(action: string, appId = 'mcp-probe') {
  const before = approvals.length;
  const res = await call(`appstore_${action}`, { appId });
  assert.equal(res.status, 200, await res.clone().text());
  const data: any = await res.json();
  assert.equal(data.operation.action, action);
  assert.equal(data.operation.state, 'awaiting_approval');
  return { jobId: data.operation.id as string, approval: async () => (await until(() => approvals.length, (n) => n > before), approvals.at(-1)!) };
}
const finished = (id: string, appId = 'mcp-probe') => until(() => readLifecycleJob(appId, id)!, (job) => ['succeeded', 'failed', 'unknown'].includes(job.state));

const server = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const result = await POST(new Request(`${origin}/api/appstore/mcp`, { method: 'POST', headers: req.headers as HeadersInit, body: Buffer.concat(chunks) }));
  res.writeHead(result.status, { 'Content-Type': 'application/json' });
  res.end(await result.text());
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
registerTurn();
let client: Client | null = null;
try {
  assert.equal((await call('appstore_list', {}, { 'X-Cortex-Capability': '' })).status, 403);
  assert.equal((await call('appstore_list', {}, { 'X-Cortex-Capability': mintInternalBrowserCapability('different-session', origin) })).status, 403);
  assert.equal((await call('appstore_list', {}, { 'X-Cortex-Capability': mintInternalBrowserCapability(sessionId, 'http://127.0.0.1:1') })).status, 403);
  for (const args of [{ appId: '../escape' }, { appId: 'mcp-probe', sourceUrl: 'https://evil.invalid/a' }, { appId: 'mcp-probe', confirmed: true }]) assert.equal((await call('appstore_install', args)).status, 400);
  assert.equal((await call('appstore_install', { appId: 'mcp-probe', payload: secret.repeat(200) })).status, 413);
  assert.throws(() => validateAppStoreTool({ tool: 'appstore_status', arguments: { appId: 'mcp-probe', waitMs: 10 } }));
  const listing: any = await (await call('appstore_list', { query: 'probe', limit: 1 })).json();
  assert.equal(listing.total, 2); assert.equal(listing.nextOffset, 1);
  assert.deepEqual(listing.apps[0].actions, ['install', 'update', 'uninstall', 'repair']);
  assert.equal((await call('appstore_update', { appId: 'skool-social' })).status, 409);
  const freshUpdate = await call('appstore_update', { appId: 'mcp-probe' });
  assert.equal(freshUpdate.status, 409, 'update must not become a first installation');
  assert.equal((await freshUpdate.json()).code, 'app_not_installed');
  assert.equal(approvals.length, 0);
  assert.equal(requests.length, 0);

  const denied = await begin('install');
  assert.deepEqual((await denied.approval()).availableDecisions, ['allow', 'deny'], 'Full mode still presents the lifecycle decision');
  assert.equal(requests.length, 0);
  resolvePending((await denied.approval()).id, 'deny');
  assert.equal((await finished(denied.jobId)).error?.code, 'approval_denied');
  assert.equal(requests.length, 0);

  subscribed = false;
  const noLicense: any = await (await call('appstore_install', { appId: 'mcp-probe' })).json();
  assert.equal((await finished(noLicense.operation.id)).error?.code, 'subscription_required');
  assert.equal(requests.length, 0);
  subscribed = true;

  for (const action of ['install', 'update', 'repair']) {
    version = action === 'install' ? '1.0.0' : '2.0.0';
    const run = await begin(action);
    resolvePending((await run.approval()).id, 'allow');
    assert.equal((await finished(run.jobId)).state, 'succeeded');
    assert.equal(requests.at(-1)?.action, action, 'update/repair are never silently substituted with install');
    const state: any = await (await call('appstore_status', { appId: 'mcp-probe', operationId: run.jobId })).json();
    assert.equal(state.app.installed, true); assert.equal(state.app.version, version);
    assert.ok(!JSON.stringify(state).includes(secret));
  }
  assert.equal(settingsWrites, 0, 'manifest installer owns its flags; no second settings write');
  const updateRace = await begin('update');
  const beforeUpdateRace = requests.length;
  writeAppInstallState('mcp-probe', { status: 'absent', version: null });
  resolvePending((await updateRace.approval()).id, 'allow');
  assert.equal((await finished(updateRace.jobId)).error?.code, 'app_not_installed');
  assert.equal(requests.length, beforeUpdateRace, 'receipt is rechecked after approval, before any update request');
  writeAppInstallState('mcp-probe', { status: 'installed', version: '2.0.0' });
  writeAppInstallState('capforge', { status: 'installed', version: '1.0.0' });
  const capforgeRemove = await begin('uninstall', 'capforge');
  resolvePending((await capforgeRemove.approval()).id, 'allow');
  assert.equal((await finished(capforgeRemove.jobId, 'capforge')).state, 'succeeded', 'manifest CapForge keeps its flat status schema after uninstall removes its version receipt');
  const scriptSettingsWrites = settingsWrites;
  mode = 'already_current';
  const currentRun = await begin('update'); resolvePending((await currentRun.approval()).id, 'allow');
  assert.equal((await finished(currentRun.jobId)).error?.code, 'already_current');
  assert.equal((await finished(currentRun.jobId)).state, 'failed', 'an older installed receipt is not update success');
  mode = 'success';

  const pending = await begin('repair');
  assert.equal((await call('appstore_repair', { appId: 'mcp-probe' })).status, 409);
  const count = requests.length;
  requestActiveTurnStop(turnId);
  resolvePending((await pending.approval()).id, 'allow');
  assert.equal((await finished(pending.jobId)).error?.code, 'turn_ended');
  assert.equal(requests.length, count);
  unregisterApprovalTurn(turnId); unregisterActiveTurn(turnId);
  turnId = 'appstore-test-turn-2'; registerTurn();

  const remove = await begin('uninstall'); resolvePending((await remove.approval()).id, 'allow');
  assert.equal((await finished(remove.jobId)).state, 'succeeded');
  const removed: any = await (await call('appstore_status', { appId: 'mcp-probe', operationId: remove.jobId })).json();
  assert.equal(removed.app.installed, false);
  assert.equal((await call('appstore_status', { appId: 'other-probe', operationId: remove.jobId })).status, 404);
  const flag = await begin('install', 'skool-social'); resolvePending((await flag.approval()).id, 'allow');
  assert.equal((await finished(flag.jobId, 'skool-social')).state, 'succeeded');
  assert.equal(settingsWrites, scriptSettingsWrites + 1);
  process.env.ELECTRON_INTERNAL_BROWSER_URL = `${origin}/native-fixture`;
  process.env.ELECTRON_APP_APPROVAL_TOKEN = 'fixture-host-token';
  const native = await begin('install', 'ai-trader'); resolvePending((await native.approval()).id, 'allow');
  assert.equal((await finished(native.jobId, 'ai-trader')).error?.code, 'approval_denied');
  assert.equal(nativeRequests, 1, 'native adapter uses the host-only header understood by Electron');
  assert.equal(settingsWrites, scriptSettingsWrites + 1, 'native cancellation must not mark the app installed');
  nativeMalformed = true;
  const invalidNative = await begin('install', 'ai-trader'); resolvePending((await invalidNative.approval()).id, 'allow');
  assert.equal((await finished(invalidNative.jobId, 'ai-trader')).state, 'unknown', 'malformed native readback must not permit a duplicate install');
  nativeMalformed = false;
  delete process.env.ELECTRON_INTERNAL_BROWSER_URL;
  delete process.env.ELECTRON_APP_APPROVAL_TOKEN;

  // Real MCP process -> stdio SDK -> fixed HTTP route -> real turn authorization.
  const spec = cortexMcpSpawnSpec({ origin, surface: 'cortex', sessionId, approvalTurnId: turnId })!;
  client = new Client({ name: 'appstore-mcp-verifier', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: spec.nodeBin, args: spec.args, env: spec.env, stderr: 'pipe' }));
  const tools = (await client.listTools()).tools.filter((tool) => tool.name.startsWith('appstore_'));
  assert.equal(tools.length, 6);
  const list = await client.callTool({ name: 'appstore_list', arguments: { query: 'mcp-probe' } });
  assert.ok(JSON.stringify(list).includes('mcp-probe')); assert.ok(!JSON.stringify(list).includes(secret));
  // Exercise the production installer too: a tiny package-only app, entirely
  // below the temporary state root, with no external download or commands.
  const fixtureRoot = path.join(process.env.CORTEX_APPS_ROOT!, 'lifecycle-fixture');
  for (const action of ['install', 'update', 'repair', 'uninstall']) {
    if (action === 'update') {
      fixtureManifest.version = '1.1.0';
      fs.writeFileSync(path.join(fixtureSource, 'cortex-app.json'), JSON.stringify(fixtureManifest));
    }
    if (action === 'repair') fs.writeFileSync(path.join(fixtureRoot, 'current', 'README.md'), 'damaged');
    const before = approvals.length;
    const started: Awaited<ReturnType<Client['callTool']>> = await client.callTool({ name: `appstore_${action}`, arguments: { appId: 'lifecycle-fixture' } });
    const value = started.structuredContent as any;
    assert.equal(value.ok, true, JSON.stringify(started));
    await until(() => approvals.length, (count) => count > before);
    resolvePending(approvals.at(-1)!.id, 'allow');
    const completed = await finished(value.operation.id, 'lifecycle-fixture');
    assert.equal(completed.state, 'succeeded', JSON.stringify(completed));
    if (action === 'uninstall') assert.equal(fs.existsSync(fixtureRoot), false);
    else {
      assert.equal(fs.readFileSync(path.join(fixtureRoot, 'current', 'README.md'), 'utf8'), 'reviewed fixture bytes');
      const persistent = path.join(fixtureRoot, 'data', 'keep.txt');
      if (action === 'install') { fs.mkdirSync(path.dirname(persistent), { recursive: true }); fs.writeFileSync(persistent, 'user data'); }
      else assert.equal(fs.readFileSync(persistent, 'utf8'), 'user data', 'update and repair preserve app-owned data');
    }
  }
  const invalid = await client.callTool({ name: 'appstore_install', arguments: { appId: 'mcp-probe', confirmed: true } }).catch(() => ({ isError: true }));
  assert.equal(invalid.isError, true);
  const update: any = await (await call('appstore_status', { appId: 'mcp-probe', checkUpdates: true })).json();
  assert.equal(update.update.availableVersion, '3.0.0'); assert.ok(!JSON.stringify(update).includes(secret));
  mode = 'error';
  const readFailure = await call('appstore_status', { appId: 'mcp-probe', checkUpdates: true });
  assert.equal(readFailure.status, 502); assert.ok(!(await readFailure.text()).includes(secret), 'upstream error codes as well as messages are redacted');

  mode = 'identity_changed';
  const changed = await begin('install'); resolvePending((await changed.approval()).id, 'allow');
  assert.equal((await finished(changed.jobId)).state, 'unknown', 'a replacement operation cannot prove this operation succeeded');
  mode = 'transport_lost';
  const lost = await begin('install', 'other-probe'); resolvePending((await lost.approval()).id, 'allow');
  const unverified = await finished(lost.jobId, 'other-probe');
  assert.equal(unverified.state, 'unknown'); assert.ok(!JSON.stringify(unverified).includes(secret));
  const lostCount = requests.length;
  assert.equal((await call('appstore_install', { appId: 'other-probe' })).status, 409);
  assert.equal(requests.length, lostCount, 'lost response never triggers a blind second mutation');
  mode = 'malformed';
  const malformed = await begin('install', 'malformed-status'); resolvePending((await malformed.approval()).id, 'allow');
  assert.equal((await finished(malformed.jobId, 'malformed-status')).state, 'unknown', 'invalid installer status is an unverified mutation, not a settled failure');
  const malformedCount = requests.length;
  assert.equal((await call('appstore_install', { appId: 'malformed-status' })).status, 409);
  assert.equal(requests.length, malformedCount);
  catalogOffline = true;
  const offline: any = await (await call('appstore_list', { query: 'skool' })).json();
  assert.equal(offline.catalogUnavailable, true); assert.equal(offline.apps[0].installed, true);
  console.log('App Store lifecycle MCP: authorization, schema, approvals, CRUD dispatch, readback, redaction, concurrency, unknown outcomes and real stdio/HTTP passed.');
} finally {
  await client?.close();
  unregisterApprovalTurn(turnId); unregisterActiveTurn(turnId);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  globalThis.fetch = realFetch;
  fs.rmSync(scratch, { recursive: true, force: true });
}
