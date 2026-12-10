import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

/**
 * The npm-pin strategy and the process supervisor.
 *
 * `verify:appstore-engine` proves the engine against a compose stack, and
 * compose owns its containers' lifecycle. This proves the other shape: a pinned
 * package installed into a private prefix, and a service Cortex has to start
 * and supervise itself.
 *
 * The npm install is stubbed — a real one would reach the network for no extra
 * information — but the SERVICE is real. It is spawned detached, answers a real
 * health probe on the port the engine chose, and is expected to die on SIGTERM.
 * Process supervision is exactly the thing a stub cannot tell you the truth
 * about.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_DIR = path.join(REPO_ROOT, 'fixtures', 'cortex-app-serve');

const tempBase = process.platform === 'win32' ? os.tmpdir() : '/tmp';
const root = fs.mkdtempSync(path.join(tempBase, 'cxnpm-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
// The engine writes `installedProducts` now, and that file lives under
// CORTEX_PROJECT_DIR — which defaults to the working directory. Without this a
// test would edit the developer's own settings.json.
process.env.CORTEX_PROJECT_DIR = path.join(root, 'checkout');
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  const engine = await import('../lib/appstore/engine');
  const { readCortexAppManifest } = await import('../lib/appstore/manifest');
  const { appPaths } = await import('../lib/appstore/paths');
  const { readJsonFile } = await import('../lib/appstore/fs');

  const manifest = readCortexAppManifest(path.join(PACKAGE_DIR, 'cortex-app.json'));
  assert(manifest, 'The serve fixture manifest is missing.');
  assert(manifest.install.strategy === 'npm-pin', 'This fixture exercises npm-pin.');

  const paths = appPaths('serve');
  const calls: Array<{ command: string; args: string[]; env?: Record<string, string> }> = [];

  const state = await engine.installApp({
    manifest,
    packageDir: PACKAGE_DIR,
    bindings: {
      run: async (command, args, options) => {
        calls.push({ command, args: [...args], env: options.env });
        return { code: 0, stdout: `${command} 99.0.0`, stderr: '' };
      },
      fetchSource: async () => { throw new Error('This fixture declares no sources.'); },
      // Real port probing and real HTTP: the service under test is real.
      health: { timeoutMs: 15_000, intervalMs: 200 },
    },
  });

  assert(state.status === 'installed', `The npm-pin install must finish, got ${state.status}.`);

  // The engine's own state is not what the application reads. The Store card
  // and several surfaces gate on `installedProducts`, and a product the engine
  // believes it installed while Cortex believes it did not
  // is a product whose window refuses to open with "Could not start".
  const { loadSettings } = await import('../lib/settings');
  assert(
    loadSettings().installedProducts.serve === true,
    'A finished install must tell the rest of Cortex the product is installed.',
  );

  // ---------------------------------------------------------------------------
  // The install command itself.
  // ---------------------------------------------------------------------------
  const npmCall = calls.find((call) => call.command === 'npm' && call.args.includes('install'));
  assert(npmCall, `npm must be invoked. Saw: ${calls.map((c) => c.command).join(', ')}`);
  assert(
    npmCall.args[npmCall.args.indexOf('--prefix') + 1] === paths.current,
    'The package installs into the app\'s own prefix, never the global npm root.',
  );
  assert(npmCall.args.includes('left-pad@1.3.0'), `The exact pin is installed. Saw: ${npmCall.args.join(' ')}`);
  assert(npmCall.args.includes('--omit=dev'), 'A runtime install must not pull dev dependencies.');
  assert(
    npmCall.env?.SERVE_SKIP_OPTIONAL === '1',
    'install.npm.env must reach the install, or a package that needs a flag cannot be described.',
  );

  // ---------------------------------------------------------------------------
  // The service: really started, really answering, really ours.
  // ---------------------------------------------------------------------------
  const port = state.ports.serve;
  assert(typeof port === 'number' && port >= 5500 && port <= 5510, `A port from the range is recorded. Saw: ${port}`);
  assert(engine.serviceRunning('serve', 'serve'), 'The engine must be supervising a live process.');

  const pid = engine.servicePid('serve', 'serve')!;
  assert(typeof pid === 'number' && pid > 0, 'A pid is recorded.');

  const health = await fetch(`http://127.0.0.1:${port}/health`);
  assert(health.status === 200, `The started service answers. Saw HTTP ${health.status}.`);
  const body = await health.json() as { token: number };
  // 32 bytes as hex is 64 characters — proof the generated secret reached the
  // process, not just the install.
  assert(body.token === 64, `The engine's environment reaches the process. Saw token length ${body.token}.`);

  // A pid file is not proof: pids are reused. Corrupting the recorded marker
  // must make the engine disown the process rather than act on it.
  const recordPath = path.join(paths.runtime, 'serve.json');
  const record = readJsonFile<{ pid: number; marker: string }>(recordPath)!;
  fs.writeFileSync(recordPath, JSON.stringify({ ...record, marker: 'some-other-process' }));
  assert(
    !engine.serviceRunning('serve', 'serve'),
    'A recorded pid whose command line no longer matches must not be treated as ours.',
  );
  fs.writeFileSync(recordPath, JSON.stringify(record));
  assert(engine.serviceRunning('serve', 'serve'), 'Restoring the marker restores ownership.');

  // ---------------------------------------------------------------------------
  // Uninstall stops the process before removing what it runs from.
  // ---------------------------------------------------------------------------
  await engine.uninstallApp(manifest, {
    run: async () => ({ code: 0, stdout: '', stderr: '' }),
    fetchSource: async () => {},
  });

  assert(!engine.serviceRunning('serve', 'serve'), 'Uninstall must stop the service.');

  // `process.kill(pid, 0)` is NOT a liveness check here: it succeeds for a
  // zombie, and a detached child that has exited stays a zombie until this
  // process reaps it. Ask the operating system what the process actually is,
  // and confirm nothing is still holding the port.
  const psState = process.platform === 'win32'
    ? spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true }).stdout.includes(`"${pid}"`) ? 'running' : ''
    : spawnSync('ps', ['-p', String(pid), '-o', 'stat='], { encoding: 'utf8' }).stdout.trim();
  assert(
    psState === '' || psState.startsWith('Z'),
    `Process ${pid} survived the uninstall (ps state "${psState}").`,
  );
  await new Promise<void>((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => server.close((error) => error ? reject(error) : resolve()));
  });
  assert(!fs.existsSync(paths.root), 'Uninstall removes the app root.');
  assert(
    !('serve' in loadSettings().installedProducts),
    'Uninstall must clear the flag too, or the card keeps offering to open what is gone.',
  );

  console.log('verify:appstore-npm-strategy OK');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
