import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * The manifest-driven App Store routes, exercised as handlers.
 *
 * Registry-backed packages are visible without the local-development flag;
 * local checkout overrides remain explicitly gated.
 */

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PACKAGE_DIR = path.join(REPO_ROOT, 'fixtures', 'cortex-app-probe');
const APP_STORE_PANEL_SOURCE = fs.readFileSync(path.join(REPO_ROOT, 'components', 'appstore', 'AppStorePanel.tsx'), 'utf8');
if (!/status\.state === 'success'[\s\S]{0,300}await refreshUpdate\(product\.id\);[\s\S]{0,80}return;/.test(APP_STORE_PANEL_SOURCE)) {
  throw new Error('A completed manifest lifecycle operation must refresh the receipt-backed Store card before returning.');
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-routes-verify-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'checkout');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
// Nothing real may be contacted; the stub below answers instead.
process.env.APP_STORE_SUBSCRIPTION_URL = 'https://subscription.invalid/appstore';
process.env.BUILDER_PASS_VERIFY_URL = 'https://subscription.invalid/builder';
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });
fs.mkdirSync(process.env.CORTEX_DATA_DIR, { recursive: true });
fs.writeFileSync(
  path.join(process.env.CORTEX_DATA_DIR, 'appstore-subscription.json'),
  JSON.stringify({ whopLicenseKey: 'C-ROUTES-000001' }),
  { mode: 0o600 },
);
// The App Store gate needs a Builder Pass.
fs.writeFileSync(path.join(process.env.CORTEX_DATA_DIR, 'builder-pass.json'), JSON.stringify({ licenseKey: 'B-ROUTES-000001' }), { mode: 0o600 });

