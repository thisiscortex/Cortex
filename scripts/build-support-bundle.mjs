import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import policy from '../electron/copy-assets-policy.js';
import { generatedAssets, inspectRuntime, runtimeManifest, readBunLock } from './support-runtime-policy.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const launchers = [
  'setup.command', 'start.command', 'codex-email.sh',
  'setup.ps1', 'start.cmd',
  // Uninstallers: the copy in the data dir is what install.ps1 registers in
  // Settings -> Apps and what the macOS install summary points at.
  'uninstall.sh', 'uninstall.ps1',
];
export const legacyVoiceCleanupRuntime = 'scripts/migrate-legacy-voice-runtime.mjs';

export function stageSupportBundle(destination) {
  if (fs.existsSync(destination)) throw new Error(`Support stage must not exist: ${destination}`);
  const inventory = inspectRuntime(root);
  const { manifest, lock } = runtimeManifest(root);
  fs.mkdirSync(destination, { recursive: true });
  // Ship source-controlled inputs, never host caches, venvs, credentials, or
  // sidecar state. The four ignored transcript build outputs are explicit.
  const tracked = execFileSync('git', ['ls-files', '-z', '--', 'bot', 'subscriber', 'scripts', ...launchers], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  for (const relative of new Set([...tracked, ...generatedAssets, ...inventory.files])) {
    const source = path.join(root, relative);
    // A pre-commit verification may run while tracked runtime files are being
    // deleted; the committed tree will no longer enumerate them.
    if (!fs.existsSync(source)) continue;
    if (relative.startsWith('scripts/') && !policy.shouldCopyScriptAsset(path.join(root, 'scripts'), source)) continue;
    const stat = fs.lstatSync(source);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Support asset must be a regular file: ${relative}`);
    const target = path.join(destination, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
    fs.chmodSync(target, stat.mode & 0o777);
    // One bundle serves macOS and Windows. A CRLF checkout (Windows runner)
    // breaks every bash/shebang script on macOS at the first `\r`.
    const bytes = fs.readFileSync(target);
    if ((/\.(command|sh)$/.test(relative) || bytes.subarray(0, 2).toString() === '#!') && bytes.includes('\r\n')) {
      throw new Error(`Unix script has CRLF line endings: ${relative}`);
    }
  }
  for (const [name, value] of Object.entries({ 'package.json': manifest, 'bun.lock': lock, 'support-runtime.json': inventory })) {
    fs.writeFileSync(path.join(destination, name), `${JSON.stringify(value, null, 2)}\n`);
  }
  // The updater always has the packaged Node runtime, not necessarily Bun or
  // TypeScript support. Bundle the one-time cleanup and its domain module into
  // a dependency-free Node entrypoint so macOS and Windows run identical logic.
  const cleanupRuntime = path.join(destination, legacyVoiceCleanupRuntime);
  fs.mkdirSync(path.dirname(cleanupRuntime), { recursive: true });
  execFileSync('bun', [
    'build', path.join(root, 'scripts/migrate-legacy-voice.ts'),
    '--target=node', '--format=esm', '--outfile', cleanupRuntime,
  ], { cwd: root, stdio: 'pipe' });
  fs.chmodSync(cleanupRuntime, 0o644);
  // Bun prunes/re-hoists the reduced workspace once at build time. No modules
  // or lifecycle scripts are installed here; setup can then use a frozen lock.
  execFileSync('bun', ['install', '--lockfile-only', '--ignore-scripts'], { cwd: destination, stdio: 'pipe' });
  const originalRecords = new Set(Object.values(lock.packages).map((record) => JSON.stringify(record)));
  const normalized = readBunLock(path.join(destination, 'bun.lock'));
  for (const [name, record] of Object.entries(normalized.packages)) {
    if (!originalRecords.has(JSON.stringify(record))) throw new Error(`Support lock changed a root resolution: ${name}`);
  }
  for (const relative of inventory.files) {
    if (!fs.existsSync(path.join(destination, relative))) throw new Error(`Runtime asset missing from support stage: ${relative}`);
  }
  return destination;
}

export function buildSupportBundle(output, stage) {
  const temporary = stage ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-support-build-'));
  try {
    stageSupportBundle(stage || path.join(temporary, 'support'));
    execFileSync('tar', ['-czf', path.resolve(output), '-C', stage || path.join(temporary, 'support'), '.'], {
      stdio: 'inherit', env: { ...process.env, COPYFILE_DISABLE: '1' },
    });
    return fs.statSync(output).size;
  } finally {
    if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [output = 'support.tar.gz', stage] = process.argv.slice(2);
  const bytes = buildSupportBundle(output, stage);
  console.log(`Support bundle: ${bytes} bytes (${(bytes / 1024 ** 2).toFixed(2)} MiB)`);
}
