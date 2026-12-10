import { execFileSync, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * Prove the DISTRIBUTED SDK works before anyone depends on it.
 *
 * `verify:appstore-host-bridge` imports the SDK by file path, which silently
 * bypasses everything package.json claims — `files`, `exports`, `main`,
 * `types`. Those are exactly the fields that break on the day a package is
 * distributed and never before.
 *
 * Two lanes, because the SDK travels two ways:
 *   tarball — what `npm pack` produces, the lowest-level artifact
 *   git     — how apps actually install it: `github:owner/repo#semver:^0.1.0`
 *
 * Both lanes run offline against a local bare repo, so this needs no network,
 * no npm account and no GitHub repo.
 */

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SDK_DIR = path.join(REPO_ROOT, 'packages', 'app-sdk');
const SDK_FILES = ['index.mjs', 'index.d.ts', 'browser.mjs', 'browser.d.ts', 'ag-ui.mjs', 'ag-ui.d.ts', 'package.json', 'README.md', 'LICENSE'];

// Short root: macOS caps Unix socket paths near 104 bytes and its default temp
// dir is already deep.
const tempBase = process.platform === 'win32' ? os.tmpdir() : '/tmp';
const root = fs.mkdtempSync(path.join(tempBase, 'cxsdk-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function run(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

/** The app an App Store product would write: bare specifier, separate process. */
const CONSUMER_APP = `
import { connectHost } from '@cortex/app-sdk';
import { connectAgUi } from '@cortex/app-sdk/ag-ui';

const host = await connectHost();
if (!host) {
  if (connectAgUi() !== null) throw new Error('AG-UI must stay unbound without Cortex.');
  console.log(JSON.stringify({ mode: 'standalone' }));
  process.exit(0);
}

const report = { mode: 'connected', appId: host.appId };
if (connectAgUi()?.appId !== host.appId) throw new Error('AG-UI did not bind to the same app grant.');
await host.settings.set('probe', 'ok');
report.readBack = await host.settings.get('probe');
try {
  await host.llm.complete({ prompt: 'x' });
  report.llm = 'allowed';
} catch (error) {
  report.llm = error.code;
}
try {
  await host.models.status('probe');
  report.models = 'allowed';
} catch (error) {
  report.models = error.code;
}
console.log(JSON.stringify(report));
`;

function createConsumer(name: string, installSpec: string): string {
  const consumer = path.join(root, name);
  fs.mkdirSync(consumer, { recursive: true });
  fs.writeFileSync(
    path.join(consumer, 'package.json'),
    `${JSON.stringify({ name, private: true, type: 'module', version: '1.0.0' }, null, 2)}\n`,
  );
  run('npm', ['install', installSpec, '--no-audit', '--no-fund'], consumer);
  fs.writeFileSync(path.join(consumer, 'app.mjs'), CONSUMER_APP);
  return consumer;
}

function assertInstalledShape(consumer: string, lane: string): void {
  const installed = path.join(consumer, 'node_modules', '@cortex', 'app-sdk');
  for (const file of SDK_FILES) {
    assert(fs.existsSync(path.join(installed, file)), `[${lane}] the delivered package is missing ${file}.`);
  }
  assert(
    !fs.existsSync(path.join(installed, 'node_modules')),
    `[${lane}] the SDK must ship with no dependencies of its own.`,
  );
  assert(
    !fs.existsSync(path.join(installed, '.git')),
    `[${lane}] a git checkout must not leak into node_modules.`,
  );
}

function runConsumer(cwd: string, env: Record<string, string>): Promise<Record<string, unknown>> {
  const child = spawn(process.execPath, ['app.mjs'], {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk) => { out += chunk.toString(); });
  child.stderr.on('data', (chunk) => { err += chunk.toString(); });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`The consumer exited ${code}: ${err.trim()}`));
      try {
        resolve(JSON.parse(out.trim()));
      } catch {
        reject(new Error(`The consumer printed no JSON. stdout=${out.trim()} stderr=${err.trim()}`));
      }
    });
  });
}

