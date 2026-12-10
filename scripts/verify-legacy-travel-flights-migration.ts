/**
 * The one-shot move of a legacy Travel Flights install (the add-on that used to
 * ship inside Cortex) onto its App Store package. See
 * lib/appstore/legacy-travel-flights.ts.
 *
 * Every scenario runs against scratch state roots and a stubbed subscription
 * endpoint. The decisions are driven through the real `GET /api/settings`
 * handler, which is the trigger a launch actually hits.
 *
 * The final scenario performs a real engine install from a local checkout of
 * thisiscortex/cortex-app-travel-flights (npm ci + a headless Chromium
 * download, so it needs the network) and is opt-in:
 *
 *   VERIFY_TRAVEL_FLIGHTS_INSTALL=1 [TRAVEL_FLIGHTS_APP_DIR=../cortex-app-travel-flights] \
 *     bun scripts/verify-legacy-travel-flights-migration.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP_DIR = process.env.TRAVEL_FLIGHTS_APP_DIR ?? path.resolve(REPO_ROOT, '..', 'cortex-app-travel-flights');
const INSTALL = process.env.VERIFY_TRAVEL_FLIGHTS_INSTALL === '1';

// Short root: the engine opens a host-bridge Unix socket (~104-byte limit).
const root = fs.mkdtempSync('/tmp/cortex-tfmig-');
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'project');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.APP_STORE_SUBSCRIPTION_URL = 'https://subscription.invalid/appstore';
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });
fs.mkdirSync(process.env.CORTEX_DATA_DIR, { recursive: true });
fs.writeFileSync(
  path.join(process.env.CORTEX_DATA_DIR, 'appstore-subscription.json'),
  JSON.stringify({ whopLicenseKey: 'C-TFMIGRATE-01' }),
  { mode: 0o600 },
);

type Entitlement = 'active' | 'inactive' | 'unreachable';
let entitlement: Entitlement = 'inactive';
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.includes('subscription.invalid')) {
    if (entitlement === 'unreachable') return new Response('bad gateway', { status: 502 });
    const subscribed = entitlement === 'active';
    return new Response(JSON.stringify({
      ok: true,
      status: {
        configured: true, checkoutConfigured: true, subscribed, status: subscribed ? 'active' : 'none',
        expiresAt: subscribed ? new Date(Date.now() + 86_400_000).toISOString() : null,
        cancelAtPeriodEnd: false, manageUrl: null, checkedAt: new Date().toISOString(),
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return realFetch(input, init);
}) as typeof fetch;

const { GET: getSettings } = await import('../app/api/settings/route');
const migration = await import('../lib/appstore/legacy-travel-flights');
const { loadSettings, saveSettings } = await import('../lib/settings');
const { readAppInstallState } = await import('../lib/appstore/state');
const { appPaths } = await import('../lib/appstore/paths');
const { installedAppMcpSpecs } = await import('../lib/appstore/engine/mcp');
const { atomicWriteJson } = await import('../lib/appstore/fs');
const { CORTEX_DATA_DIR } = await import('../lib/paths');

const ID = migration.LEGACY_TRAVEL_FLIGHTS_ID;
const MARKER = path.join(CORTEX_DATA_DIR, 'appstore-migrations', `${ID}.json`);
let passed = 0;
function ok(message: string) {
  passed += 1;
  console.log(`ok - ${message}`);
}

function setLegacyFlag(on: boolean) {
  const current = loadSettings();
  const installedProducts = { ...current.installedProducts };
  if (on) installedProducts[ID] = true;
  else delete installedProducts[ID];
  saveSettings({ ...current, installedProducts });
}
const flag = () => loadSettings().installedProducts[ID] === true;
const marker = () => migration.readLegacyTravelFlightsMarker();
function resetMarker(value?: object) {
  fs.rmSync(MARKER, { force: true });
  if (value) atomicWriteJson(MARKER, { schemaVersion: 1, lastError: null, updatedAt: new Date().toISOString(), ...value });
}

/** One launch: the settings read, then whatever it started. */
async function launch() {
  const response = await getSettings();
  assert.equal(response.status, 200);
  const running = migration.startLegacyTravelFlightsMigration();
  if (running) await running;
}

