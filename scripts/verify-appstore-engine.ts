import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import type { CortexAppManifest } from '../lib/appstore/manifest';

/**
 * Exercise the install engine end to end without Docker, git, or a network.
 *
 * Everything the engine does to the outside world is a binding, so a recording
 * binding proves the real sequencing — which commands run, in which order, with
 * which arguments — on every run, in about a second. The counterpart that runs
 * a real stack is a live test; this is the one that gates every change.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_DIR = path.join(REPO_ROOT, 'fixtures', 'cortex-app-probe');

// The engine now opens a host-bridge Unix socket under CORTEX_APPS_ROOT, and
// AF_UNIX paths are capped at ~104 bytes on macOS. `os.tmpdir()` there resolves
// to a long randomized `/var/folders/.../T` path that blows the limit; `/tmp`
// does not. See verify-appstore-host-bridge.ts and verify-appstore-npm-strategy.ts.
const tempBase = process.platform === 'win32' ? os.tmpdir() : '/tmp';
const root = fs.mkdtempSync(path.join(tempBase, 'cortex-engine-verify-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_MODELS_LEDGER = path.join(root, 'models-ledger.json');
process.env.OLLAMA_MODELS = path.join(root, 'ollama-models');
// The engine writes `installedProducts` now, and that file lives under
// CORTEX_PROJECT_DIR — which defaults to the working directory. Without this a
// test would edit the developer's own settings.json.
// The "Docker stopped" fixtures below must report it, not launch the real Docker Desktop.
process.env.CORTEX_APPSTORE_DOCKER_AUTOSTART = '0';
process.env.CORTEX_PROJECT_DIR = path.join(root, 'checkout');
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function rejectsWith(body: () => Promise<unknown>, code: string, label: string): Promise<void> {
  try {
    await body();
  } catch (error) {
    const actual = (error as { code?: string }).code;
    assert(actual === code, `${label}: expected "${code}", got "${actual}" (${(error as Error).message})`);
    return;
  }
  throw new Error(`${label}: expected a rejection, but the call succeeded.`);
}

interface Invocation {
  command: string;
  args: string[];
  env: Record<string, string> | undefined;
}

/** A `run` binding that records instead of executing. */
function recorder(overrides: Record<string, { code: number; stdout?: string }> = {}) {
  const calls: Invocation[] = [];
  const run = async (command: string, args: readonly string[], options: { env?: Record<string, string> }) => {
    calls.push({ command, args: [...args], env: options.env });
    const key = `${command} ${args[0] ?? ''}`;
    const override = overrides[key] ?? overrides[command];
    if (override) return { code: override.code, stdout: override.stdout ?? '', stderr: '' };
    // Versions satisfy any declared minimum; everything else simply succeeds.
    if (args[0] === '--version') return { code: 0, stdout: `${command} 99.0.0`, stderr: '' };
    return { code: 0, stdout: '', stderr: '' };
  };
  const line = (call: Invocation) => `${call.command} ${call.args.join(' ')}`;
  return { calls, run, lines: () => calls.map(line) };
}

/**
 * Supervisor bindings for a test: every port free, every service answering,
 * no real waiting. Injected everywhere rather than defaulted, because the
 * production defaults poll a real socket for two minutes — correct in
 * production, and a hang in a test.
 */
function supervisorBindings(overrides: {
  isPortFree?: (port: number) => Promise<boolean>;
  httpProbe?: (url: string) => Promise<number>;
} = {}) {
  return {
    isPortFree: overrides.isPortFree ?? (async () => true),
    httpProbe: overrides.httpProbe ?? (async () => 200),
    health: { timeoutMs: 50, intervalMs: 1, sleep: async () => {} },
  };
}

/** A `fetchSource` binding that writes a checkout instead of cloning one. */
function fakeFetcher(marker = 'upstream-content') {
  const fetched: string[] = [];
  return {
    fetched,
    fetchSource: async ({ source, destination }: { source: { commit: string }; destination: string }) => {
      fs.mkdirSync(destination, { recursive: true });
      fs.writeFileSync(path.join(destination, 'MARKER'), `${marker}@${source.commit}`);
      fetched.push(destination);
    },
  };
}

