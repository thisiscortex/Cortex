import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { extractFile, getRawHeader } from '@electron/asar';
import { pathToFileURL } from 'node:url';

const MiB = 1024 * 1024;
const BUDGET_ASAR = 60 * MiB;
// Includes the ~45 MiB CUA SDK dylib, which must stay on disk beside its .node
// addon. It leaves this budget when computer control becomes an App Store
// add-on (plans/ram-and-installer-diet, Phase 4), not by moving it elsewhere.
const BUDGET_UNPACKED = 60 * MiB;

const dist = path.resolve('dist-electron');
const apps = fs.existsSync(dist) ? fs.readdirSync(dist, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap((entry) => {
    const dir = path.join(dist, entry.name);
    return fs.readdirSync(dir).filter((name) => name.endsWith('.app'))
      .map((name) => path.join(dir, name));
  }) : [];
const args = process.argv.slice(2).filter((arg) => arg !== '--');
const archIndex = args.indexOf('--arch');
const targetArch = archIndex >= 0 ? args.splice(archIndex, 2)[1] : process.arch;
if (!['arm64', 'x64'].includes(targetArch)) throw new Error('Expected --arch arm64|x64');
const windowsApp = path.join(dist, targetArch === 'arm64' ? 'win-arm64-unpacked' : 'win-unpacked');
const app = args[0] ? path.resolve(args[0])
  : process.platform === 'win32' && fs.existsSync(windowsApp)
    ? windowsApp
    : apps.find((candidate) => candidate.includes(targetArch === 'arm64' ? '/mac-arm64/' : '/mac/'));
if (!app || !fs.existsSync(app)) throw new Error('No built Electron application found under dist-electron');
const isMacApp = app.endsWith('.app');
const resources = isMacApp ? path.join(app, 'Contents', 'Resources') : path.join(app, 'resources');
const asar = path.join(resources, 'app.asar');
const unpacked = path.join(resources, 'app.asar.unpacked');
const standalone = path.join(resources, 'standalone');
const header = getRawHeader(asar).header;
const modules = header.files.node_modules?.files ?? {};

function treeBytes(entry) {
  if (entry.unpacked) return 0;
  if (entry.files) return Object.values(entry.files).reduce((total, child) => total + treeBytes(child), 0);
  return Number(entry.size || 0);
}
const packages = [];
for (const [name, entry] of Object.entries(modules)) {
  if (name.startsWith('@')) {
    for (const [sub, child] of Object.entries(entry.files || {})) {
      packages.push([`${name}/${sub}`, treeBytes(child)]);
    }
  } else packages.push([name, treeBytes(entry)]);
}
packages.sort((a, b) => b[1] - a[1]);
function treeSize(target) {
  if (!fs.existsSync(target)) return 0;
  const stat = fs.lstatSync(target);
  if (stat.isSymbolicLink()) return 0;
  if (stat.isFile()) return stat.size;
  if (!stat.isDirectory()) return 0;
  return fs.readdirSync(target).reduce((total, name) => total + treeSize(path.join(target, name)), 0);
}
const duBytes = (target) => process.platform === 'win32'
  ? treeSize(target)
  : fs.existsSync(target)
    ? Number(execFileSync('du', ['-sk', target], { encoding: 'utf8' }).split(/\s+/)[0]) * 1024
    : 0;
const sizes = {
  'app.asar': fs.statSync(asar).size,
  'app.asar.unpacked': duBytes(unpacked),
  standalone: duBytes(standalone),
};
console.log(`Bundle: ${app}`);
console.log('Largest asar packages:');
for (const [name, bytes] of packages.slice(0, 15)) {
  console.log(`  ${name.padEnd(38)} ${(bytes / MiB).toFixed(1)} MiB`);
}
for (const [name, bytes] of Object.entries(sizes)) {
  console.log(`${name}: ${(bytes / MiB).toFixed(1)} MiB`);
}
const failures = [];
const voiceAssets = new Set([
  'silero_vad_v5.onnx', 'vad.worklet.bundle.min.js',
  'ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs',
]);
const shippedVoiceAssets = path.join(standalone, 'voice-assets');
const actualVoiceAssets = fs.existsSync(shippedVoiceAssets) ? fs.readdirSync(shippedVoiceAssets) : [];
for (const asset of voiceAssets) {
  if (!actualVoiceAssets.includes(asset)) failures.push(`Missing selected voice asset: ${asset}`);
}
for (const asset of actualVoiceAssets) {
  if (!voiceAssets.has(asset)) failures.push(`Unreviewed voice asset shipped: ${asset}`);
}
// VAD and ORT are renderer-bundled; the server reads the four assets above.
// Search nested dependency trees too, so a new trace cannot silently restore
// complete ORT variants or the TypeScript toolchain in standalone/node_modules.
function checkTracedPackages(directory) {
  if (!fs.existsSync(directory)) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const child = path.join(directory, entry.name);
    if (entry.name === 'node_modules') {
      for (const forbidden of ['onnxruntime-web', '@ricky0123/vad-web', 'typescript']) {
        if (fs.existsSync(path.join(child, forbidden))) {
          failures.push(`Unused server package reappeared: ${path.relative(standalone, path.join(child, forbidden))}`);
        }
      }
    }
    checkTracedPackages(child);
  }
}
checkTracedPackages(standalone);
for (const [name, limit] of Object.entries({
  'app.asar': BUDGET_ASAR,
  'app.asar.unpacked': BUDGET_UNPACKED,
})) {
  if (sizes[name] > limit) failures.push(`${name} ${(sizes[name] / MiB).toFixed(1)} MiB > ${limit / MiB} MiB`);
}
const expected = JSON.parse(extractFile(asar, 'package.json').toString('utf8'));
for (const name of [...Object.keys(expected.dependencies), ...Object.keys(expected.optionalDependencies || {})]) {
  if (name === '@nut-tree-fork/node-mac-permissions' && process.platform !== 'darwin') continue;
  if (!packages.some(([packed]) => packed === name)) failures.push(`Missing runtime package: ${name}`);
}
const cuaPackage = path.join(unpacked, 'node_modules', '@trycua', `cua-driver-darwin-${targetArch}`);
if (process.platform === 'darwin') {
  const cuaLibrary = path.join(cuaPackage, 'libcua_driver_sdk.dylib');
  if (!fs.existsSync(cuaLibrary) || fs.lstatSync(cuaLibrary).isSymbolicLink()) {
    failures.push('CUA native library must be a regular file beside its addon');
  }
}
for (const name of packages.map(([packed]) => packed)) {
  if (/^(@next\/swc|@swc\/|@tailwindcss\/|@parcel\/|lightningcss)/.test(name)) {
    failures.push(`Toolchain package leaked into asar: ${name}`);
  }
}
for (const name of fs.existsSync(path.join(unpacked, 'node_modules'))
  ? fs.readdirSync(path.join(unpacked, 'node_modules')) : []) {
  if (/^(@next|@swc|@tailwindcss|@parcel|lightningcss)/.test(name)) {
    failures.push(`Toolchain package leaked into unpacked: ${name}`);
  }
}
// The packaged binary can only be exercised on a host that executes the target
// CPU: Apple Silicon runs x64 only through Rosetta 2 and Intel never runs arm64.
// When it cannot, the Mach-O gate and the Intel CI smoke job cover the target.
function hostCanExecute(arch) {
  if (process.platform === 'win32') return arch === process.arch;
  if (process.platform !== 'darwin') return false;
  if (arch === process.arch) return true;
  if (process.arch !== 'arm64' || arch !== 'x64') return false;
  try {
    execFileSync('/usr/bin/arch', ['-x86_64', '/usr/bin/true'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
const runtimeExecutable = hostCanExecute(targetArch);
// File presence is not enough: load every native runtime package under the
// packaged Electron binary (its ABI and asar resolution), as main does.
if (runtimeExecutable) {
  const executable = isMacApp
    ? path.join(app, 'Contents', 'MacOS', fs.readdirSync(path.join(app, 'Contents', 'MacOS'))[0])
    : path.join(app, `${JSON.parse(fs.readFileSync(path.join(resources, 'product-profile.json'), 'utf8')).productName}.exe`);
  const modules = path.join(resources, 'app.asar', 'node_modules');
  const cuaEntry = path.join(resources, 'app.asar.unpacked', 'node_modules', '@trycua', 'cua-driver', 'dist', 'index.js');
  const probe = `
    const modules = ${JSON.stringify(modules)};
    for (const name of ['node-pty', 'uiohook-napi', '@nut-tree-fork/nut-js']) require(modules + '/' + name);
    // cua-driver locates its dylib from import.meta.url, so it only loads from
    // the unpacked tree; this guards that layout (JS, @ubjs resolver, dylib).
    await import(${JSON.stringify(pathToFileURL(cuaEntry).href)});
  `;
  try {
    execFileSync(executable, ['--input-type=module', '-e', `import { createRequire } from 'node:module';
      const require = createRequire(import.meta.url);${probe}`], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'ignore', 'pipe'], timeout: 60_000,
    });
  } catch (error) {
    failures.push(`Packaged native runtime load failed: ${String(error.stderr || error.message).split('\n').find(Boolean)}`);
  }
}
if (failures.length) {
  for (const failure of failures) console.error(`FAIL: ${failure}`);
  process.exitCode = 1;
} else {
  if (!runtimeExecutable && process.platform === 'darwin') {
    console.warn(`WARN: native runtime load NOT checked: this ${process.arch} host cannot execute ${targetArch}`
      + (process.arch === 'arm64' ? ' (install Rosetta 2 to check x64 locally)' : ''));
  }
  console.log(`Bundle budget: PASS (${targetArch}; ${runtimeExecutable ? 'runtime load checked' : 'runtime load not executable on this host'})`);
}