const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  // The route regression below owns a local supervised service. Keep all
  // non-loopback requests hermetic while allowing the service probe/open calls
  // to reach that test child.
  if (url.startsWith('http://127.0.0.1:')) return realFetch(input, init);
  if (!url.includes('subscription.invalid')) return new Response('not found', { status: 404 });
  if (String(init?.body || '').includes('"licenseKey":"B-ROUTES')) {
    return new Response(JSON.stringify({ ok: true, valid: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return new Response(JSON.stringify({
    ok: true,
    status: {
      configured: true,
      checkoutConfigured: true,
      subscribed: true,
      status: 'active',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      cancelAtPeriodEnd: false,
      manageUrl: null,
      checkedAt: new Date().toISOString(),
    },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (body: unknown) => new Request('http://127.0.0.1/x', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

async function main(): Promise<void> {
  const status = await import('../app/api/appstore/apps/[id]/status/route');
  const install = await import('../app/api/appstore/apps/[id]/install/route');
  const config = await import('../app/api/appstore/apps/[id]/config/route');
  const surface = await import('../app/api/appstore/apps/[id]/surface/route');
  const settings = await import('../app/api/appstore/apps/[id]/settings/route');
  const update = await import('../app/api/appstore/apps/[id]/update/route');
  const { __resetOperationsForTest } = await import('../lib/appstore/engine/operations');
  const { getOperation } = await import('../lib/appstore/engine/operations');
  const { __setEngineBindingsForTest } = await import('../lib/appstore/engine/bindings');
  const { ensureAppSecrets } = await import('../lib/appstore/engine/secrets');
  const { appPaths } = await import('../lib/appstore/paths');
  const { readAppInstallState } = await import('../lib/appstore/state');
  const { readCortexAppManifest } = await import('../lib/appstore/manifest');

  // -------------------------------------------------------------------------
  // With no local override and no registry entry, the app is not found.
  // -------------------------------------------------------------------------
  delete process.env.CORTEX_APPSTORE_ENGINE;
  for (const [label, response] of [
    ['status', await status.GET(new Request('http://127.0.0.1/x'), params('probe'))],
    ['install', await install.POST(post({ action: 'install' }), params('probe'))],
    ['config', await config.GET(new Request('http://127.0.0.1/x'), params('probe'))],
  ] as const) {
    assert(response.status === 404, `${label} must be absent from the unavailable registry, got ${response.status}.`);
  }

  process.env.CORTEX_APPSTORE_ENGINE = '1';

  // -------------------------------------------------------------------------
  // On, but with no local source configured, so registry resolution remains authoritative.
  // -------------------------------------------------------------------------
  delete process.env.CORTEX_APP_SOURCE_PROBE;
  const unconfigured = await status.GET(new Request('http://127.0.0.1/x'), params('probe'));
  assert(unconfigured.status === 404, 'An app with no source configured is not found.');
  assert(
    (await unconfigured.json()).code === 'registry_http_error',
    'The failure names the unavailable registry rather than inventing a local source.',
  );

  // A path traversal in the id must never reach the filesystem.
  const nasty = await status.GET(new Request('http://127.0.0.1/x'), params('../../etc'));
  assert(nasty.status === 400, `An unsafe app id is refused, got ${nasty.status}.`);

  process.env.CORTEX_APP_SOURCE_PROBE = PACKAGE_DIR;

  // A source whose manifest claims a different app installs one product under
  // another's identity, so it is refused.
  const wrongDir = fs.mkdtempSync(path.join(root, 'wrong-'));
  fs.copyFileSync(path.join(PACKAGE_DIR, 'cortex-app.json'), path.join(wrongDir, 'cortex-app.json'));
  process.env.CORTEX_APP_SOURCE_OPENBOT = wrongDir;
  const mismatched = await status.GET(new Request('http://127.0.0.1/x'), params('openbot'));
  assert((await mismatched.json()).code === 'package_id_mismatch', 'A manifest claiming another app is refused.');
  delete process.env.CORTEX_APP_SOURCE_OPENBOT;

  // -------------------------------------------------------------------------
  // Status.
  // -------------------------------------------------------------------------
  const ok = await status.GET(new Request('http://127.0.0.1/x'), params('probe'));
  assert(ok.status === 200, `Status answers once configured, got ${ok.status}.`);
  const body = await ok.json();
  assert(body.name === 'Probe' && body.version === '1.0.0', 'Status reports the manifest.');
  assert(body.install.status === 'absent', 'An uninstalled app reads as absent.');
  assert(body.operation.state === 'idle', 'No operation is running.');
  assert(body.trust === 'local-checkout', 'A developer checkout is never reported as registry-verified.');

  // -------------------------------------------------------------------------
  // Config: settings are readable and writable, generated secrets are neither.
  // -------------------------------------------------------------------------
  const manifest = readCortexAppManifest(path.join(PACKAGE_DIR, 'cortex-app.json'))!;
  const secrets = ensureAppSecrets('probe', manifest.install.secrets);
  assert(secrets.PROBE_TOKEN.length > 0, 'The fixture has a generated secret to hide.');

  const written = await config.POST(post({ settings: { theme: 'dark' } }), params('probe'));
  assert(written.status === 200, `Ordinary settings are writable, got ${written.status}.`);

  const read = await config.GET(new Request('http://127.0.0.1/x'), params('probe'));
  const configBody = await read.json();
  assert(configBody.settings.theme === 'dark', 'A written setting reads back.');
  assert(!('PROBE_TOKEN' in configBody.settings), 'A generated secret must never be served over HTTP.');
  assert(
    !JSON.stringify(configBody).includes(secrets.PROBE_TOKEN),
    'The secret value must appear nowhere in the response.',
  );
  assert(
    configBody.secrets.some((s: { name: string; present: boolean }) => s.name === 'PROBE_TOKEN' && s.present),
    'A settings screen still learns the secret exists.',
  );

  const reserved = await config.POST(post({ settings: { PROBE_TOKEN: 'mine-now' } }), params('probe'));
  assert(reserved.status === 409, `Overwriting a generated secret is refused, got ${reserved.status}.`);
  assert((await reserved.json()).code === 'settings_key_reserved', 'The refusal names the reason.');

  // -------------------------------------------------------------------------
  // Install: starts, answers immediately, refuses a second run.
  // -------------------------------------------------------------------------
  // Recording bindings, so asserting "an install starts" does not leave a real
  // image build running on the machine under test.
  const commands: string[] = [];
  __setEngineBindingsForTest({
    run: async (command, args, options) => {
      commands.push(`${command} ${args[0] ?? ''}`);
      options.onOutput?.('stdout', `REAL ${command} ${args.join(' ')}\n`);
      return { code: 0, stdout: `${command} 99.0.0`, stderr: '' };
    },
    fetchSource: async ({ destination }) => { fs.mkdirSync(destination, { recursive: true }); },
    isPortFree: async () => true,
    httpProbe: async () => 200,
    health: { timeoutMs: 50, intervalMs: 1, sleep: async () => {} },
  });

  __resetOperationsForTest();
  const started = await install.POST(post({ action: 'install' }), params('probe'));
  assert(started.status === 202, `An install is accepted and runs in the background, got ${started.status}.`);
  assert((await started.json()).operation.state === 'running', 'The operation is reported as running.');

  const second = await install.POST(post({ action: 'install' }), params('probe'));
  assert(second.status === 409, `A concurrent install is refused, got ${second.status}.`);
  assert((await second.json()).code === 'operation_in_progress', 'The refusal names the running operation.');

  const bogus = await install.POST(post({ action: 'destroy' }), params('probe'));
  assert(bogus.status === 400, 'An unknown action is refused.');

  // Let the started install finish against the recording bindings, then confirm
  // the route really drove the engine rather than only reporting that it had.
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert(
    commands.some((line) => line.startsWith('docker compose')),
    `The route drives the real engine. Saw: ${commands.join(' | ')}`,
  );
  const installLogPath = path.join(process.env.CORTEX_DATA_DIR!, 'logs', 'install-probe.log');
  const installLog = fs.readFileSync(installLogPath, 'utf8');
  assert(installLog.includes('[install] started'), 'A generic install writes its persistent product log.');
  assert(installLog.includes('[install] package source: local-checkout'), 'The log identifies a local checkout install.');
  assert(installLog.includes(`[install] local checkout directory: ${PACKAGE_DIR}`), 'The log records the exact local checkout path.');
  assert(installLog.includes('[install] install strategy: docker-compose'), 'The log records the manifest install strategy.');
  assert(installLog.includes('[install] [stdout] REAL '), 'The persistent product log contains real command output.');
  assert(installLog.includes('[install] succeeded'), 'The persistent product log records completion.');
  assert(
    !fs.existsSync(path.join(process.env.CORTEX_PROJECT_DIR!, 'logs', 'install-probe.log')),
    'A development project checkout must not own App Store install logs.',
  );
  __setEngineBindingsForTest();

  // -------------------------------------------------------------------------
  // Service control. The engine could always start and stop these; until now
  // nothing exposed it, so an app that stopped could not be started again
  // without reinstalling.
  // -------------------------------------------------------------------------
  const service = await import('../app/api/appstore/apps/[id]/service/route');
  const { writeAppInstallState } = await import('../lib/appstore/state');

  // The install started earlier in this file may have finished by now, so the
  // state is set explicitly rather than assumed — a test that depends on
  // whether a background operation has landed yet is a test that flakes.
  writeAppInstallState('probe', { status: 'absent' });
  const notInstalled = await service.POST(post({ action: 'start' }), params('probe'));
  assert(notInstalled.status === 409, `Starting an uninstalled app is refused, got ${notInstalled.status}.`);
  assert((await notInstalled.json()).code === 'not_installed', 'The refusal names the reason.');

  writeAppInstallState('probe', { status: 'installed', version: '1.0.0', ports: { probe: 4900 } });

  // The renderer can restart without retaining its legacy installedProducts
  // flag. The card must instead recognize the settled package receipt.
  const updateStatus = await update.GET(new Request('http://127.0.0.1/x'), params('probe'));
  assert(updateStatus.status === 200, `The disk-only update status answers, got ${updateStatus.status}.`);
  const updateBody = await updateStatus.json();
  assert(updateBody.installed === true, 'A settled package receipt marks the App Store card installed.');
  assert(updateBody.installedVersion === '1.0.0', 'The package receipt exposes its installed version.');

  const listed = await service.GET(new Request('http://127.0.0.1/x'), params('probe'));
  assert(listed.status === 200, `Service status answers, got ${listed.status}.`);
  const services = (await listed.json()).services as Array<{ id: string; supervised: boolean; port: number | null }>;
  assert(services.length === 1 && services[0]!.id === 'probe', 'The declared service is listed.');
  assert(services[0]!.port === 4900, 'The recorded port is reported, not the range.');
  // The probe fixture is a compose stack: compose owns its containers, and a
  // second owner is how one signals what the other thinks it manages.
  assert(services[0]!.supervised === false, 'A compose service is not supervised by Cortex.');

  const unsupervised = await service.POST(post({ action: 'start' }), params('probe'));
  assert(unsupervised.status === 409, `Starting a compose service is refused, got ${unsupervised.status}.`);
  assert((await unsupervised.json()).code === 'not_supervised', 'The refusal says who owns it.');

  const badAction = await service.POST(post({ action: 'restart' }), params('probe'));
  assert(badAction.status === 400, 'An unknown action is refused.');

  const unknownService = await service.POST(post({ action: 'stop', service: 'nope' }), params('probe'));
  assert(unknownService.status === 404, 'An undeclared service is not found.');

  // -------------------------------------------------------------------------
  // A service_busy uninstall is a refusal, not a loss of the local install.
  // The App Store must still be able to reopen the preserved service so the
  // user can stop the active work and retry the same uninstall.
  // -------------------------------------------------------------------------
  const barrierId = 'route-barrier';
  const barrierDir = path.join(root, barrierId);
  fs.cpSync(PACKAGE_DIR, barrierDir, { recursive: true });
  const barrierManifestRaw = JSON.parse(fs.readFileSync(path.join(barrierDir, 'cortex-app.json'), 'utf8')) as Record<string, unknown>;
  barrierManifestRaw.id = barrierId;
  barrierManifestRaw.install = { strategy: 'package-only' };
  barrierManifestRaw.run = {
    managed: {
      services: [{
        id: 'barrier', healthPath: '/health', portRange: [4990, 4999], portEnv: 'BARRIER_PORT',
        start: { cmd: process.execPath, args: ['barrier-server.mjs', '${PORT}'] },
      }],
    },
  };
  barrierManifestRaw.surfaces = {
    window: { title: 'Route Barrier', service: 'barrier', openPath: '/open' },
    settings: { entry: 'settings/index.html', title: 'Route Barrier Settings', service: 'barrier' },
    mcp: [],
  };
  barrierManifestRaw.permissions = [];
  fs.writeFileSync(path.join(barrierDir, 'cortex-app.json'), JSON.stringify(barrierManifestRaw));
  fs.writeFileSync(path.join(barrierDir, 'barrier-server.mjs'), `import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
const port = Number(process.argv[2]);
const data = process.env.CORTEX_APP_DATA_DIR;
const idleFile = path.join(data, 'idle');
const response = (res, status, body, type = 'application/json') => {
  const bytes = Buffer.from(body);
  res.writeHead(status, { 'content-type': type, 'content-length': bytes.length });
  res.end(bytes);
};
const server = http.createServer((req, res) => {
  if (req.url === '/health' && req.method === 'GET') {
    const active = !fs.existsSync(idleFile);
    return response(res, 200, JSON.stringify({ ok: true, shutdown: { schemaVersion: 1, state: active ? 'recording' : 'idle', blocking: active, recordingCount: active ? 1 : 0 } }));
  }
  if (req.url === '/open' && req.method === 'POST') return response(res, 200, JSON.stringify({ openUrl: 'http://127.0.0.1:' + port + '/index.html' }));
  if (req.url === '/stop' && req.method === 'POST') { fs.writeFileSync(idleFile, 'stopped\\n'); return response(res, 200, JSON.stringify({ state: 'idle' })); }
  if (req.url === '/index.html' && req.method === 'GET') return response(res, 200, '<!doctype html><title>Route Barrier</title>', 'text/html; charset=utf-8');
  return response(res, 404, '{}');
});
server.listen(port, '127.0.0.1');
`);
  process.env.CORTEX_APP_SOURCE_ROUTE_BARRIER = barrierDir;
  __resetOperationsForTest();
  const waitForOperation = async (id: string): Promise<ReturnType<typeof getOperation>> => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const current = getOperation(id);
      if (current.state !== 'running') return current;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`Timed out waiting for ${id} App Store operation.`);
  };

  const barrierInstall = await install.POST(post({ action: 'install' }), params(barrierId));
  assert(barrierInstall.status === 202, `Barrier install must be accepted, got ${barrierInstall.status}.`);
  const installedOperation = await waitForOperation(barrierId);
  assert(installedOperation.state === 'success', `Barrier install failed: ${installedOperation.error?.message ?? 'unknown error'}.`);
  const barrierState = readAppInstallState(barrierId);
  assert(barrierState.status === 'installed', 'Barrier service must be installed before active uninstall.');

  const refused = await install.POST(post({ action: 'uninstall' }), params(barrierId));
  assert(refused.status === 202, `Active uninstall must be accepted for background processing, got ${refused.status}.`);
  const refusedOperation = await waitForOperation(barrierId);
  assert(refusedOperation.state === 'error' && refusedOperation.error?.code === 'service_busy', 'Active uninstall must remain a service_busy refusal.');
  assert(readAppInstallState(barrierId).status === 'installed', 'service_busy must preserve the locally installed state.');
  assert(fs.existsSync(appPaths(barrierId).current), 'service_busy must preserve the current app tree.');

  const reopened = await surface.POST(post({ surface: 'window' }), params(barrierId));
  assert(reopened.status === 200, `Window surface must reconnect after service_busy, got ${reopened.status}.`);
  const reopenedBody = await reopened.json();
  assert(typeof reopenedBody.url === 'string' && reopenedBody.url.endsWith('/index.html'), 'Window surface returned no preserved loopback URL.');
  const settingsRedirect = await settings.GET(new Request('http://127.0.0.1/x'), params(barrierId));
  assert(settingsRedirect.status === 307, `Settings must reconnect after service_busy, got ${settingsRedirect.status}.`);

  const barrierPort = readAppInstallState(barrierId).ports.barrier;
  assert(Number.isInteger(barrierPort), 'Barrier install did not record a service port.');
  const stopped = await realFetch(`http://127.0.0.1:${barrierPort}/stop`, { method: 'POST' });
  assert(stopped.ok, 'The barrier Stop simulation must transition the service to idle.');
  const retried = await install.POST(post({ action: 'uninstall' }), params(barrierId));
  assert(retried.status === 202, `Idle uninstall retry must be accepted, got ${retried.status}.`);
  const retryOperation = await waitForOperation(barrierId);
  assert(retryOperation.state === 'success', `Idle uninstall retry failed: ${retryOperation.error?.message ?? 'unknown error'}.`);
  assert(!fs.existsSync(appPaths(barrierId).root), 'Successful retry must remove the preserved app root.');
  delete process.env.CORTEX_APP_SOURCE_ROUTE_BARRIER;

  console.log('verify:appstore-routes OK');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
