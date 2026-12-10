import fs from 'fs';
import path from 'path';
import { execFileSync, spawnSync } from 'child_process';

/**
 * Drive a REAL App Store install of OpenBot through the manifest-driven route.
 *
 * Everything below the Store button: the route's guards, the engine, a real git
 * clone at the pinned commit, a real `docker compose up --build`, and a real
 * health wait. Only the subscription check is stubbed, and only for its own URL.
 *
 * The stack is torn down at the end. The point is to prove the path works, not
 * to leave a second OpenBot running beside the one already on this machine.
 *
 *   CORTEX_APP_SOURCE_OPENBOT=/path/to/cortex-app-openbot \
 *     bun scripts/openbot-fullflow-live.ts
 */

const PACKAGE_DIR = process.env.CORTEX_APP_SOURCE_OPENBOT;
process.env.CORTEX_APPSTORE_ENGINE = '1';
process.env.APP_STORE_SUBSCRIPTION_URL = 'https://subscription.invalid/appstore';

const stamp = () => new Date().toISOString().slice(11, 19);
const log = (message: string) => console.log(`[${stamp()}] ${message}`);

// URL-aware, so the health probe's real fetch still reaches the real stack. A
// blanket stub would answer the health check with the subscription payload and
// declare a dead service healthy.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.includes('subscription.invalid')) {
    return new Response(JSON.stringify({
      ok: true,
      status: {
        configured: true, checkoutConfigured: true, subscribed: true, status: 'active',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        cancelAtPeriodEnd: false, manageUrl: null, checkedAt: new Date().toISOString(),
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return realFetch(input, init);
}) as typeof fetch;

async function main(): Promise<void> {
  if (!PACKAGE_DIR) throw new Error('Set CORTEX_APP_SOURCE_OPENBOT to the app checkout.');

  const licenseFile = path.join(
    process.env.CORTEX_DATA_DIR || path.join(process.env.HOME!, '.cortex-ai-sessions-w3i'),
    'appstore-subscription.json',
  );
  if (!fs.existsSync(licenseFile)) {
    fs.mkdirSync(path.dirname(licenseFile), { recursive: true });
    fs.writeFileSync(licenseFile, JSON.stringify({ whopLicenseKey: 'C-FULLFLOW-0001' }), { mode: 0o600 });
  }

  const install = await import('../app/api/appstore/apps/[id]/install/route');
  const status = await import('../app/api/appstore/apps/[id]/status/route');
  const { appPaths } = await import('../lib/appstore/paths');
  const params = { params: Promise.resolve({ id: 'openbot' }) };

  log(`installing from ${PACKAGE_DIR}`);
  const started = await install.POST(
    new Request('http://127.0.0.1/x', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'install' }),
    }),
    params,
  );
  const startBody = await started.json();
  if (started.status !== 202) throw new Error(`install refused (${started.status}): ${JSON.stringify(startBody)}`);
  log('route accepted the install, polling status');

  let last = '';
  for (;;) {
    await new Promise((resolve) => { setTimeout(resolve, 3000); });
    const snapshot = await (await status.GET(new Request('http://127.0.0.1/x'), params)).json();
    const op = snapshot.operation;
    const line = `${op.progress}% ${op.phase}`;
    if (line !== last) { log(line); last = line; }
    if (op.state === 'error') throw new Error(`${op.error?.code}: ${op.error?.message}`);
    if (op.state === 'success') {
      log(`installed: version ${snapshot.install.version}, ports ${JSON.stringify(snapshot.install.ports)}`);
      break;
    }
  }

  const paths = appPaths('openbot');
  const ports = JSON.parse(fs.readFileSync(paths.stateFile, 'utf8')).ports as Record<string, number>;

  log('--- evidence ---');
  const { composeProjectName } = await import('../lib/appstore/engine/strategy-docker');
  const project = composeProjectName('openbot');
  const ps = execFileSync('docker', ['compose', '-p', project, 'ps', '--format', '{{.Name}}\t{{.State}}\t{{.Ports}}'], { encoding: 'utf8' });
  log(`compose project ${project}:`);
  console.log(ps.trim() || '(NO CONTAINERS — the stack never started)');
  if (!ps.trim()) throw new Error('The install reported success but no container is running.');

  const health = await realFetch(`http://127.0.0.1:${ports.supervisor}/health`);
  log(`supervisor health on ${ports.supervisor}: HTTP ${health.status} ${(await health.text()).slice(0, 120)}`);

  log('tenant in data/: ' + fs.readdirSync(path.join(paths.data, 'tenant')).join(', '));
  log('upstream HEAD: ' + execFileSync('git', ['-C', path.join(paths.current, 'repo'), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim());

  log('--- tearing down ---');
  const down = await install.POST(
    new Request('http://127.0.0.1/x', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'uninstall' }),
    }),
    params,
  );
  log(`uninstall accepted: ${down.status}`);
  for (;;) {
    await new Promise((resolve) => { setTimeout(resolve, 2000); });
    const op = (await (await status.GET(new Request('http://127.0.0.1/x'), params)).json()).operation;
    if (op.state === 'error') throw new Error(`uninstall failed: ${op.error?.message}`);
    if (op.state === 'success') break;
  }
  log(`app root removed: ${!fs.existsSync(paths.root)}`);

  const survivor = spawnSync('docker', ['ps', '--filter', 'name=cortex-openbot-supervisor', '--format', '{{.Names}}'], { encoding: 'utf8' });
  log(`pre-existing stack still up: ${survivor.stdout.trim() || '(none)'}`);

  console.log('\nFULL FLOW OK');
}

main()
  .catch((error) => {
    console.error(`\nFULL FLOW FAILED: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  })
  .finally(() => {
    // Never leave a stack running because the harness itself broke. Failing
    // after `up` and before the teardown is exactly how leftovers accumulate
    // and the next run silently binds a different port.
    spawnSync('docker', ['compose', '-p', 'cortexapp-openbot', 'down', '-v', '--remove-orphans'], { stdio: 'ignore' });
    fs.rmSync(path.join(process.env.HOME!, '.cortex-ai-sessions-w3i', 'apps', 'openbot'), { recursive: true, force: true });
  });
