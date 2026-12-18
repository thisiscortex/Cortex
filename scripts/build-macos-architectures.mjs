import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { assertTargetArch } from '../electron/native-arch-policy.js';

const args = process.argv.slice(2).filter((arg) => arg !== '--');
const requested = args.length === 0 ? 'both' : args.length === 2 && args[0] === '--arch' ? args[1] : null;
if (!requested) throw new Error('Usage: build-macos-architectures.mjs [--arch both|arm64|x64]');
if (process.platform === 'win32') { run('bun', ['run', 'dist:dir']); process.exit(0); }
if (process.platform !== 'darwin') throw new Error('macOS packaging requires a macOS host');
const arches = requested === 'both' ? [process.arch, process.arch === 'arm64' ? 'x64' : 'arm64'] : [assertTargetArch(requested)];
arches.forEach(assertTargetArch);
const root = process.cwd();
// Packaging and signing each architecture is independent work, so both run at
// once. CORTEX_MACOS_PARALLEL_PACKAGING=0 packages them one after another.
const parallel = arches.length > 1 && process.env.CORTEX_MACOS_PARALLEL_PACKAGING !== '0';
function buildEnv(env = {}) { return { ...process.env, NODE_OPTIONS: process.env.NODE_OPTIONS || '--max-old-space-size=8192', ...env }; }
function run(command, args, env = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: buildEnv(env) });
  if (result.error || result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${result.status})`);
}

const children = new Set();
function stopChildren() {
  for (const child of children) { try { process.kill(-child.pid, 'SIGTERM'); } catch {} }
}
process.on('SIGINT', () => { stopChildren(); process.exit(130); });
process.on('SIGTERM', () => { stopChildren(); process.exit(143); });

// Each line of a parallel step is prefixed with its architecture, so the two
// interleaved logs stay readable (Builder still finds CORTEX_BUILDER_* markers).
function runPrefixed(prefix, command, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: buildEnv(env), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    children.add(child);
    for (const [source, sink] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      let pending = '';
      source.setEncoding('utf8');
      source.on('data', (chunk) => {
        const lines = (pending + chunk).split('\n');
        pending = lines.pop();
        for (const line of lines) sink.write(`${prefix}${line}\n`);
      });
      source.on('end', () => { if (pending) sink.write(`${prefix}${pending}\n`); });
    }
    child.on('error', reject);
    child.on('close', (code, signal) => {
      children.delete(child);
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(' ')} failed (${signal || code})`));
    });
  });
}

const appDirFor = (arch) => (parallel ? `.next/electron-app-${arch}` : '.next/electron-app');
const archEnv = (arch) => ({
  CORTEX_TARGET_NODE_MODULES: path.join(root, '.next', 'target-modules', arch, 'node_modules'),
  CORTEX_ELECTRON_APP_DIR: appDirFor(arch),
});
function packagedApp(arch) {
  const out = path.join(root, 'dist-electron', arch === 'arm64' ? 'mac-arm64' : 'mac');
  const apps = fs.readdirSync(out).filter((name) => name.endsWith('.app'));
  if (apps.length !== 1) throw new Error(`Expected one ${arch} app in ${out}`);
  return path.join(out, apps[0]);
}

async function packageArch(arch, exec) {
  await exec('bun', ['x', '--no-install', 'electron-builder', '--config', 'electron-builder.config.cjs', '--dir', `--${arch}`], archEnv(arch));
  const app = packagedApp(arch);
  // An unsigned build leaves only Electron's linker signature on the bundle,
  // which fails strict verification. Seal it ad hoc, the same as `dist:dir`.
  if (process.env.CSC_IDENTITY_AUTO_DISCOVERY === 'false') await exec('node', ['scripts/sign-macos-local-adhoc.mjs', app]);
  await exec('node', ['scripts/verify-macho-arch.mjs', app, arch]);
  await exec('node', ['scripts/verify-bundle-budget.mjs', app, '--arch', arch]);
}

run('bun', ['run', 'clean']);
run('bun', ['run', 'build:standalone']);
// Dependency staging is short and shares Bun's cache, so it stays sequential.
for (const arch of arches) {
  console.log(`CORTEX_BUILDER_PHASE=Preparing macOS ${arch} dependencies`);
  run('node', ['scripts/prepare-target-arch-modules.mjs', '--arch', arch]);
  run('node', ['electron/write-app-manifest.mjs'], archEnv(arch));
  // DeskDive ships inside the app (pinned, sha256-verified at build time),
  // never downloaded on use. Fails the build on any pin mismatch.
  run('node', ['scripts/prepare-deskdive.mjs', '--target', `mac-${arch}`]);
}
if (parallel) {
  console.log(`CORTEX_BUILDER_PHASE=Packaging macOS ${arches.join(' + ')}`);
  const started = Date.now();
  try {
    await Promise.all(arches.map((arch) => packageArch(arch, (command, args, env) => runPrefixed(`[${arch}] `, command, args, env))));
  } catch (error) {
    stopChildren();
    throw error;
  }
  console.log(`Packaged ${arches.join(' + ')} in parallel in ${Math.round((Date.now() - started) / 1000)}s`);
} else {
  for (const arch of arches) {
    console.log(`CORTEX_BUILDER_PHASE=Packaging macOS ${arch}`);
    await packageArch(arch, async (command, args, env) => run(command, args, env));
  }
}
// Launch smokes run one at a time after packaging: the x64 smoke runs under
// Rosetta, and competing with signing or another app's startup made its
// /api/about probe time out.
for (const arch of arches) {
  const app = packagedApp(arch);
  if (process.arch === 'x64' && arch === 'arm64') console.log('CORTEX_BUILDER_VERIFICATION=arm64: static only on Intel; runtime smoke requires Apple Silicon');
  // Explicit opt-in for a host where Rosetta cannot start the Intel runtime (for
  // example under severe memory pressure, V8 fails to reserve its code range).
  // Architecture, signing and bundle-budget checks above still ran.
  else if (process.env.CORTEX_SKIP_CROSS_ARCH_SMOKE === '1' && arch !== process.arch) console.log(`CORTEX_BUILDER_VERIFICATION=${arch}: architecture and bundle budget passed; launch smoke skipped (CORTEX_SKIP_CROSS_ARCH_SMOKE=1)`);
  else {
    console.log(`CORTEX_BUILDER_PHASE=Launch-testing macOS ${arch}`);
    run('node', ['scripts/verify-macos-app-smoke.mjs', app, arch]);
    console.log(`CORTEX_BUILDER_VERIFICATION=${arch}: architecture, bundle contents, native modules and launch passed`);
  }
}