try {
  // 1. Nothing to do: no flag, no marker. No marker file is created either.
  await launch();
  assert.equal(migration.legacyTravelFlightsMigrationPlan(), 'none');
  assert.equal(fs.existsSync(MARKER), false);
  ok('a person who never installed Travel Flights is left alone (no marker written)');

  // 2. Not subscribed: stop for good, clear the flag so the card reads Install.
  setLegacyFlag(true);
  assert.equal(migration.legacyTravelFlightsMigrationPlan(), 'migrate');
  entitlement = 'inactive';
  await launch();
  assert.equal(marker()?.status, 'needs_user');
  assert.equal(marker()?.lastError?.code, 'subscription_required');
  assert.equal(flag(), false, 'the stale flag must not keep the card saying Installed');
  assert.equal(readAppInstallState(ID).status, 'absent');
  await launch();
  assert.equal(marker()?.attempts, 1, 'needs_user must not retry on later launches');
  ok('without a subscription: needs_user, flag cleared, no install, no retry');

  // 3. Entitlement service unreachable: transient. Flag cleared, but the
  // marker stays pending so a later launch retries even with no flag left.
  resetMarker();
  setLegacyFlag(true);
  entitlement = 'unreachable';
  await launch();
  assert.equal(marker()?.status, 'pending');
  assert.equal(marker()?.attempts, 1);
  assert.equal(marker()?.lastError?.code, 'subscription_unavailable');
  assert.equal(flag(), false);
  assert.equal(migration.legacyTravelFlightsMigrationPlan(), 'migrate', 'a pending marker retries without the flag');
  await launch();
  assert.equal(marker()?.attempts, 2);
  ok('entitlement unreachable: pending, flag cleared, retried on the next launch');

  // 4. Bounded: after MAX_ATTEMPTS the migration gives up and says so.
  resetMarker({ status: 'pending', attempts: 5 });
  assert.equal(migration.legacyTravelFlightsMigrationPlan(), 'give-up');
  await launch();
  assert.equal(marker()?.status, 'needs_user');
  assert.equal(marker()?.attempts, 5);
  ok('gives up after 5 attempts (needs_user) instead of retrying forever');

  // 5. No package resolvable (registry not reachable from this scratch
  // setup / engine checkout not configured): a transient, pending failure.
  resetMarker();
  setLegacyFlag(true);
  entitlement = 'active';
  delete process.env.CORTEX_APP_SOURCE_TRAVEL_FLIGHTS;
  process.env.APP_STORE_PACKAGE_REGISTRY_URL = 'https://registry.invalid/api/appstore/registry/v1';
  await launch();
  assert.equal(marker()?.status, 'pending');
  assert.ok(marker()?.lastError?.code.startsWith('registry_') || marker()?.lastError?.code.startsWith('package_'), JSON.stringify(marker()));
  assert.equal(flag(), false);
  delete process.env.APP_STORE_PACKAGE_REGISTRY_URL;
  ok(`package unresolvable (${marker()?.lastError?.code}): pending, flag cleared`);

  // 6. A person who installed it themselves meanwhile: the marker is closed.
  // Simulated with a recorded install state; the real one is scenario 7.
  resetMarker({ status: 'pending', attempts: 1 });
  const statePath = appPaths(ID).stateFile;
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  atomicWriteJson(statePath, {
    schemaVersion: 1, id: ID, status: 'installed', version: '0.2.0', updatedAt: new Date().toISOString(),
  });
  assert.equal(migration.legacyTravelFlightsMigrationPlan(), 'mark-done');
  await launch();
  assert.equal(marker()?.status, 'done');
  fs.rmSync(appPaths(ID).root, { recursive: true, force: true });
  ok('an install made by hand closes a pending marker (done)');

  // 7. The real thing: a legacy flag becomes a working engine install.
  if (INSTALL) {
    assert.ok(fs.existsSync(path.join(APP_DIR, 'cortex-app.json')), `no app checkout at ${APP_DIR}`);
    resetMarker();
    setLegacyFlag(true);
    entitlement = 'active';
    process.env.CORTEX_APPSTORE_ENGINE = '1';
    process.env.CORTEX_APP_SOURCE_TRAVEL_FLIGHTS = APP_DIR;
    const started = Date.now();
    await launch();
    assert.equal(marker()?.status, 'done', JSON.stringify(marker()));
    assert.equal(readAppInstallState(ID).status, 'installed');
    assert.equal(flag(), true, 'the engine records the flag on success');
    const spec = installedAppMcpSpecs().find((entry: { name: string }) => entry.name === ID);
    assert.ok(spec, 'the installed package must contribute its MCP to turns');
    assert.ok(fs.existsSync(path.join(appPaths(ID).current, 'node_modules', '@modelcontextprotocol', 'sdk')));
    assert.ok(fs.readdirSync(path.join(appPaths(ID).data, 'ms-playwright')).some((name) => name.startsWith('chromium')));
    ok(`legacy flag → engine install in ${Math.round((Date.now() - started) / 1000)}s: MCP registered, deps in current/, Chromium in data/`);

    const tools = await listTools(spec!);
    assert.ok(tools.includes('plan_good_trip') && tools.includes('search_flexible_dates'), tools.join(', '));
    ok(`the migrated MCP answers tools/list (${tools.length} tools)`);

    // MCP-UI host round trip against this same installed package.
    const ui = spawnSync('bun', ['scripts/verify-mcp-ui.ts'], { cwd: REPO_ROOT, env: process.env, encoding: 'utf8' });
    const out = `${ui.stdout}${ui.stderr}`;
    assert.equal(ui.status, 0, out.slice(-1500));
    assert.match(out, /live addon round-trip/);
    ok('verify-mcp-ui live round trip passes against the migrated package');

    await launch();
    assert.equal(migration.legacyTravelFlightsMigrationPlan(), 'none');
    ok('a later launch does nothing');
  } else {
    console.log('skip - real install (set VERIFY_TRAVEL_FLIGHTS_INSTALL=1)');
  }
} catch (error) {
  console.error(`\nverify failed; scratch state kept at ${root}`);
  throw error;
}

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${passed} legacy Travel Flights migration checks passed.`);

function listTools(spec: { nodeBin: string; serverPath: string; env: Record<string, string> }): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(spec.nodeBin, [spec.serverPath], { env: spec.env as NodeJS.ProcessEnv, stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { child.kill(); reject(new Error('MCP timed out')); }, 30_000);
    let buffer = '';
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      for (const line of buffer.split('\n')) {
        if (!line.trim()) continue;
        let message: any;
        try { message = JSON.parse(line); } catch { continue; }
        if (message.id === 1) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`);
        if (message.id === 2) {
          clearTimeout(timer);
          child.kill();
          resolve(message.result.tools.map((tool: { name: string }) => tool.name));
        }
      }
      buffer = buffer.endsWith('\n') ? '' : buffer.slice(buffer.lastIndexOf('\n') + 1);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'verify', version: '1' } } })}\n`);
  });
}
