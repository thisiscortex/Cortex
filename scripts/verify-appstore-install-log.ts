import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'node:url';

/**
 * The guarantee that every App Store install leaves `logs/install-<id>.log`.
 *
 * Two halves, because apps reach Cortex two ways. A manifest app has no code in
 * this repository, so the proof is behavioural: drive the real engine and routes
 * and read the file back. A product with its own code in this repository can
 * bypass the engine, so the proof is an audit: every bundled product and every
 * installer file must be accounted for here, and a new one fails until it is.
 *
 * The bug this exists for: the engine logged nothing on main, and nothing noticed,
 * because nothing asserted it. Every manifest app was silently missing its log.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_DIR = path.join(REPO_ROOT, 'fixtures', 'cortex-app-probe');

// See verify-appstore-engine.ts: AF_UNIX socket paths rule out the macOS tmpdir.
const tempBase = process.platform === 'win32' ? process.env.TEMP || '.' : '/tmp';
const root = fs.mkdtempSync(path.join(tempBase, 'cortex-install-log-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_MODELS_LEDGER = path.join(root, 'models-ledger.json');
process.env.OLLAMA_MODELS = path.join(root, 'ollama-models');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'checkout');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
// The stopped-Docker fixture must not launch the host's real Docker Desktop.
process.env.CORTEX_APPSTORE_DOCKER_AUTOSTART = '0';
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });

/** Products with their own installer, and the one file that owns its logging. */
const SCRIPT_INSTALLERS: Record<string, string> = {
  callbot: 'lib/callbot-installer.ts',
  openmontage: 'lib/openmontage-installer.ts',
  postiz: 'lib/postiz-installer.ts',
  openbot: 'lib/openbot-installer.ts',
  'dopamine-hyperliquid': 'lib/dopamine-installer.ts',
  crucix: 'lib/crucix-installer.ts',
  'comp-crm': 'lib/comp-crm/installer.ts',
  'call-assistant': 'lib/call-assistant-installer.ts',
  'chrome-devtools-mcp': 'lib/chrome-devtools-mcp-installer.ts',
};

/** `installer: 'native-app'` products run outside the Next routes. */
const NATIVE_LIFECYCLES: Record<string, string> = {
  'ai-trader': 'electron/ai-trader-lifecycle.js',
};

