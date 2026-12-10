import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';

/**
 * A REAL install of GitNexus, driven through the route the Store button calls.
 *
 * Real npm install of the pinned release, real adapter run against the real
 * minified bundle, real `gitnexus serve` process, real health probe. Only the
 * subscription check is stubbed, and only for its own URL.
 *
 * It installs under the engine's own root and never touches `apps/gitnexus`,
 * where the legacy installer keeps a live 1.1 GB install.
 *
 *   CORTEX_APP_SOURCE_GITNEXUS=/path/to/cortex-app-gitnexus \
 *     bun scripts/gitnexus-fullflow-live.ts
 */

process.env.CORTEX_APPSTORE_ENGINE = '1';
process.env.APP_STORE_SUBSCRIPTION_URL = 'https://subscription.invalid/appstore';

const PACKAGE_DIR = process.env.CORTEX_APP_SOURCE_GITNEXUS;
const stamp = () => new Date().toISOString().slice(11, 19);
const log = (message: string) => console.log(`[${stamp()}] ${message}`);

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
  if (!PACKAGE_DIR) throw new Error('Set CORTEX_APP_SOURCE_GITNEXUS to the app checkout.');

  const { appPaths } = await import('../lib/appstore/paths');
  const paths = appPaths('gitnexus');

  // The legacy install is live and serving. Refuse to run if the engine would
  // land on top of it — this collision already cost one product its containers.
  const legacy = path.join(process.env.HOME!, '.cortex-ai-sessions-w3i', 'apps', 'gitnexus');
  if (paths.root === legacy || paths.root.startsWith(`${legacy}${path.sep}`)) {
    throw new Error(`The engine root ${paths.root} is inside the legacy install. Refusing to run.`);
  }
  log(`engine root ${paths.root} (legacy install at ${legacy} untouched)`);

  const route = await import('../app/api/appstore/install/route');
  const post = (action: string) => route.POST(new Request('http://127.0.0.1/api/appstore/install', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ productId: 'gitnexus', action }),
  }));
  const status = () => route.GET(new Request('http://127.0.0.1/api/appstore/install?productId=gitnexus'));

  log('clicking Install');
  const started = await post('install');
  if (started.status !== 200) throw new Error(`install refused (${started.status}): ${await started.text()}`);

  let last = '';
  for (;;) {
    await new Promise((resolve) => { setTimeout(resolve, 3000); });
    const snapshot = await (await status()).json();
    const line = `${snapshot.progress}% ${snapshot.phase}`;
    if (line !== last) { log(line); last = line; }
    if (snapshot.state === 'error') throw new Error(snapshot.error ?? 'install failed');
    if (snapshot.state === 'success') break;
  }

  const state = JSON.parse(fs.readFileSync(paths.stateFile, 'utf8'));
  const controlPort = state.ports.control as number;
  log(`installed: version ${state.version}, control port ${controlPort}`);

  log('--- evidence ---');
  const cli = path.join(paths.current, 'node_modules', 'gitnexus', 'dist', 'cli', 'index.js');
  log(`pinned CLI on disk: ${fs.existsSync(cli)}`);

  const engine = await import('../lib/appstore/engine');
  log(`supervised control process: pid ${engine.servicePid('gitnexus', 'control')}`);
  const opened = await realFetch(`http://127.0.0.1:${controlPort}/api/open`, { method: 'POST' });
  const openPayload = await opened.json() as { openUrl: string };
  const health = await realFetch(openPayload.openUrl);
  log(`explorer answered at ${openPayload.openUrl}: HTTP ${health.status}`);

  // The adapter rewrote the upstream bundle: a patched entry is what proves it.
  const assets = path.join(paths.current, 'node_modules', 'gitnexus', 'web', 'assets');
  const patched = fs.existsSync(assets)
    ? fs.readdirSync(assets).filter((name) => name.startsWith('index-cortex-'))
    : [];
  log(`adapter output: ${patched.length ? patched.join(', ') : 'NONE — the web patch did not run'}`);

  log('--- tearing down ---');
  const down = await post('uninstall');
  log(`uninstall accepted: ${down.status}`);
  for (;;) {
    await new Promise((resolve) => { setTimeout(resolve, 2000); });
    const snapshot = await (await status()).json();
    if (snapshot.state === 'error') throw new Error(`uninstall failed: ${snapshot.error}`);
    if (snapshot.state === 'success' || snapshot.state === 'idle') break;
  }
  log(`engine root removed: ${!fs.existsSync(paths.root)}`);
  const listener = spawnSync('lsof', ['-nP', `-iTCP:${controlPort}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).stdout.trim();
  log(`still listening on ${controlPort}: ${listener || '(nobody)'}`);
  log(`legacy install intact: ${fs.existsSync(legacy)}`);

  console.log('\nFULL FLOW OK');
}

main()
  .catch((error) => {
    console.error(`\nFULL FLOW FAILED: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    // Never leave a supervised process behind because the harness itself broke.
    try {
      const engine = await import('../lib/appstore/engine');
      await engine.stopService('gitnexus', 'control');
    } catch { /* nothing was started */ }
  });
