import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/** Verify GitNexus from its own checkout, the only authored package source. */
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CHECKOUT = process.env.CORTEX_APP_SOURCE_GITNEXUS
  ?? path.resolve(REPO_ROOT, '..', 'cortex-app-gitnexus');
// This installs a real host-bridge Unix socket, and AF_UNIX paths are capped
// at ~104 bytes on macOS. `os.tmpdir()` resolves to a long randomized
// `/var/folders/.../T` path there that blows the limit; `/tmp` does not.
const tempBase = process.platform === 'win32' ? os.tmpdir() : '/tmp';
const root = fs.mkdtempSync(path.join(tempBase, 'cortex-gitnexus-package-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'checkout');
process.env.CORTEX_APPSTORE_ENGINE = '1';
process.env.CORTEX_APP_SOURCE_GITNEXUS = CHECKOUT;
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  assert(fs.existsSync(path.join(CHECKOUT, 'cortex-app.json')), `No GitNexus checkout at ${CHECKOUT}. Set CORTEX_APP_SOURCE_GITNEXUS.`);
  assert(!fs.existsSync(path.join(REPO_ROOT, 'addons', 'cortex-app-gitnexus')), 'GitNexus must not be vendored under addons/.');

  const { readCortexAppManifest } = await import('../lib/appstore/manifest');
  const { enginePackageFor, resolveAppPackage } = await import('../lib/appstore/package-source');
  const engine = await import('../lib/appstore/engine');
  const { appPaths } = await import('../lib/appstore/paths');
  const manifest = readCortexAppManifest(path.join(CHECKOUT, 'cortex-app.json'));
  assert(manifest?.id === 'gitnexus', 'That package does not declare GitNexus.');
  assert(manifest.version === '1.8.0' && manifest.cortexApiRange === '>=1.3 <2', 'GitNexus 1.8 must require Cortex App API 1.3.');
  assert(manifest.surfaces.settings !== false, 'GitNexus must declare its Settings page.');
  assert(fs.existsSync(path.join(CHECKOUT, manifest.surfaces.settings.entry)), 'The declared Settings page must ship.');
  assert(/^\d+\.\d+\.\d+$/.test(manifest.install.npm?.version ?? ''), 'GitNexus must pin an exact npm version.');
  assert(manifest.surfaces.window && 'openPath' in manifest.surfaces.window, 'GitNexus must declare an app-owned managed window.');
  assert(manifest.subscriptions.events.includes('turn.completed'), 'GitNexus must subscribe to completed-turn events.');
  const packageJson = JSON.parse(fs.readFileSync(path.join(CHECKOUT, 'package.json'), 'utf8'));
  assert(packageJson.dependencies?.['@cortex/app-sdk'] === 'github:thisiscortex/cortex-app-sdk#9b2314c287133b15cd14991b51049541cf0a74a7', 'GitNexus must pin app-sdk v0.2.0 exactly.');

  const adapter = path.join(CHECKOUT, manifest.install.adapter ?? '');
  assert(manifest.install.adapter && fs.existsSync(adapter), 'The declared adapter must ship.');
  assert(spawnSync('node', ['--check', adapter], { stdio: 'ignore' }).status === 0, 'The adapter must parse in Node.');

  const local = resolveAppPackage('gitnexus');
  assert(local.trust === 'local-checkout' && local.packageDir === CHECKOUT, 'The explicit checkout must be the only development source.');
  const handled = enginePackageFor('gitnexus');
  assert(handled.handled && 'app' in handled && handled.app.trust === 'local-checkout', 'Engine discovery must use the explicit checkout.');

  const calls: Array<{ command: string; args: string[]; env?: Record<string, string> }> = [];
  const state = await engine.installApp({
    manifest,
    packageDir: CHECKOUT,
    bindings: {
      run: async (command, args, options) => {
        calls.push({ command, args: [...args], env: options.env });
        return { code: 0, stdout: `${command} 99.0.0`, stderr: '' };
      },
      fetchSource: async () => { throw new Error('GitNexus declares no sources.'); },
      isPortFree: async () => true,
      httpProbe: async () => 200,
      health: { timeoutMs: 100, intervalMs: 10, sleep: async () => {} },
    },
  });
  assert(state.status === 'installed', `The local package must install, got ${state.status}.`);
  const adapterCall = calls.find((call) => call.command === 'node' && call.args.some((arg) => arg.endsWith('/cortex/adapter.mjs')));
  assert(adapterCall?.env?.CORTEX_APP_CURRENT_DIR === appPaths('gitnexus').current, 'The adapter must receive the installed current directory.');
  console.log('verify:gitnexus-package OK');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      const { stopService } = await import('../lib/appstore/engine/process-supervisor');
      await stopService('gitnexus', 'control');
    } catch { /* no service was started */ }
    try {
      // `installApp` opens a host-bridge HTTP server for the real spawned
      // service to call home to. It is deliberately not unref'd — a real
      // Cortex process is expected to keep serving it — so this script must
      // close it itself, or the listening socket keeps the process alive
      // forever after the assertions above already passed.
      const { closeAppHostBridge } = await import('../lib/appstore/runtime-manager');
      await closeAppHostBridge('gitnexus');
    } catch { /* no bridge was opened */ }
    fs.rmSync(root, { recursive: true, force: true });
  });
