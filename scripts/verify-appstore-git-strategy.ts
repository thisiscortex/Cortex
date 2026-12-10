import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * The git-pin strategy.
 *
 * `verify:appstore-npm-strategy` proves a pinned PACKAGE; this proves a pinned
 * CHECKOUT — the shape for an upstream that publishes source and nothing else.
 *
 * The git fetch is stubbed, because `gitFetchSource` is proved separately and a
 * real clone would reach the network for no extra information. Everything
 * downstream of the checkout is real: the adapter really runs and really checks
 * the tree is on disk before it does, and the service is really spawned from a
 * file that only exists because the source was fetched. That last one is the
 * property the strategy exists for — a strategy that "succeeded" into an empty
 * directory must not produce a running install.
 */

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PACKAGE_DIR = path.join(REPO_ROOT, 'fixtures', 'cortex-app-checkout');

const tempBase = process.platform === 'win32' ? os.tmpdir() : '/tmp';
const root = fs.mkdtempSync(path.join(tempBase, 'cxgit-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'checkout');
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function rejects(run: () => Promise<unknown>, code: string, message: string): Promise<void> {
  try {
    await run();
  } catch (error) {
    const actual = (error as { code?: string }).code;
    assert(actual === code, `${message} Expected code "${code}", got "${actual}" (${(error as Error).message}).`);
    return;
  }
  throw new Error(`${message} It resolved instead of failing with "${code}".`);
}

/** A stub fetch that writes what a real clone of this pin would have written. */
const SERVER = `
import http from 'node:http';
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  // Echo the generated secret's LENGTH, never its value: proof the engine's
  // environment reached the process without putting a secret in a test log.
  res.end(JSON.stringify({ ok: true, token: (process.env.CHECKOUT_TOKEN || '').length }));
}).listen(port, '127.0.0.1');
`;

async function main(): Promise<void> {
  const engine = await import('../lib/appstore/engine');
  const { readCortexAppManifest, validateCortexAppManifest } = await import('../lib/appstore/manifest');
  const { appPaths } = await import('../lib/appstore/paths');
  const { loadSettings } = await import('../lib/settings');

  const manifest = readCortexAppManifest(path.join(PACKAGE_DIR, 'cortex-app.json'));
  assert(manifest, 'The checkout fixture manifest is missing.');
  assert(manifest.install.strategy === 'git-pin', 'This fixture exercises git-pin.');
  assert(manifest.install.sources.length === 1, 'The fixture pins exactly one source.');

  // -------------------------------------------------------------------------
  // Validation: a git-pin manifest that cannot possibly work is refused up
  // front, rather than failing five phases later.
  // -------------------------------------------------------------------------
  const raw = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'cortex-app.json'), 'utf8'));

  const withoutSources = structuredClone(raw);
  delete withoutSources.install.sources;
  let refused = false;
  try { validateCortexAppManifest(withoutSources); } catch (error) {
    refused = (error as { code?: string }).code === 'manifest_strategy_incomplete';
  }
  assert(refused, 'A git-pin manifest with no sources must be refused by the validator.');

  const withoutGit = structuredClone(raw);
  withoutGit.install.preflight = ['node>=20'];
  refused = false;
  try { validateCortexAppManifest(withoutGit); } catch (error) {
    refused = (error as { code?: string }).code === 'manifest_preflight_missing_git';
  }
  assert(refused, 'A git-pin manifest that does not preflight git must be refused: git is how it installs.');

  const withNpmBlock = structuredClone(raw);
  withNpmBlock.install.npm = { package: 'left-pad', version: '1.3.0' };
  refused = false;
  try { validateCortexAppManifest(withNpmBlock); } catch (error) {
    refused = (error as { code?: string }).code === 'manifest_strategy_mismatch';
  }
  assert(refused, 'A git-pin manifest must not be allowed to carry another strategy\'s block.');

  // -------------------------------------------------------------------------
  // An empty checkout must fail the install, not produce one.
  // -------------------------------------------------------------------------
  await rejects(
    () => engine.installApp({
      manifest,
      packageDir: PACKAGE_DIR,
      bindings: {
        run: async (command) => ({ code: 0, stdout: `${command} 99.0.0`, stderr: '' }),
        // A fetch that resolves but writes nothing: exactly what a repository
        // serving an empty tree, or a half-failed checkout, leaves behind.
        fetchSource: async ({ destination }) => {
          fs.mkdirSync(path.join(destination, '.git'), { recursive: true });
        },
        health: { timeoutMs: 2_000, intervalMs: 100 },
      },
    }),
    'git_pin_checkout_empty',
    'An empty pinned checkout must fail the install.',
  );
  assert(
    !('checkout' in loadSettings().installedProducts),
    'A failed install must not tell the rest of Cortex the product is installed.',
  );

  // -------------------------------------------------------------------------
  // The real install.
  // -------------------------------------------------------------------------
  const calls: Array<{ command: string; args: string[]; env?: Record<string, string> }> = [];
  const fetched: string[] = [];

  const state = await engine.installApp({
    manifest,
    packageDir: PACKAGE_DIR,
    bindings: {
      run: async (command, args, options) => {
        calls.push({ command, args: [...args], env: options.env });
        // Preflight is stubbed; the ADAPTER is not. Stubbing it too would make
        // every assertion below about the adapter a statement about this stub —
        // the fixture's adapter refuses to write its receipt unless the pinned
        // checkout is already on disk, and that ordering is the thing under
        // test.
        if (command === 'node' && args.length === 1 && String(args[0]).endsWith('adapter.mjs')) {
          const result = spawnSync(process.execPath, [String(args[0])], {
            cwd: options.cwd,
            env: { ...process.env, ...options.env },
            encoding: 'utf8',
          });
          return { code: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
        }
        return { code: 0, stdout: `${command} 99.0.0`, stderr: '' };
      },
      fetchSource: async ({ source, destination }) => {
        fetched.push(`${source.repo}@${source.commit}`);
        fs.mkdirSync(destination, { recursive: true });
        fs.writeFileSync(path.join(destination, 'server.mjs'), SERVER);
      },
      // Real ports, real HTTP: the service under test is real.
      health: { timeoutMs: 15_000, intervalMs: 200 },
    },
  });

  assert(state.status === 'installed', `The git-pin install must finish, got ${state.status}.`);
  assert(state.strategy === 'git-pin', `The recorded strategy must be git-pin, got ${state.strategy}.`);
  assert(
    fetched[0] === 'https://example.invalid/upstream.git@0123456789abcdef0123456789abcdef01234567',
    `The engine must fetch the exact pin. Saw: ${fetched.join(', ')}`,
  );
  assert(loadSettings().installedProducts.checkout === true, 'A finished install must set the installed flag.');

  const paths = appPaths('checkout');

  // -------------------------------------------------------------------------
  // No package manager was involved. git-pin installs a tree, nothing else.
  // -------------------------------------------------------------------------
  assert(
    !calls.some((call) => call.command === 'npm' || call.command === 'docker'),
    `git-pin must not shell out to a package manager. Saw: ${calls.map((c) => c.command).join(', ')}`,
  );
  const preflight = calls.filter((call) => call.args[0] === '--version').map((call) => call.command);
  assert(preflight.includes('git'), `Preflight must probe git. Saw: ${preflight.join(', ')}`);

  // -------------------------------------------------------------------------
  // The adapter is the dependency-install hook, and it runs AFTER the checkout.
  // -------------------------------------------------------------------------
  const receiptPath = path.join(paths.current, 'cortex', '.adapter-ran.json');
  assert(fs.existsSync(receiptPath), 'The adapter must have run.');
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  assert(receipt.sawCheckout === true, 'The adapter must see the pinned checkout already on disk.');
  const adapterCall = calls.find((call) => call.command === 'node' && call.args.some((arg) => arg.endsWith('adapter.mjs')));
  assert(adapterCall?.env?.CORTEX_APP_CURRENT_DIR === paths.current, 'The adapter receives the install directory.');
  assert(/^[0-9a-f]{64}$/.test(adapterCall?.env?.CHECKOUT_TOKEN ?? ''), 'The generated secret reaches the install environment.');
  assert(!adapterCall?.env?.CORTEX_HOST_TOKEN, 'An install-time adapter must NOT be given a host token.');

  // -------------------------------------------------------------------------
  // The service really runs, out of the checkout.
  // -------------------------------------------------------------------------
  assert(fs.existsSync(path.join(paths.current, 'vendor', 'server.mjs')), 'The checkout must land where the manifest says.');
  const port = state.ports.checkout;
  assert(typeof port === 'number' && port >= 5520 && port <= 5530, `A port from the range is recorded. Saw: ${port}`);
  assert(engine.serviceRunning('checkout', 'checkout'), 'The engine must be supervising a live process.');
  const pid = engine.servicePid('checkout', 'checkout')!;

  const health = await fetch(`http://127.0.0.1:${port}/health`);
  assert(health.status === 200, `The started service answers. Saw HTTP ${health.status}.`);
  const body = await health.json() as { token: number };
  assert(body.token === 64, `The engine's environment reaches the process. Saw token length ${body.token}.`);

  // -------------------------------------------------------------------------
  // Uninstall.
  // -------------------------------------------------------------------------
  await engine.uninstallApp(manifest, {
    run: async () => ({ code: 0, stdout: '', stderr: '' }),
    fetchSource: async () => {},
  });
  assert(!engine.serviceRunning('checkout', 'checkout'), 'Uninstall must stop the service.');
  if (process.platform !== 'win32') {
    // `process.kill(pid, 0)` is not a liveness check: it succeeds for a zombie,
    // and a detached child stays one until this process reaps it.
    const psState = spawnSync('ps', ['-p', String(pid), '-o', 'stat='], { encoding: 'utf8' }).stdout.trim();
    assert(psState === '' || psState.startsWith('Z'), `Process ${pid} survived the uninstall (ps state "${psState}").`);
  }
  assert(!fs.existsSync(paths.root), 'Uninstall removes the app root, checkout and secrets included.');
  assert(!('checkout' in loadSettings().installedProducts), 'Uninstall must clear the installed flag.');

  console.log('verify:appstore-git-strategy OK');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    // `installApp` opens a host-bridge server for the spawned service to call
    // home to, and deliberately does not unref it — a real Cortex process is
    // expected to keep serving it. On the success path `uninstallApp` closes
    // it; on a failed assertion nothing would, and the script would hang after
    // printing the very error it was written to surface.
    try {
      const { stopService } = await import('../lib/appstore/engine/process-supervisor');
      await stopService('checkout', 'checkout');
    } catch { /* nothing was started */ }
    try {
      const { closeAppHostBridge } = await import('../lib/appstore/runtime-manager');
      await closeAppHostBridge('checkout');
    } catch { /* no bridge was opened */ }
    fs.rmSync(root, { recursive: true, force: true });
  });