async function main(): Promise<void> {
  const engine = await import('../lib/appstore/engine');
  const { archiveWorkerModuleAnchor } = await import('../lib/appstore/engine/artifact-archive');
  const { readCortexAppManifest } = await import('../lib/appstore/manifest');
  const { appPaths } = await import('../lib/appstore/paths');
  const { readAppInstallState } = await import('../lib/appstore/state');
  const { atomicWriteJson, readJsonFile } = await import('../lib/appstore/fs');
  const { readModelLedger } = await import('../lib/models/ledger');
  const { modelKeyForSpec } = await import('../lib/models/ensure');
  const { ollamaManifestPath } = await import('../lib/models/ollama-client');
  const { getOperation, startOperation } = await import('../lib/appstore/engine/operations');
  const { legacyOpStatus } = await import('../lib/appstore/engine/legacy-status');
  const { removeAppRoot, removeAppRootAsync } = await import('../lib/appstore/engine/removal');
  const {
    appPortBlock,
    APP_PORT_BLOCK_SIZE,
    APP_PORT_LEASES_FILE,
    managedAppServicePorts,
  } = await import('../lib/appstore/port-leases');
  const { ACTIVE_PRODUCT_PROFILE } = await import('../lib/product/profile');

  assert(
    archiveWorkerModuleAnchor('/Applications/Cortex.app/Contents/Resources/standalone')
      === '/Applications/Cortex.app/Contents/Resources/standalone/package.json',
    'artifact workers must resolve runtime dependencies from standalone/package.json, never Electron app.asar',
  );
  const { productPortRange } = await import('../lib/product/port-policy');

  const developmentPool = productPortRange(ACTIVE_PRODUCT_PROFILE, 'appStore', 'development');
  const productionPool = productPortRange(ACTIVE_PRODUCT_PROFILE, 'appStore', 'production');
  const reservedPostiz = managedAppServicePorts('postiz', ['app']);
  assert(
    reservedPostiz.app >= productionPool[0] && reservedPostiz.app <= productionPool[1],
    'A built-in legacy app has a deterministic product-owned production block.',
  );
  assert(
    !fs.existsSync(APP_PORT_LEASES_FILE),
    'Reading a deterministic built-in lease must not write state.',
  );
  const firstDevelopmentBlock = appPortBlock('lease-probe', 'development');
  const repeatedDevelopmentBlock = appPortBlock('lease-probe', 'development');
  const secondDevelopmentBlock = appPortBlock('lease-probe-two', 'development');
  const productionBlock = appPortBlock('lease-probe', 'production');
  assert(
    firstDevelopmentBlock[0] >= developmentPool[0]
      && firstDevelopmentBlock[1] <= developmentPool[1]
      && firstDevelopmentBlock[1] - firstDevelopmentBlock[0] + 1 === APP_PORT_BLOCK_SIZE,
    'A development app receives one complete block inside its product pool.',
  );
  assert(
    JSON.stringify(firstDevelopmentBlock) === JSON.stringify(repeatedDevelopmentBlock),
    'An App Store port lease is stable across reads.',
  );
  assert(
    firstDevelopmentBlock[0] !== secondDevelopmentBlock[0],
    'Two App Store apps never receive the same block.',
  );
  assert(
    productionBlock[0] >= productionPool[0]
      && productionBlock[1] <= productionPool[1]
      && productionBlock[0] !== firstDevelopmentBlock[0],
    'Development and production App Store leases use disjoint pools.',
  );

  // Next can evaluate this module more than once (per route bundle, and again
  // after a dev reload). The route that starts an operation and the status
  // route the Store card polls must still share one record, or the card never
  // sees the operation finish. A query suffix forces a second evaluation.
  let secondOperations: typeof import('../lib/appstore/engine/operations');
  if (process.versions.bun) {
    const secondEvaluation = '../lib/appstore/engine/operations?second-evaluation';
    secondOperations = await import(secondEvaluation);
  } else {
    // Node's CJS TS loader caches by filename, ignoring a query suffix.
    const require = createRequire(import.meta.url);
    const moduleFile = require.resolve('../lib/appstore/engine/operations.ts');
    delete require.cache[moduleFile];
    secondOperations = require(moduleFile);
  }
  assert(secondOperations.getOperation !== getOperation, 'The regression check really loaded a second module instance.');
  let releaseShared: () => void = () => {};
  startOperation('shared-operation-probe', 'uninstall', () => new Promise<void>((resolve) => { releaseShared = resolve; }));
  assert(secondOperations.getOperation('shared-operation-probe').state === 'running', 'A second module instance sees an operation the first one started.');
  releaseShared();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert(secondOperations.getOperation('shared-operation-probe').state === 'success', 'A second module instance sees the operation finish.');

  let removalTarget = '';
  let removalOptions: fs.RmOptions | undefined;
  removeAppRoot('/synthetic/app-root', ((target, options) => {
    removalTarget = target.toString();
    removalOptions = options;
  }) as typeof fs.rmSync);
  assert(removalTarget === '/synthetic/app-root', 'App root removal keeps the derived target unchanged.');
  assert(removalOptions?.recursive === true && removalOptions.force === true, 'App root removal stays recursive and idempotent.');
  assert(
    removalOptions?.maxRetries === (process.platform === 'win32' ? 15 : 5)
      && removalOptions.retryDelay === (process.platform === 'win32' ? 200 : 100),
    'App root removal gives Windows Git-pack EPERM locks a longer retry window without changing other hosts.',
  );
  let asyncRemovalOptions: fs.RmOptions | undefined;
  await removeAppRootAsync('/synthetic/async-app-root', (async (_target, options) => {
    asyncRemovalOptions = options;
  }) as typeof fs.promises.rm);
  assert(
    asyncRemovalOptions?.maxRetries === (process.platform === 'win32' ? 30 : 5)
      && asyncRemovalOptions.retryDelay === (process.platform === 'win32' ? 200 : 100),
    'Lifecycle removal yields while Windows retries persistent Git-pack sharing violations.',
  );

  // The fixture must pass the real validator — never a hand-built object, or
  // the engine ends up tested against a manifest no product could ship.
  const manifest = readCortexAppManifest(path.join(PACKAGE_DIR, 'cortex-app.json'));
  assert(manifest, 'The probe fixture manifest is missing.');
  assert(manifest.id === 'probe', 'The fixture is the probe app.');

  const paths = appPaths('probe');

  // A failed final rmdir can leave only the engine's error state plus Finder
  // metadata. Retrying uninstall must finish that exact state without needing
  // the installed manifest that the first attempt already removed.
  const interruptedPaths = appPaths('interrupted-uninstall-probe');
  fs.mkdirSync(interruptedPaths.root, { recursive: true });
  fs.writeFileSync(path.join(interruptedPaths.root, '.DS_Store'), 'finder metadata');
  const { writeAppInstallState } = await import('../lib/appstore/state');
  writeAppInstallState('interrupted-uninstall-probe', {
    status: 'error',
    lastError: { code: 'uninstall_failed', message: 'ENOTEMPTY' },
    receiptPaths: [],
    ports: {},
  });
  const installRoute = await import('../app/api/appstore/install/route');
  const recoveryResponse = await installRoute.POST(new Request('http://127.0.0.1/api/appstore/install', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ productId: 'interrupted-uninstall-probe', action: 'uninstall' }),
  }));
  assert(recoveryResponse.status === 200, 'The App Store route accepts an evidence-backed interrupted uninstall.');
  for (let attempt = 0; attempt < 20 && getOperation('interrupted-uninstall-probe').state === 'running'; attempt += 1) {
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  assert(getOperation('interrupted-uninstall-probe').state === 'success', 'Interrupted uninstall recovery settles successfully.');
  assert(readAppInstallState('interrupted-uninstall-probe').status === 'absent', 'Interrupted uninstall recovery returns the app to absent.');
  assert(!fs.existsSync(interruptedPaths.root), 'Interrupted uninstall recovery removes the metadata-only app root.');

  // -------------------------------------------------------------------------
  // A clean install.
  // -------------------------------------------------------------------------
  const rec = recorder();
  const fetcher = fakeFetcher();
  const progress: number[] = [];
  const diagnostics: string[] = [];
  const state = await engine.installApp({
    manifest,
    packageDir: PACKAGE_DIR,
    provenance: {
      trust: 'registry',
      repository: 'https://github.com/example/probe',
      archiveSha256: 'a'.repeat(64),
    },
    bindings: { run: rec.run, fetchSource: fetcher.fetchSource, ...supervisorBindings() },
    onProgress: (event) => progress.push(event.progress),
    onDiagnostic: (message) => diagnostics.push(message),
  });

  assert(state.status === 'installed', `The install must finish installed, got ${state.status}.`);
  assert(state.version === '1.0.0', 'The installed version is recorded.');
  assert(state.manifestSha256?.length === 64, 'The manifest digest is recorded, so upgrades can be detected.');
  assert(state.strategy === 'docker-compose', 'The strategy is recorded.');
  assert(diagnostics.includes('package source: registry'), 'Diagnostics identify a registry install.');
  assert(
    diagnostics.includes('package resolution: verified registry archive (no git clone)'),
    'Diagnostics distinguish an archive install from a git clone.',
  );
  assert(
    diagnostics.includes('package repository: https://github.com/example/probe'),
    'Diagnostics retain the registry repository.',
  );
  assert(
    diagnostics.some((line) => line.startsWith('external source checkout: upstream ')),
    'Diagnostics identify a real manifest source checkout separately.',
  );
  assert(!fs.existsSync(paths.transactionFile), 'A committed install removes its transaction journal.');
  assert(!fs.readdirSync(paths.root).some((entry) => entry.startsWith('.materialize-') || entry.startsWith('.previous-')), 'A committed install removes private rollback artifacts.');

  // Ordering is the property worth pinning: preflight must precede any work,
  // and the stack must not start before its configuration exists.
  const lines = rec.lines();
  const at = (needle: string) => lines.findIndex((line) => line.startsWith(needle));
  assert(at('docker --version') === 0, `Preflight runs first. Saw: ${lines[0]}`);
  assert(at('docker info') > at('git --version'), 'Docker liveness is checked after the tools exist.');
  assert(at('docker compose') > at('docker info'), 'The stack starts only after preflight passes.');
  assert(
    lines.some((line) => line.includes('compose') && line.includes('up -d --build')),
    `The compose stack is brought up. Saw: ${lines.join(' | ')}`,
  );

  // The compose file the engine pointed at is the one inside current/.
  const composeCall = rec.calls.find((call) => call.args[0] === 'compose')!;
  const composeFileArg = composeCall.args[composeCall.args.indexOf('-f') + 1];
  assert(
    composeFileArg === path.join(paths.current, 'deploy', 'compose.yaml'),
    `Compose is run against the staged file. Saw: ${composeFileArg}`,
  );

  // Secrets reach the stack through the environment, never a file beside code.
  const token = composeCall.env?.PROBE_TOKEN;
  assert(typeof token === 'string' && token.length >= 32, 'The generated secret is passed to compose.');
  assert(
    !fs.readFileSync(path.join(paths.current, 'deploy', 'compose.yaml'), 'utf8').includes(token!),
    'A generated secret must never be written into the install directory.',
  );
  assert(
    (readJsonFile<Record<string, string>>(paths.settingsFile) ?? {}).PROBE_TOKEN === token,
    'The secret is stored in the Cortex-owned settings file.',
  );

  // Materialised config lands in data/, which survives current/ being replaced.
  assert(fs.existsSync(path.join(paths.data, 'tenant', 'probe.yaml')), 'Declared config is materialised into data/.');
  assert(fs.existsSync(path.join(paths.current, 'upstream', 'MARKER')), 'The pinned source is fetched into current/.');

  // The stack is told where the app's directories are, because materialised
  // config does not live beside the compose file and cannot be found relatively.
  assert(
    composeCall.env?.CORTEX_APP_DATA_DIR === paths.data,
    'The stack is told where its data directory is.',
  );
  assert(
    typeof composeCall.env?.CORTEX_MODELS_HF_HUB_CACHE === 'string'
      && typeof composeCall.env?.CORTEX_MODELS_OLLAMA_DIR === 'string'
      && typeof composeCall.env?.CORTEX_MODELS_GGUF_DIR === 'string'
      && typeof composeCall.env?.CORTEX_MODELS_GGML_DIR === 'string'
      && /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(composeCall.env?.CORTEX_OLLAMA_BASE_URL ?? ''),
    'Every manifest stack receives pointers to the shared stores and loopback Ollama, not a private model root.',
  );
  assert(
    composeCall.args.includes('--project-directory') && composeCall.args.includes(paths.current)
      && composeCall.args[composeCall.args.indexOf('-p') + 1] === 'cortexapp-probe',
    `Compose must be told a NAMESPACED project name and where relative paths resolve. Unprefixed it collides with the legacy installer's project — which is named after the product — and \`down -v\` then destroys a stack the user is still running. Saw: ${composeCall.args.join(' ')}`,
  );

  // Ports are decided before the stack starts and published under the name the
  // manifest declares, not one derived from the service id.
  const chosen = state.ports.probe;
  assert(typeof chosen === 'number' && chosen >= 4900 && chosen <= 4910, `A port from the declared range is recorded. Saw: ${chosen}`);
  assert(
    composeCall.env?.PROBE_PORT === String(chosen),
    `The chosen port reaches the stack as PROBE_PORT. Saw: ${composeCall.env?.PROBE_PORT}`,
  );

  assert(
    progress.every((value, index) => index === 0 || value >= progress[index - 1]!),
    `Progress must never move backwards. Saw: ${progress.join(',')}`,
  );
  assert(progress[progress.length - 1] === 100, 'The install finishes at 100.');

  const hostPackageDir = fs.mkdtempSync(path.join(root, 'host-port-probe-'));
  fs.cpSync(PACKAGE_DIR, hostPackageDir, { recursive: true });
  const hostRaw = JSON.parse(fs.readFileSync(path.join(hostPackageDir, 'cortex-app.json'), 'utf8')) as any;
  hostRaw.id = 'host-port-probe';
  hostRaw.name = 'Host Port Probe';
  hostRaw.cortexApiRange = '>=1.17 <2';
  hostRaw.run.managed.services[0].portAllocation = 'host';
  hostRaw.surfaces.mcp[0].name = 'host-port-probe';
  fs.writeFileSync(path.join(hostPackageDir, 'cortex-app.json'), JSON.stringify(hostRaw, null, 2));
  const hostManifest = readCortexAppManifest(path.join(hostPackageDir, 'cortex-app.json'));
  assert(hostManifest, 'The host-owned port fixture manifest is valid.');
  const hostState = await engine.installApp({
    manifest: hostManifest,
    packageDir: hostPackageDir,
    provenance: { trust: 'registry' },
    bindings: { run: recorder().run, fetchSource: fakeFetcher().fetchSource, ...supervisorBindings() },
  });
  assert(
    hostState.ports.probe >= productionPool[0] && hostState.ports.probe <= productionPool[1],
    `A registry install must use the active product production pool. Saw: ${hostState.ports.probe}`,
  );
  assert(
    hostState.ports.probe < 4900 || hostState.ports.probe > 4910,
    'Host allocation must not silently fall back to the manifest absolute range.',
  );

  // -------------------------------------------------------------------------
  // A repair preserves secrets and replaces the checkout.
  // -------------------------------------------------------------------------
  fs.writeFileSync(path.join(paths.current, 'STALE'), 'left over from the previous version');
  const repairRec = recorder();
  await engine.installApp({
    manifest,
    packageDir: PACKAGE_DIR,
    bindings: { run: repairRec.run, fetchSource: fakeFetcher('second-fetch').fetchSource, ...supervisorBindings() },
  });

  assert(
    (readJsonFile<Record<string, string>>(paths.settingsFile) ?? {}).PROBE_TOKEN === token,
    'A repair must preserve generated secrets — rotating them would strand running containers.',
  );
  assert(
    !fs.existsSync(path.join(paths.current, 'STALE')),
    'Staging replaces current/ rather than merging into it.',
  );
  assert(fs.existsSync(path.join(paths.data, 'tenant', 'probe.yaml')), 'A repair keeps materialised config.');

  // -------------------------------------------------------------------------
  // A process-supervised update stops the old process before choosing its port.
  // -------------------------------------------------------------------------
  // GitNexus is the production case: without this ordering, the old server
  // keeps its old port, the new operation selects the next free port, and
  // startService intentionally reuses the recorded live process. Health then
  // waits forever on the newly selected port.
  const restartPackage = fs.mkdtempSync(path.join(root, 'restart-package-'));
  fs.cpSync(PACKAGE_DIR, restartPackage, { recursive: true });
  fs.writeFileSync(
    path.join(restartPackage, 'test-server.cjs'),
    "require('node:http').createServer((_req, res) => res.end('ok')).listen(Number(process.argv[2]), '127.0.0.1');\n",
  );
  // A live Cortex profile can already own the historical fixed test ports
  // (for example, GPT x Codex uses 4920). Pick a currently-free adjacent pair
  // so this real process/restart probe stays isolated from installed apps.
  let restartPort: number | null = null;
  for (let candidate = 55_000; candidate < 60_000; candidate += 2) {
    if (await engine.bindPortProbe(candidate) && await engine.bindPortProbe(candidate + 1)) {
      restartPort = candidate;
      break;
    }
  }
  assert(restartPort !== null, 'The restart probe needs two adjacent free loopback ports.');
  const restartManifest = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'cortex-app.json'), 'utf8')) as Record<string, unknown>;
  restartManifest.id = 'restart-probe';
  restartManifest.install = {
    strategy: 'npm-pin',
    preflight: ['node>=22'],
    npm: { package: 'restart-probe', version: '1.0.0', bin: 'restart-probe' },
  };
  restartManifest.run = {
    managed: {
      services: [{
        id: 'serve', healthPath: '/', portRange: [restartPort, restartPort + 1], portEnv: 'RESTART_PROBE_PORT',
        start: { cmd: 'node', args: ['test-server.cjs', '${PORT}'] },
      }],
    },
  };
  restartManifest.surfaces = { ...(restartManifest.surfaces as Record<string, unknown>), mcp: [] };
  fs.writeFileSync(path.join(restartPackage, 'cortex-app.json'), JSON.stringify(restartManifest));
  const parsedRestartManifest = readCortexAppManifest(path.join(restartPackage, 'cortex-app.json'));
  assert(parsedRestartManifest, 'The restart probe manifest is valid.');
  const restartPaths = appPaths('restart-probe');
  const liveBindings = {
    run: recorder().run,
    fetchSource: fakeFetcher().fetchSource,
    isPortFree: engine.bindPortProbe,
    httpProbe: engine.fetchHttpProbe,
    health: { timeoutMs: 5_000, intervalMs: 25 },
  };
  const firstRestart = await engine.installApp({ manifest: parsedRestartManifest, packageDir: restartPackage, bindings: liveBindings });
  const firstPid = (readJsonFile<{ pid: number }>(path.join(restartPaths.runtime, 'serve.json')))?.pid;
  assert(firstRestart.ports.serve === restartPort && typeof firstPid === 'number', 'The first process owns the first port.');
  const secondRestart = await engine.installApp({ manifest: parsedRestartManifest, packageDir: restartPackage, bindings: liveBindings });
  const secondPid = (readJsonFile<{ pid: number }>(path.join(restartPaths.runtime, 'serve.json')))?.pid;
  assert(secondRestart.ports.serve === restartPort, 'An update releases the old port before selecting a replacement.');
  assert(secondPid !== firstPid, 'An update starts a fresh process instead of reusing the old runtime.');
  await engine.uninstallApp(parsedRestartManifest, liveBindings);

  // -------------------------------------------------------------------------
  // Replacement is transactional, and teardown uses the installed service
  // inventory even when the incoming manifest renames/removes that service.
  // -------------------------------------------------------------------------
  const transactionOldDir = fs.mkdtempSync(path.join(root, 'transaction-old-'));
  fs.cpSync(PACKAGE_DIR, transactionOldDir, { recursive: true });
  fs.writeFileSync(path.join(transactionOldDir, 'old-server.cjs'), "require('node:http').createServer((_req, res) => res.end('old')).listen(Number(process.argv[2]), '127.0.0.1');\n");
  fs.writeFileSync(path.join(transactionOldDir, 'OLD_TREE'), 'retained');
  const transactionOldRaw = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'cortex-app.json'), 'utf8')) as Record<string, unknown>;
  transactionOldRaw.id = 'transaction-probe';
  transactionOldRaw.kind = 'addon';
  transactionOldRaw.version = '1.0.0';
  transactionOldRaw.install = { strategy: 'npm-pin', preflight: ['node>=22'], npm: { package: 'transaction-probe', version: '1.0.0' } };
  transactionOldRaw.run = { managed: { services: [{ id: 'old-service', healthPath: '/', portRange: [4930, 4930], portEnv: 'OLD_SERVICE_PORT', start: { cmd: 'node', args: ['old-server.cjs', '${PORT}'] } }] } };
  transactionOldRaw.surfaces = { settings: false, mcp: [], skills: [] };
  fs.writeFileSync(path.join(transactionOldDir, 'cortex-app.json'), JSON.stringify(transactionOldRaw));
  const transactionOldManifest = readCortexAppManifest(path.join(transactionOldDir, 'cortex-app.json'));
  assert(transactionOldManifest, 'The transactional old manifest is valid.');
  const transactionBindings = {
    run: recorder().run,
    fetchSource: fakeFetcher().fetchSource,
    isPortFree: async (port: number) => port === 4930 || port === 4931,
    httpProbe: engine.fetchHttpProbe,
    health: { timeoutMs: 150, intervalMs: 10 },
  };
  await engine.installApp({ manifest: transactionOldManifest, packageDir: transactionOldDir, bindings: transactionBindings });
  const transactionPaths = appPaths('transaction-probe');
  const oldPid = (readJsonFile<{ pid: number }>(path.join(transactionPaths.runtime, 'old-service.json')))?.pid;
  assert(typeof oldPid === 'number', 'The old service is running before replacement.');

  const transactionNewDir = fs.mkdtempSync(path.join(root, 'transaction-new-'));
  fs.cpSync(transactionOldDir, transactionNewDir, { recursive: true });
  fs.writeFileSync(path.join(transactionNewDir, 'new-server.cjs'), 'setTimeout(() => {}, 10000);\n');
  const transactionNewRaw = { ...transactionOldRaw, version: '2.0.0', run: { managed: { services: [{ id: 'new-service', healthPath: '/', portRange: [4931, 4931], portEnv: 'NEW_SERVICE_PORT', start: { cmd: 'node', args: ['new-server.cjs', '${PORT}'] } }] } } };
  fs.writeFileSync(path.join(transactionNewDir, 'cortex-app.json'), JSON.stringify(transactionNewRaw));
  const transactionNewManifest = readCortexAppManifest(path.join(transactionNewDir, 'cortex-app.json'));
  assert(transactionNewManifest, 'The transactional replacement manifest is valid.');
  await rejectsWith(
    () => engine.installApp({ manifest: transactionNewManifest, packageDir: transactionNewDir, bindings: transactionBindings }),
    'health_timeout',
    'a failed replacement reports the target qualification failure',
  );
  assert(fs.readFileSync(path.join(transactionPaths.current, 'OLD_TREE'), 'utf8') === 'retained', 'A failed replacement restores the old runnable tree.');
  assert(readAppInstallState('transaction-probe').status === 'installed', 'A failed replacement leaves the prior install active.');
  const restoredPid = (readJsonFile<{ pid: number }>(path.join(transactionPaths.runtime, 'old-service.json')))?.pid;
  assert(typeof restoredPid === 'number' && restoredPid !== oldPid, 'A failed replacement restarts the prior service from the restored tree.');
  assert(await engine.fetchHttpProbe('http://127.0.0.1:4930/') === 200, 'The restored service is runnable after target health failure.');
  // The caller supplies a manifest with no old-service entry. Uninstall must
  // still stop the process recorded by the installed manifest/receipt.
  await engine.uninstallApp(transactionNewManifest, transactionBindings);
  assert(!fs.existsSync(transactionPaths.root), 'Uninstall removes the restored installation.');

  // A fresh compose install can also leave a partially-created project. The
  // cleanup must run even when there is no previous tree to restore.
  const freshComposeDir = fs.mkdtempSync(path.join(root, 'fresh-compose-'));
  fs.cpSync(PACKAGE_DIR, freshComposeDir, { recursive: true });
  const freshRaw = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'cortex-app.json'), 'utf8')) as Record<string, unknown>;
  freshRaw.id = 'fresh-compose-probe';
  freshRaw.surfaces = { ...(freshRaw.surfaces as Record<string, unknown>), mcp: [] };
  fs.writeFileSync(path.join(freshComposeDir, 'cortex-app.json'), JSON.stringify(freshRaw));
  const freshManifest = readCortexAppManifest(path.join(freshComposeDir, 'cortex-app.json'));
  assert(freshManifest, 'The fresh compose fixture is valid.');
  let failedUp = false;
  const freshComposeCalls: string[] = [];
  const freshRun = async (command: string, args: readonly string[], options: { env?: Record<string, string> }) => {
    freshComposeCalls.push(`${command} ${args.join(' ')}`);
    if (command === 'docker' && args.includes('up') && !failedUp) {
      failedUp = true;
      return { code: 1, stdout: '', stderr: 'synthetic partial compose failure' };
    }
    if (args[0] === '--version') return { code: 0, stdout: `${command} 99.0.0`, stderr: '' };
    return { code: 0, stdout: '', stderr: '' };
  };
  await rejectsWith(
    () => engine.installApp({
      manifest: freshManifest,
      packageDir: freshComposeDir,
      bindings: { run: freshRun, fetchSource: fakeFetcher().fetchSource, ...supervisorBindings() },
    }),
    'compose_up_failed',
    'fresh compose failure',
  );
  assert(freshComposeCalls.some((line) => line.includes(' up -d --build')), 'The fresh target compose project was attempted.');
  assert(freshComposeCalls.some((line) => line.includes(' down -v --remove-orphans')), 'Fresh partial compose failure is reconciled with composeDown.');
  assert(readAppInstallState('fresh-compose-probe').status === 'error', 'Fresh failed install remains retryable error state.');

  // Materialized data is transactional too: a failed target must not leave its
  // config in the old installation's data directory.
  const dataRollbackOldDir = fs.mkdtempSync(path.join(root, 'data-rollback-old-'));
  fs.cpSync(PACKAGE_DIR, dataRollbackOldDir, { recursive: true });
  const dataRollbackRaw = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'cortex-app.json'), 'utf8')) as Record<string, unknown>;
  dataRollbackRaw.id = 'data-rollback-probe';
  dataRollbackRaw.version = '1.0.0';
  dataRollbackRaw.surfaces = { ...(dataRollbackRaw.surfaces as Record<string, unknown>), mcp: [] };
  fs.writeFileSync(path.join(dataRollbackOldDir, 'cortex-app.json'), JSON.stringify(dataRollbackRaw));
  const dataRollbackOldManifest = readCortexAppManifest(path.join(dataRollbackOldDir, 'cortex-app.json'));
  assert(dataRollbackOldManifest, 'The data rollback old fixture is valid.');
  const dataRollbackBindings = {
    run: recorder().run,
    fetchSource: fakeFetcher().fetchSource,
    ...supervisorBindings(),
  };
  await engine.installApp({ manifest: dataRollbackOldManifest, packageDir: dataRollbackOldDir, bindings: dataRollbackBindings });
  const dataRollbackPaths = appPaths('data-rollback-probe');
  const oldData = fs.readFileSync(path.join(dataRollbackPaths.data, 'tenant', 'probe.yaml'), 'utf8');
  const dataRollbackNewDir = fs.mkdtempSync(path.join(root, 'data-rollback-new-'));
  fs.cpSync(dataRollbackOldDir, dataRollbackNewDir, { recursive: true });
  const dataRollbackNewRaw = { ...dataRollbackRaw, version: '2.0.0' };
  fs.writeFileSync(path.join(dataRollbackNewDir, 'cortex-app.json'), JSON.stringify(dataRollbackNewRaw));
  fs.writeFileSync(path.join(dataRollbackNewDir, 'cortex', 'tenant', 'probe.yaml'), 'target data that must roll back\n');
  const dataRollbackNewManifest = readCortexAppManifest(path.join(dataRollbackNewDir, 'cortex-app.json'));
  assert(dataRollbackNewManifest, 'The data rollback new fixture is valid.');
  await rejectsWith(
    () => engine.installApp({
      manifest: dataRollbackNewManifest,
      packageDir: dataRollbackNewDir,
      bindings: { ...dataRollbackBindings, httpProbe: async () => 0, health: { timeoutMs: 5, intervalMs: 1, sleep: async () => {} } },
    }),
    'health_timeout',
    'materialized data rollback',
  );
  assert(fs.readFileSync(path.join(dataRollbackPaths.data, 'tenant', 'probe.yaml'), 'utf8') === oldData, 'Failed replacement restores materialized data.');
  await engine.uninstallApp(dataRollbackNewManifest, dataRollbackBindings);

  // A journal written before a crash is reconciled on the next install call.
  const recoveryDir = fs.mkdtempSync(path.join(root, 'journal-recovery-'));
  fs.cpSync(PACKAGE_DIR, recoveryDir, { recursive: true });
  const recoveryRaw = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'cortex-app.json'), 'utf8')) as Record<string, unknown>;
  recoveryRaw.id = 'journal-recovery-probe';
  recoveryRaw.surfaces = { ...(recoveryRaw.surfaces as Record<string, unknown>), mcp: [] };
  fs.writeFileSync(path.join(recoveryDir, 'cortex-app.json'), JSON.stringify(recoveryRaw));
  const recoveryManifest = readCortexAppManifest(path.join(recoveryDir, 'cortex-app.json'));
  assert(recoveryManifest, 'The journal recovery fixture is valid.');
  const recoveryPaths = appPaths(recoveryManifest.id);
  fs.mkdirSync(recoveryPaths.current, { recursive: true });
  fs.writeFileSync(path.join(recoveryPaths.current, 'CRASHED_TARGET'), 'remove me');
  atomicWriteJson(recoveryPaths.transactionFile, {
    schemaVersion: 1,
    appId: recoveryManifest.id,
    phase: 'staged',
    targetManifest: recoveryManifest,
    previousManifest: null,
    previousState: readAppInstallState(recoveryManifest.id),
    previousTree: null,
    materializationBackup: null,
    composeStopped: false,
    targetComposeStarted: false,
  });
  await engine.installApp({ manifest: recoveryManifest, packageDir: recoveryDir, bindings: { run: recorder().run, fetchSource: fakeFetcher().fetchSource, ...supervisorBindings() } });
  assert(!fs.existsSync(path.join(recoveryPaths.current, 'CRASHED_TARGET')), 'Startup recovery removes the interrupted staged tree.');
  assert(!fs.existsSync(recoveryPaths.transactionFile), 'Startup recovery clears the completed journal.');
  await engine.uninstallApp(recoveryManifest, { run: recorder().run, fetchSource: fakeFetcher().fetchSource, ...supervisorBindings() });

  // A managed process may expose active recording state from its health route.
  // The engine must stop idle services, but leave active or unverifiable ones
  // running and preserve the installation for an explicit retry.
  function barrierFixture(id: string, mode: 'idle' | 'active' | 'unhealthy', port: number): { dir: string; manifest: CortexAppManifest } {
    const dir = fs.mkdtempSync(path.join(root, `${id}-`));
    fs.cpSync(PACKAGE_DIR, dir, { recursive: true });
    const raw = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'cortex-app.json'), 'utf8')) as Record<string, unknown>;
    raw.id = id;
    raw.install = { strategy: 'npm-pin', preflight: ['node>=22'], sources: [], materialize: [], secrets: [], npm: { package: id, version: '1.0.0' } };
    raw.run = { managed: { services: [{ id: 'barrier', healthPath: '/health', portRange: [port, port], portEnv: 'BARRIER_PORT', start: { cmd: 'node', args: ['barrier-server.cjs', '${PORT}', mode] } }] } };
    raw.surfaces = { ...(raw.surfaces as Record<string, unknown>), mcp: [] };
    fs.writeFileSync(path.join(dir, 'cortex-app.json'), JSON.stringify(raw));
    fs.writeFileSync(path.join(dir, 'barrier-server.cjs'), "const http=require('node:http'); const mode=process.argv[3]; http.createServer((_req,res)=>{const unhealthy=mode==='unhealthy'; res.writeHead(unhealthy?503:200, {'content-type':'application/json'}); res.end(JSON.stringify({blocking:mode==='active',recordingCount:mode==='active'?1:0}));}).listen(Number(process.argv[2]), '127.0.0.1');\n");
    const manifest = readCortexAppManifest(path.join(dir, 'cortex-app.json'));
    assert(manifest, `The ${mode} barrier fixture is valid.`);
    return { dir, manifest };
  }
  for (const [id, mode, port] of [
    ['barrier-idle', 'idle', 4940],
    ['barrier-active', 'active', 4941],
    ['barrier-unhealthy', 'unhealthy', 4942],
  ] as const) {
    const fixture = barrierFixture(id, mode, port);
    const barrierBindings = {
      run: recorder().run,
      fetchSource: fakeFetcher().fetchSource,
      ...supervisorBindings(),
      fetchServiceHealth: async () => new Response(JSON.stringify({
        ok: mode !== 'unhealthy',
        protocol: 1,
        shutdown: {
          schemaVersion: 1,
          state: mode === 'active' ? 'recording' : 'idle',
          blocking: mode === 'active',
          recordingCount: mode === 'active' ? 1 : 0,
        },
      }), { status: mode === 'unhealthy' ? 503 : 200, headers: { 'content-type': 'application/json' } }),
    };
    await engine.installApp({ manifest: fixture.manifest, packageDir: fixture.dir, bindings: barrierBindings });
    if (mode === 'idle') {
      await engine.uninstallApp(fixture.manifest, barrierBindings);
      assert(readAppInstallState(id).status === 'absent', 'Idle services remain normally removable.');
      continue;
    }
    const expected = mode === 'active' ? 'service_busy' : 'service_shutdown_probe_failed';
    const beforeUpdatePid = mode === 'active'
      ? JSON.parse(fs.readFileSync(path.join(appPaths(id).runtime, 'barrier.json'), 'utf8')).pid
      : null;
    if (mode === 'active') {
      await rejectsWith(
        () => engine.installApp({ manifest: fixture.manifest, packageDir: fixture.dir, bindings: barrierBindings }),
        'service_busy',
        'active service update barrier',
      );
      const afterUpdatePid = JSON.parse(fs.readFileSync(path.join(appPaths(id).runtime, 'barrier.json'), 'utf8')).pid;
      assert(afterUpdatePid === beforeUpdatePid, 'An active update refusal must not signal or replace the old service.');
      assert(readAppInstallState(id).status === 'installed', 'An active update refusal keeps the app locally resolvable.');
      assert(engine.serviceRunning(id, 'barrier'), 'An active update refusal leaves the old service running.');
    }
    await rejectsWith(
      () => engine.uninstallApp(fixture.manifest, barrierBindings),
      expected,
      `${mode} service shutdown barrier`,
    );
    const refusedState = readAppInstallState(id);
    if (mode === 'active') {
      assert(refusedState.status === 'installed', 'An active uninstall refusal keeps the app locally resolvable.');
      assert(refusedState.lastError?.code === 'service_busy', 'An active uninstall refusal preserves its service_busy error.');
    } else {
      assert(refusedState.status === 'error', `${mode} barrier leaves a recoverable error state.`);
    }
    assert(engine.serviceRunning(id, 'barrier'), `${mode} barrier leaves the service running.`);
    // Test cleanup bypasses the barrier after the assertion; the production
    // uninstall path has already refused to signal this process.
    await engine.stopService(id, 'barrier');
    await engine.uninstallApp(fixture.manifest, barrierBindings);
  }

  // -------------------------------------------------------------------------
  // A package-only app treats the signed wrapper archive as the full runtime.
  // It must stage exactly that package without inventing a fetch/build step.
  // -------------------------------------------------------------------------
  const packageOnlyDir = fs.mkdtempSync(path.join(root, 'package-only-'));
  fs.mkdirSync(path.join(packageOnlyDir, 'catalog'), { recursive: true });
  fs.writeFileSync(path.join(packageOnlyDir, 'catalog', 'payload.txt'), 'packaged payload');
  fs.writeFileSync(path.join(packageOnlyDir, 'cortex-app.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'package-only-probe',
    name: 'Package-only probe',
    kind: 'addon',
    version: '1.0.0',
    cortexApiRange: '>=1.3 <2',
    install: { strategy: 'package-only' },
    surfaces: { settings: false, mcp: [], skills: [] },
    permissions: [],
  }));
  const packageOnlyManifest = readCortexAppManifest(path.join(packageOnlyDir, 'cortex-app.json'));
  assert(packageOnlyManifest, 'The package-only fixture manifest is valid.');
  const packageOnlyRec = recorder();
  const packageOnlyFetcher = fakeFetcher('must-not-run');
  const packageOnlyState = await engine.installApp({
    manifest: packageOnlyManifest,
    packageDir: packageOnlyDir,
    bindings: {
      run: packageOnlyRec.run,
      fetchSource: packageOnlyFetcher.fetchSource,
      ...supervisorBindings(),
    },
  });
  const packageOnlyPaths = appPaths('package-only-probe');
  assert(packageOnlyState.strategy === 'package-only', 'Package-only provenance is recorded.');
  assert(packageOnlyFetcher.fetched.length === 0, 'Package-only install fetches no external source.');
  assert(packageOnlyRec.calls.length === 0, 'Package-only install runs no package manager or build command.');
  assert(
    fs.readFileSync(path.join(packageOnlyPaths.current, 'catalog', 'payload.txt'), 'utf8') === 'packaged payload',
    'Package-only install promotes the payload already present in the verified package.',
  );
  await engine.uninstallApp(packageOnlyManifest, {
    run: packageOnlyRec.run,
    fetchSource: packageOnlyFetcher.fetchSource,
    ...supervisorBindings(),
  });
  assert(!fs.existsSync(packageOnlyPaths.root), 'Package-only uninstall removes its complete app root.');

  // -------------------------------------------------------------------------
  // Required and optional declarations register app claims at install, while
  // only the required model is ensured. Uninstall drops both claims without
  // removing the shared Ollama model itself.
  // -------------------------------------------------------------------------
  const claimedModelDir = fs.mkdtempSync(path.join(root, 'model-claim-'));
  fs.cpSync(PACKAGE_DIR, claimedModelDir, { recursive: true });
  const claimedRaw = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'cortex-app.json'), 'utf8')) as Record<string, unknown>;
  claimedRaw.id = 'model-claim-probe';
  claimedRaw.cortexApiRange = '>=1.9 <2';
  claimedRaw.models = [
    { id: 'qwen', store: 'ollama', name: 'qwen2.5:7b', sizeBytes: 1, required: true },
    { id: 'phi', store: 'ollama', name: 'phi3:mini', sizeBytes: 1, required: false },
  ];
  claimedRaw.surfaces = { ...(claimedRaw.surfaces as Record<string, unknown>), mcp: [] };
  fs.writeFileSync(path.join(claimedModelDir, 'cortex-app.json'), JSON.stringify(claimedRaw));
  const claimedManifest = readCortexAppManifest(path.join(claimedModelDir, 'cortex-app.json'));
  assert(claimedManifest, 'The model-claim fixture manifest is valid.');
  const ollamaManifest = ollamaManifestPath('qwen2.5:7b');
  fs.mkdirSync(path.dirname(ollamaManifest), { recursive: true });
  fs.writeFileSync(ollamaManifest, '{}');
  const claimedBindings = { run: recorder().run, fetchSource: fakeFetcher().fetchSource, ...supervisorBindings() };
  await engine.installApp({ manifest: claimedManifest, packageDir: claimedModelDir, bindings: claimedBindings });
  const modelKey = modelKeyForSpec({ store: 'ollama', name: 'qwen2.5:7b' });
  const optionalModelKey = modelKeyForSpec({ store: 'ollama', name: 'phi3:mini' });
  assert(
    readModelLedger()[modelKey]?.some((consumer) => consumer.kind === 'app' && consumer.id === claimedManifest.id),
    'Installing a required declared model records the app as its shared-store consumer.',
  );
  assert(
    readModelLedger()[optionalModelKey]?.some((consumer) => consumer.kind === 'app' && consumer.id === claimedManifest.id),
    'Installing an optional declaration records usage without downloading it.',
  );
  await engine.uninstallApp(claimedManifest, claimedBindings);
  assert(
    !readModelLedger()[modelKey]?.some((consumer) => consumer.kind === 'app' && consumer.id === claimedManifest.id),
    'Uninstall drops only the app claim, leaving the shared Ollama manifest in place.',
  );
  assert(
    !readModelLedger()[optionalModelKey]?.some((consumer) => consumer.kind === 'app' && consumer.id === claimedManifest.id),
    'Uninstall drops the optional declaration claim too.',
  );
  assert(fs.existsSync(ollamaManifest), 'Uninstall must not delete a shared model it merely claimed.');

  // -------------------------------------------------------------------------
  // Uninstall.
  // -------------------------------------------------------------------------
  // Docker stopped: uninstall refuses before stopping anything, with the
  // wording the card turns into Start Docker, and the app stays installed.
  const stoppedRec = recorder({ 'docker info': { code: 1 } });
  await rejectsWith(
    () => engine.uninstallApp(manifest, { run: stoppedRec.run, fetchSource: fetcher.fetchSource, ...supervisorBindings() }),
    'docker_not_running',
    'uninstall with Docker stopped',
  );
  assert(
    !stoppedRec.lines().some((line) => line.includes(' down ')),
    `Uninstall with Docker stopped must not run compose. Saw: ${stoppedRec.lines().join(' | ')}`,
  );
  assert(fs.existsSync(paths.current), 'A refused uninstall leaves the app in place.');
  assert(readAppInstallState('probe').status === 'installed', 'A refused uninstall keeps the app installed, so it can be retried.');
  {
    let message = '';
    try { await engine.uninstallApp(manifest, { run: stoppedRec.run, fetchSource: fetcher.fetchSource, ...supervisorBindings() }); }
    catch (error) { message = (error as Error).message; }
    // The same wording as install's preflight, which is pinned to the card's prefixes below.
    const { DOCKER_NOT_RUNNING_MESSAGE } = await import('../lib/appstore/engine/preflight');
    assert(
      message === DOCKER_NOT_RUNNING_MESSAGE,
      `The card cannot offer Start Docker for a refused uninstall: ${JSON.stringify(message)}`,
    );
  }

  const downRec = recorder();
  const uninstallProgress: Array<{ progress: number; phase: string }> = [];
  await engine.uninstallApp(
    manifest,
    { run: downRec.run, fetchSource: fetcher.fetchSource, ...supervisorBindings() },
    (event) => uninstallProgress.push(event),
  );
  assert(
    uninstallProgress.map((event) => event.phase).join('|') === 'Stopping services|Taking the stack down|Removing files|Removed',
    `Uninstall reports renderable lifecycle phases. Saw: ${JSON.stringify(uninstallProgress)}`,
  );
  assert(
    downRec.lines().some((line) => line.includes('down -v --remove-orphans')),
    `Uninstall takes the stack down with its volumes. Saw: ${downRec.lines().join(' | ')}`,
  );
  assert(!fs.existsSync(paths.root), 'Uninstall removes the whole app root.');
  assert(
    !downRec.lines().some((line) => / -p (probe|openbot|postiz)\b/.test(line)),
    `An uninstall must never address a bare product name as its compose project. Saw: ${downRec.lines().join(' | ')}`,
  );
  assert(readAppInstallState('probe').status === 'absent', 'An uninstalled app reads as absent.');

  // Docker Desktop removed: its VM took the stack with it, so uninstall
  // completes without compose instead of asking for Docker to be installed.
  await engine.installApp({ manifest, packageDir: PACKAGE_DIR, bindings: { run: recorder().run, fetchSource: fetcher.fetchSource, ...supervisorBindings() } });
  const noDockerRec = recorder({ 'docker --version': { code: 127 } });
  await engine.uninstallApp(manifest, { run: noDockerRec.run, fetchSource: fetcher.fetchSource, ...supervisorBindings() });
  assert(!noDockerRec.lines().some((line) => line.includes(' down ')), 'Without a docker CLI there is no compose to run.');
  assert(readAppInstallState('probe').status === 'absent', 'Uninstall completes when Docker itself is gone.');

  // A route returns immediately after startOperation. Before the engine has
  // reported its first phase, the legacy card adapter must still be renderable.
  let releaseStatusProbe!: () => void;
  const statusProbeDone = new Promise<void>((resolve) => {
    releaseStatusProbe = resolve;
  });
  const statusProbe = startOperation('status-probe', 'uninstall', async () => statusProbeDone);
  assert(statusProbe.started, 'The status probe starts its operation.');
  assert(
    legacyOpStatus('status-probe').phase === 'Uninstalling…',
    'A just-started uninstall has a non-empty legacy card phase.',
  );
  releaseStatusProbe();

  // -------------------------------------------------------------------------
  // Failures. Each must name its own cause and leave a recoverable state.
  // -------------------------------------------------------------------------
  const missingDocker = recorder({ 'docker --version': { code: 127 } });
  await rejectsWith(
    () => engine.installApp({
      manifest,
      packageDir: PACKAGE_DIR,
      bindings: { run: missingDocker.run, fetchSource: fetcher.fetchSource, ...supervisorBindings() },
    }),
    'preflight_missing',
    'docker missing',
  );
  assert(
    !missingDocker.lines().some((line) => line.includes('compose')),
    'Nothing may be built when preflight fails.',
  );

  // A preflight failure has to name a remedy. This is the property the retired
  // GitNexus installer tested on its own messages: without it, a missing tool
  // fails deep inside a build with output nobody can act on.
  const { runPreflight, parseMajor } = await import('../lib/appstore/engine/preflight');
  const remedy = async (probe: () => Promise<{ code: number; stdout: string; stderr: string }>) => {
    try {
      await runPreflight([{ tool: 'node', minimumMajor: 22 }], probe as never, root);
    } catch (error) { return (error as Error).message; }
    return '';
  };
  const missing = await remedy(async () => ({ code: 127, stdout: '', stderr: '' }));
  assert(missing.includes('nodejs.org'), `A missing tool must say where to get it. Saw: ${missing}`);
  const old = await remedy(async () => ({ code: 0, stdout: 'v20.1.0', stderr: '' }));
  assert(old.includes('20'), `An outdated tool must name the version found. Saw: ${old}`);
  assert(old.includes('22'), `An outdated tool must name the version required. Saw: ${old}`);
  assert(parseMajor('v20.1.0') === 20, 'The version parser reads a plain `vMAJOR.MINOR`.');
  const failed = readAppInstallState('probe');
  assert(failed.status === 'error' && failed.lastError?.code === 'preflight_missing', 'The failure is recorded.');

  const deadDocker = recorder({ 'docker info': { code: 1 } });
  await rejectsWith(
    () => engine.installApp({
      manifest,
      packageDir: PACKAGE_DIR,
      bindings: { run: deadDocker.run, fetchSource: fetcher.fetchSource, ...supervisorBindings() },
    }),
    'docker_not_running',
    'docker installed but stopped',
  );

  // The Store card offers "Install Docker" / "Start Docker" only for failures
  // it can classify, and it classifies by wording. Pin the engine's wording to
  // the card's prefixes so a reworded preflight cannot silently turn the fix
  // back into a red error block.
  const dockerControl = fs.readFileSync(path.join(REPO_ROOT, 'components', 'session-workspace', 'DockerInstallButton.tsx'), 'utf8');
  const classifier = dockerControl.slice(dockerControl.indexOf('function dockerIssue'), dockerControl.indexOf('type DockerInstallOutcome'));
  const cardPrefixes = (issue: string) => [...classifier.matchAll(new RegExp(`message\\.startsWith\\('([^']+)'\\)\\) return '${issue}'`, 'g'))].map((match) => match[1]);
  const engineMessage = async (probe: Record<string, { code: number }>) => {
    try {
      await engine.installApp({
        manifest,
        packageDir: PACKAGE_DIR,
        bindings: { run: recorder(probe).run, fetchSource: fetcher.fetchSource, ...supervisorBindings() },
      });
    } catch (error) { return (error as Error).message; }
    return '';
  };
  for (const [probe, issue] of [[{ 'docker --version': { code: 127 } }, 'missing'], [{ 'docker info': { code: 1 } }, 'stopped']] as const) {
    const message = await engineMessage(probe);
    assert(
      cardPrefixes(issue).some((prefix) => message.startsWith(prefix)),
      `The Store card cannot recognise the engine's ${issue}-Docker message, so it shows an error instead of a fix: ${JSON.stringify(message)}`,
    );
  }

  // An installed compose app can also meet Docker at Open: its openPath reports
  // docker_missing / docker_not_running, the surface route turns that into the
  // engine's wording, Electron's IPC prefix is stripped before the card
  // classifies it, and Docker coming back reopens the app instead of updating it.
  const { appOpenErrorMessage } = await import('../lib/appstore/surface-open-error');
  const { ipcErrorMessage } = await import('../lib/ipc-error-message');
  for (const [code, issue] of [['docker_missing', 'missing'], ['docker_not_running', 'stopped']] as const) {
    const viaIpc = `Error invoking remote method 'appstore-app:open-surface': Error: ${appOpenErrorMessage({ error: 'app words', code })}`;
    const message = ipcErrorMessage(new Error(viaIpc), 'fallback');
    assert(cardPrefixes(issue).some((prefix) => message.startsWith(prefix)),
      `The Store card cannot recognise an app's ${code} Open failure: ${JSON.stringify(message)}`);
  }
  assert(appOpenErrorMessage({ error: 'The app is updating.', code: 'other' }) === 'The app is updating.', 'An app\'s own Open error must reach the card unchanged.');
  assert(appOpenErrorMessage({}) === 'The app did not return an open URL.', 'Open without a message needs a fallback.');
  const storeCardSource = fs.readFileSync(path.join(REPO_ROOT, 'components', 'appstore', 'AppStorePanel.tsx'), 'utf8');
  assert(/message: ipcErrorMessage\(e, `Could not open \$\{product\.name\}`\)/.test(storeCardSource), 'Open errors must be unwrapped before the card classifies them.');
  assert(/onDockerReady=\{\(\) => void \(error\.retry === 'open'\s*\? openDeclaredSurface\(product, 'window'\)/.test(storeCardSource),
    'Docker coming back after a failed Open must reopen the app, not rebuild it.');

  // A pin that does not match what landed is the failure this design exists to
  // prevent, so the default fetcher verifies HEAD rather than trusting git.
  const wrongCommit = recorder({ 'git rev-parse': { code: 0, stdout: 'deadbeef'.repeat(5) } });
  await rejectsWith(
    () => engine.installApp({
      manifest,
      packageDir: PACKAGE_DIR,
      bindings: { run: wrongCommit.run, fetchSource: engine.gitFetchSource, ...supervisorBindings() },
    }),
    'source_pin_mismatch',
    'checkout landing on the wrong commit',
  );

  // An unenforced pin reads as safe, so declaring digests must fail loudly
  // until digest verification actually exists.
  const digestManifest = {
    ...manifest,
    install: {
      ...manifest.install,
      compose: { file: 'deploy/compose.yaml', images: { probe: `sha256:${'a'.repeat(64)}` }, settingsEnv: {}, profiles: {} },
    },
  };
  await rejectsWith(
    () => engine.installApp({
      manifest: digestManifest,
      packageDir: PACKAGE_DIR,
      bindings: { run: recorder().run, fetchSource: fetcher.fetchSource, ...supervisorBindings() },
    }),
    'strategy_digest_pinning_unimplemented',
    'digest-pinned images',
  );

  // Ports: the range is scanned in order, and two services never collide.
  const twoServices = [
    { id: 'a', start: null, profile: null, healthPath: '/h', portRange: [5000, 5002] as [number, number], portEnv: 'A_PORT' },
    { id: 'b', start: null, profile: null, healthPath: '/h', portRange: [5000, 5002] as [number, number], portEnv: 'B_PORT' },
  ];
  const picked = await engine.selectPorts(twoServices, async (port) => port !== 5000);
  assert(picked.a === 5001 && picked.b === 5002, `Busy ports are skipped and services never share. Saw: ${JSON.stringify(picked)}`);

  const hostServices = twoServices.map((service) => ({ ...service, portAllocation: 'host' as const }));
  const hostPicked = await engine.selectPorts(
    hostServices,
    async (port) => port !== firstDevelopmentBlock[0],
    firstDevelopmentBlock,
  );
  assert(
    hostPicked.a === firstDevelopmentBlock[0] + 1 && hostPicked.b === firstDevelopmentBlock[0] + 2,
    `Host-owned services stay inside their app block and skip busy ports. Saw: ${JSON.stringify(hostPicked)}`,
  );
  await rejectsWith(
    () => engine.selectPorts(hostServices, async () => true),
    'app_port_block_missing',
    'a host-owned service without an allocated block',
  );

  await rejectsWith(
    () => engine.selectPorts(twoServices.slice(0, 1), async () => false),
    'no_free_port',
    'a range with nothing free',
  );

  // A stack that starts but never answers must name the service, not just fail.
  let healthError: Error | null = null;
  try {
    await engine.waitForHealth(
      [twoServices[0]!],
      { a: 5001 },
      async () => 0,
      { timeoutMs: 5, intervalMs: 1, sleep: async () => {} },
    );
  } catch (error) { healthError = error as Error; }
  assert((healthError as { code?: string } | null)?.code === 'health_timeout', 'A silent service times out.');
  assert(healthError!.message.includes('"a"'), 'The timeout names the service that never answered.');
  assert(healthError!.message.includes('5001'), 'The timeout names the address it was watching.');

  // A package with no manifest is not an app.
  const empty = fs.mkdtempSync(path.join(root, 'empty-'));
  await rejectsWith(
    () => engine.installApp({
      manifest,
      packageDir: empty,
      bindings: { run: recorder().run, fetchSource: fetcher.fetchSource, ...supervisorBindings() },
    }),
    'package_not_an_app',
    'a package directory with no manifest',
  );

  // Two installed apps must never shadow each other's MCP server. "probe"
  // itself is uninstalled/errored by this point in the file, so this stands
  // up its own pair of apps sharing one MCP name rather than relying on
  // ambient state left by earlier tests. `stageAppPackage` copies the package
  // directory's own cortex-app.json onto disk, so the shared name has to be
  // baked into a package fixture on disk — an in-memory manifest override
  // passed to `installApp` never reaches what actually gets staged.
  function mcpFixture(id: string): string {
    const dir = fs.mkdtempSync(path.join(root, `${id}-`));
    fs.cpSync(PACKAGE_DIR, dir, { recursive: true });
    const raw = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'cortex-app.json'), 'utf8')) as Record<string, unknown>;
    raw.id = id;
    raw.surfaces = { ...(raw.surfaces as Record<string, unknown>), mcp: [{ name: 'shared-mcp', transport: 'stdio', cmd: 'node', args: ['mcp/server.mjs'] }] };
    fs.writeFileSync(path.join(dir, 'cortex-app.json'), JSON.stringify(raw));
    return dir;
  }

  const ownerDir = mcpFixture('conflict-owner');
  const ownerManifest = readCortexAppManifest(path.join(ownerDir, 'cortex-app.json'));
  assert(ownerManifest, 'The MCP-owner fixture manifest is valid.');
  await engine.installApp({
    manifest: ownerManifest,
    packageDir: ownerDir,
    bindings: { run: recorder().run, fetchSource: fakeFetcher().fetchSource, ...supervisorBindings() },
  });
  assert(readAppInstallState('conflict-owner').status === 'installed', 'The MCP owner installs cleanly.');

  const shadowDir = mcpFixture('conflict-shadow');
  const shadowManifest = readCortexAppManifest(path.join(shadowDir, 'cortex-app.json'));
  assert(shadowManifest, 'The MCP-shadow fixture manifest is valid.');
  await rejectsWith(
    () => engine.installApp({
      manifest: shadowManifest,
      packageDir: shadowDir,
      bindings: { run: recorder().run, fetchSource: fakeFetcher().fetchSource, ...supervisorBindings() },
    }),
    'mcp_name_conflict',
    'a second app declaring an MCP name an installed app already provides',
  );
  assert(
    readAppInstallState('conflict-shadow').status !== 'installed',
    'The conflicting app must not be left in an installed state.',
  );

  console.log('verify:appstore-engine OK');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