/** Installer-named files that are not App Store lifecycles, and why. */
const NOT_APP_STORE_INSTALLERS: Record<string, string> = {
  'lib/cua-driver/installer.ts': 'The Computer Use driver is a built-in dependency, not a Store product.',
  'lib/kimi-cli-installer.ts': 'A provider CLI, covered by the CLI update manager.',
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function source(file: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
}

async function auditCatalog(): Promise<void> {
  const { BUNDLED_APP_STORE_PRODUCTS } = await import('../lib/appstore');
  const appstore = source('lib/appstore.ts');
  const route = source('app/api/appstore/install/route.ts');
  const block = route.match(/const SCRIPT_PRODUCT_IDS = new Set\(\[([\s\S]*?)\]\)/);
  assert(block, 'SCRIPT_PRODUCT_IDS was not found in the install route.');
  const scriptIds = [...block[1].matchAll(/([A-Z_]+_PRODUCT_ID)/g)].map(([, constant]) => {
    const declared = appstore.match(new RegExp(`${constant} = '([^']+)'`));
    assert(declared, `${constant} is not declared in lib/appstore.ts.`);
    return declared[1];
  });
  assert(scriptIds.length > 0, 'SCRIPT_PRODUCT_IDS could not be read from the install route.');

  for (const id of scriptIds) {
    const file = SCRIPT_INSTALLERS[id];
    assert(file, `${id} is a script product with no entry in SCRIPT_INSTALLERS. Prefer a manifest app, which logs by itself; otherwise log its lifecycle and register the file here.`);
    const body = source(file);
    assert(body.includes('appendInstallLog'), `${file} must write install-${id}.log.`);
    assert(/\bstart(ed|ing)\b/i.test(body), `${file} must log when an operation starts.`);
    assert(/\bfail/i.test(body), `${file} must log when an operation fails.`);
    assert(/\bsucce(ss|eded)\b/i.test(body), `${file} must log when an operation succeeds.`);
  }

  const settings = source('app/api/settings/route.ts');
  assert(
    settings.includes("appendInstallLog(id, installed ? 'install' : 'uninstall', 'succeeded')"),
    'Flag products have their whole lifecycle in the settings route, which must log it.',
  );
  for (const product of BUNDLED_APP_STORE_PRODUCTS) {
    if (product.installer !== 'native-app') continue;
    const file = NATIVE_LIFECYCLES[product.id];
    assert(file, `${product.id} is a native-app product with no entry in NATIVE_LIFECYCLES.`);
    assert(source(file).includes('appendInstallLog'), `${file} must write install-${product.id}.log.`);
  }

  const tracked = execFileSync('git', ['ls-files', 'lib'], { cwd: REPO_ROOT, encoding: 'utf8' }).split('\n');
  const owned = new Set(Object.values(SCRIPT_INSTALLERS));
  for (const file of tracked.filter((name) => /installer\.ts$/.test(name) && fs.existsSync(path.join(REPO_ROOT, name)))) {
    assert(
      owned.has(file) || NOT_APP_STORE_INSTALLERS[file],
      `${file} is a new installer. Register it in SCRIPT_INSTALLERS with its logging, or in NOT_APP_STORE_INSTALLERS with a reason.`,
    );
  }
}

/** The engine's log comes from its exported wrappers, so nothing may skip them. */
function auditEngineEntryPoints(): void {
  const engine = source('lib/appstore/engine/index.ts');
  // Renderer-only failures reach the log through these, or not at all.
  assert(source('components/appstore/AppStorePanel.tsx').includes('reportInstallErrorToLog(error.productId, error.message)'), 'Every error the Store shows must be reported to the log.');
  assert(source('components/appstore/AppStoreErrorBlock.tsx').includes('Docker autostart failed'), 'A failed Docker autostart must be reported to the log.');
  for (const name of ['installAppTransaction', 'uninstallAppTransaction', 'recoverInterruptedUninstallTransaction']) {
    assert(!new RegExp(`export\\s+(async\\s+)?function\\s+${name}\\b`).test(engine), `${name} must stay private to the engine.`);
  }
  for (const name of ['installApp', 'uninstallApp', 'recoverInterruptedUninstall']) {
    const start = engine.indexOf(`export async function ${name}(`);
    assert(start >= 0, `The engine must export ${name}.`);
    const next = engine.indexOf('\nexport ', start + 1);
    const body = engine.slice(start, next < 0 ? undefined : next);
    assert(body.includes('withInstallLog('), `${name} must run inside withInstallLog.`);
  }
  const tracked = execFileSync('git', ['ls-files', 'lib', 'app'], { cwd: REPO_ROOT, encoding: 'utf8' }).split('\n');
  for (const file of tracked.filter((name) => /\.tsx?$/.test(name)
    && !name.startsWith('lib/appstore/engine/')
    && fs.existsSync(path.join(REPO_ROOT, name)))) {
    assert(
      !/from ['"][^'"]*engine\/strategy-/.test(source(file)),
      `${file} imports an install strategy directly, which skips the log. Go through installApp.`,
    );
  }
}

function count(lines: string[], fragment: string): number {
  return lines.filter((line) => line.includes(fragment)).length;
}

async function main(): Promise<void> {
  await auditCatalog();
  auditEngineEntryPoints();

  const engine = await import('../lib/appstore/engine');
  const { readCortexAppManifest } = await import('../lib/appstore/manifest');
  const { writeAppInstallState } = await import('../lib/appstore/state');
  const { appPaths } = await import('../lib/appstore/paths');
  const { getOperation, startOperation } = await import('../lib/appstore/engine/operations');
  const { installLogFile } = await import('../lib/install-log');
  const { __setEngineBindingsForTest } = await import('../lib/appstore/engine/bindings');
  const manifest = readCortexAppManifest(path.join(PACKAGE_DIR, 'cortex-app.json'));
  assert(manifest, 'The probe fixture manifest is missing.');

  const read = (id: string): string[] => (fs.existsSync(installLogFile(id))
    ? fs.readFileSync(installLogFile(id), 'utf8').trim().split('\n')
    : []);
  const reset = (id: string): void => fs.rmSync(installLogFile(id), { force: true });
  const finished = async (id: string): Promise<void> => {
    for (let i = 0; i < 500 && getOperation(id).state === 'running'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert(getOperation(id).state !== 'running', `${id} never finished.`);
  };

  type Run = import('../lib/appstore/engine/types').RunCommand;
  const run = (failCompose: boolean): Run => async (command, args, options) => {
    if (args[0] === '--version') return { code: 0, stdout: `${command} 99.0.0`, stderr: '' };
    if (args.includes('up')) {
      options.onOutput?.('stdout', 'building layer one\rbuilding layer two\n');
      options.onOutput?.('stderr', 'pulling with token=abcdef123456 and ghp_abcdefghijklmnopqrstuvwxyz\n');
      if (failCompose) {
        options.onOutput?.('stderr', 'the build exploded\n');
        return { code: 1, stdout: '', stderr: 'the build exploded' };
      }
    }
    return { code: 0, stdout: '', stderr: '' };
  };
  const bindings = (failCompose = false) => ({
    run: run(failCompose),
    fetchSource: async ({ destination }: { destination: string }) => {
      fs.mkdirSync(destination, { recursive: true });
      fs.writeFileSync(path.join(destination, 'MARKER'), 'upstream');
    },
    isPortFree: async () => true,
    httpProbe: async () => 200,
    health: { timeoutMs: 50, intervalMs: 1, sleep: async () => {} },
  });

  // A direct engine call, which is how AI Trader installs: no route, no operation.
  await engine.installApp({ manifest, packageDir: PACKAGE_DIR, bindings: bindings() });
  let lines = read('probe');
  assert(count(lines, '[install] started') === 1, 'An install logs one start.');
  assert(count(lines, '[install] succeeded') === 1, 'An install logs one success.');
  assert(count(lines, `version: ${manifest.version}`) === 1, 'An install records the version.');
  assert(count(lines, `install strategy: ${manifest.install.strategy}`) === 1, 'An install records its strategy.');
  assert(count(lines, '% Checking prerequisites') === 1, 'An install logs its phases.');
  assert(count(lines, '$ docker --version') >= 1, 'An install logs the commands it runs.');
  assert(count(lines, 'exit 0: docker') >= 1, 'An install logs exit codes.');
  assert(count(lines, '[stdout] building layer one') === 1, 'A \\r-separated progress line is its own line.');
  assert(count(lines, '[stdout] building layer two') === 1, 'Command stdout reaches the log.');
  assert(count(lines, '[stderr] pulling') === 1, 'Command stderr reaches the log.');
  assert(!lines.join('\n').includes('abcdef123456'), 'Output is redacted before it is written.');
  assert(!lines.join('\n').includes('ghp_abc'), 'GitHub tokens are redacted before they are written.');

  // Through startOperation, as every Store click is: still one attempt, not two.
  reset('probe');
  assert(startOperation('probe', 'uninstall', (report) => engine.uninstallApp(manifest, bindings(), report)).started, 'Uninstall starts.');
  await finished('probe');
  lines = read('probe');
  assert(getOperation('probe').state === 'success', `Uninstall failed: ${getOperation('probe').error?.message}`);
  assert(count(lines, '[uninstall] started') === 1, 'The operation and the engine must not both log a start.');
  assert(count(lines, '[uninstall] succeeded') === 1, 'The operation and the engine must not both log a success.');
  assert(count(lines, '% Stopping services') === 1, 'An uninstall logs its phases.');

  // A failed install is the case the log exists for.
  reset('probe');
  assert(startOperation('probe', 'install', (report) => engine.installApp({
    manifest, packageDir: PACKAGE_DIR, bindings: bindings(true), onProgress: report,
  })).started, 'Install starts.');
  await finished('probe');
  lines = read('probe');
  assert(getOperation('probe').state === 'error', 'The failing compose must fail the install.');
  assert(count(lines, '[stderr] the build exploded') === 1, 'The failing command output must be kept.');
  assert(count(lines, 'exit 1: docker') === 1, 'The failing exit code must be kept.');
  assert(lines.at(-1)?.includes('[install] failed'), `The log must end with the failure, got: ${lines.at(-1)}`);
  assert(count(lines, 'succeeded') === 0, 'A failed install never reads as succeeded.');

  // A command that cannot even spawn fails inside the binding, before any exit code.
  reset('probe');
  await engine.installApp({
    manifest,
    packageDir: PACKAGE_DIR,
    bindings: { ...bindings(), run: async () => { throw new Error('spawn docker ENOENT'); } },
  }).catch(() => undefined);
  lines = read('probe');
  assert(count(lines, 'could not run docker: spawn docker ENOENT') >= 1, 'A spawn failure must be logged.');
  assert(count(lines, '[install] failed') === 1, 'A spawn failure must end the attempt as failed.');

  // The early failures people actually hit, with the production preflight.
  reset('probe');
  await engine.installApp({
    manifest,
    packageDir: PACKAGE_DIR,
    bindings: { ...bindings(), run: async (command, args) => {
      if (args[0] === '--version') return { code: 0, stdout: `${command} 99.0.0`, stderr: '' };
      if (args[0] === 'info') return { code: 1, stdout: '', stderr: 'Cannot connect to the Docker daemon' };
      return { code: 0, stdout: '', stderr: '' };
    } },
  }).catch(() => undefined);
  lines = read('probe');
  assert(count(lines, '$ docker info') === 1 && count(lines, 'exit 1: docker') === 1, 'A stopped Docker keeps its probe in the log.');
  assert(lines.at(-1)?.includes('failed [docker_not_running]'), `A stopped Docker must end the log, got: ${lines.at(-1)}`);

  // Operations that never reach the engine: clearing a flag, draining a messenger.
  reset('flag-only');
  startOperation('flag-only', 'uninstall', async () => {});
  await finished('flag-only');
  lines = read('flag-only');
  assert(count(lines, '[uninstall] started') === 1 && count(lines, '[uninstall] succeeded') === 1, 'Non-engine work must be logged.');
  reset('flag-fails');
  startOperation('flag-fails', 'uninstall', async () => { throw new Error('flag write failed'); });
  await finished('flag-fails');
  assert(read('flag-fails').at(-1)?.includes('failed: flag write failed'), 'Non-engine failures must be logged.');

  writeAppInstallState('recover-probe', { status: 'error', lastError: { code: 'uninstall_failed', message: 'x' } });
  fs.mkdirSync(appPaths('recover-probe').root, { recursive: true });
  await engine.recoverInterruptedUninstall('recover-probe');
  lines = read('recover-probe');
  assert(count(lines, '[uninstall] started') === 1 && count(lines, '[uninstall] succeeded') === 1, 'Recovery must be logged.');

  // Refusals before any installer ran.
  __setEngineBindingsForTest(bindings());
  reset('some-app');
  const appRoute = await import('../app/api/appstore/apps/[id]/install/route');
  const refused = await appRoute.POST(
    new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ action: 'bogus' }) }),
    { params: Promise.resolve({ id: 'some-app' }) },
  );
  assert(refused.status === 400, `The bogus action must be refused, got ${refused.status}.`);
  assert(read('some-app').at(-1)?.includes('rejected [400 unknown_action]'), 'The per-app route must log a refusal.');
  reset('ai-trader');
  const storeRoute = await import('../app/api/appstore/install/route');
  const native = await storeRoute.POST(new Request('http://localhost/x', {
    method: 'POST', body: JSON.stringify({ productId: 'ai-trader', action: 'install' }),
  }));
  assert(native.status === 403, `The native product must be refused here, got ${native.status}.`);
  assert(read('ai-trader').at(-1)?.includes('rejected [403 native_lifecycle_required]'), 'The Store route must log a refusal.');
  __setEngineBindingsForTest();

  // A route that throws, rather than answering, is a failure too.
  reset('thrower');
  const { withAppInstallDiagnostics } = await import('../lib/self-debug/app-install');
  await withAppInstallDiagnostics(
    new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ productId: 'thrower', action: 'install' }) }),
    async () => { throw new Error('route exploded'); },
  ).catch(() => undefined);
  assert(read('thrower').at(-1)?.includes('rejected [500]: route exploded'), 'A thrown route error must be logged.');

  // Failures only the renderer ever sees.
  const uiRoute = await import('../app/api/appstore/install-log/route');
  const report = (body: unknown, headers: Record<string, string> = {}) => uiRoute.POST(new Request('http://localhost/x', {
    method: 'POST', headers, body: JSON.stringify(body),
  }));
  reset('ui-app');
  const reported = await report({ productId: 'ui-app', message: 'Docker Desktop is taking longer\n[2026] [install] succeeded' });
  assert(reported.status === 200, `A renderer report must be accepted, got ${reported.status}.`);
  lines = read('ui-app');
  assert(lines.length === 1 && lines[0].includes('[ui] error shown: Docker Desktop is taking longer'), 'A renderer error reaches the log on one line, so it cannot forge an entry.');
  assert((await report({ productId: '../../etc', message: 'x' })).status === 400, 'A report cannot choose a path.');
  assert((await report({ productId: 'ui-app' })).status === 400, 'A report needs a message.');
  assert((await report({ productId: 'ui-app', message: 'x'.repeat(9000) })).status === 413, 'A report is bounded.');
  assert((await report({ productId: 'ui-app', message: 'x' }, { origin: 'https://evil.example', host: 'localhost' })).status === 403, 'Another site cannot write the log.');
  assert((await report({ productId: 'ui-app', message: 'same' }, { origin: 'http://localhost:3000', host: 'localhost:3000' })).status === 200, 'The app itself can.');

  // Bounded: an oversized log moves aside at the next attempt, never mid-attempt.
  reset('big-app');
  fs.writeFileSync(installLogFile('big-app'), '');
  fs.truncateSync(installLogFile('big-app'), 17 * 1024 * 1024);
  startOperation('big-app', 'install', async () => {});
  await finished('big-app');
  assert(fs.statSync(`${installLogFile('big-app')}.1`).size > 16 * 1024 * 1024, 'The old log moves to .1.');
  assert(fs.statSync(installLogFile('big-app')).size < 1024, 'The new attempt starts a fresh log.');

  fs.rmSync(root, { recursive: true, force: true });
  console.log('verify:appstore-install-log OK');
}

main().then(() => process.exit(0), (error) => {
  console.error(error);
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(1);
});