/** Build the repo `release-app-sdk.sh` would push: package at the repo ROOT, tagged. */
function publishToLocalGitRepo(version: string): string {
  const source = path.join(root, 'sdk-source');
  const bare = path.join(root, 'cortex-app-sdk.git');
  fs.mkdirSync(source, { recursive: true });
  for (const file of SDK_FILES) fs.copyFileSync(path.join(SDK_DIR, file), path.join(source, file));

  run('git', ['init', '-q'], source);
  run('git', ['add', '-A'], source);
  run('git', [
    '-c', 'user.email=verify@cortex.local',
    '-c', 'user.name=cortex-verify',
    'commit', '-qm', `app-sdk ${version}`,
  ], source);
  run('git', ['tag', `v${version}`], source);
  run('git', ['init', '-q', '--bare', bare], root);
  run('git', ['remote', 'add', 'origin', bare], source);
  run('git', ['push', '-q', 'origin', 'HEAD:main', '--tags'], source);
  return bare;
}

async function main(): Promise<void> {
  const { startHostBridge } = await import('../lib/appstore/host-bridge/server');
  const version = JSON.parse(fs.readFileSync(path.join(SDK_DIR, 'package.json'), 'utf8')).version as string;

  // -------------------------------------------------------------------------
  // Lane 1 — the tarball npm would produce.
  // -------------------------------------------------------------------------
  const packOutput = run('npm', ['pack', '--pack-destination', root], SDK_DIR).trim().split('\n').pop()!;
  const tarball = path.join(root, packOutput);
  assert(fs.existsSync(tarball), `npm pack produced no tarball (${packOutput}).`);
  const tarballConsumer = createConsumer('consumer-tarball', tarball);
  assertInstalledShape(tarballConsumer, 'tarball');

  // -------------------------------------------------------------------------
  // Lane 2 — the git dependency apps will actually write.
  // -------------------------------------------------------------------------
  const bare = publishToLocalGitRepo(version);
  // An exact tag, matching what the README tells apps to write. A `#semver:`
  // range resolves under npm but not under bun, which passes the literal string
  // through as a git ref — so the documented form is the one worth testing.
  const gitSpec = `git+file://${bare}#v${version}`;
  const gitConsumer = createConsumer('consumer-git', gitSpec);
  assertInstalledShape(gitConsumer, 'git');

  // A tag must pin to an exact COMMIT in the lockfile. That pinning is what
  // makes a git dependency reproducible, and it is stronger than a registry
  // version, which can be re-tagged upstream.
  const lock = JSON.parse(fs.readFileSync(path.join(gitConsumer, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, { resolved?: string }>;
  };
  const resolved = lock.packages['node_modules/@cortex/app-sdk']?.resolved ?? '';
  assert(resolved.startsWith('git+file://'), `The git lane must resolve from git. Saw: ${resolved}`);
  assert(
    /#[0-9a-f]{40}$/.test(resolved),
    `A git dependency must pin an exact commit in the lockfile. Saw: ${resolved}`,
  );

  // -------------------------------------------------------------------------
  // Both lanes must behave identically, in a real separate process.
  // -------------------------------------------------------------------------
  const bridge = await startHostBridge({
    appId: 'openbot',
    // Deliberately WITHOUT llm:invoke, so the gate is proven across the process
    // boundary rather than only inside the test runner.
    permissions: ['settings:read', 'settings:write'],
  });

  try {
    for (const [lane, consumer] of [['tarball', tarballConsumer], ['git', gitConsumer]] as const) {
      const standalone = await runConsumer(consumer, {
        CORTEX_HOST_ENDPOINT: '',
        CORTEX_HOST_TOKEN: '',
        CORTEX_APP_ID: '',
      });
      assert(
        standalone.mode === 'standalone',
        `[${lane}] the SDK must resolve to null with no host, so an app runs on its own.`,
      );

      const connected = await runConsumer(consumer, bridge.env);
      assert(connected.mode === 'connected', `[${lane}] the SDK must connect when Cortex provides the env.`);
      assert(connected.appId === 'openbot', `[${lane}] the SDK reports the app id from the grant.`);
      assert(connected.readBack === 'ok', `[${lane}] a setting round-trips from a separate process.`);
      assert(
        connected.llm === 'permission_denied',
        `[${lane}] an undeclared permission is refused across the process boundary. Saw: ${String(connected.llm)}`,
      );
      assert(
        connected.models === 'permission_denied',
        `[${lane}] the SDK's App API 1.9 models namespace is permission-gated. Saw: ${String(connected.models)}`,
      );
    }
  } finally {
    await bridge.close();
  }

  console.log('verify:appstore-sdk-package OK (tarball + git)');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
