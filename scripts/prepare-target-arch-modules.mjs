// Locked, script-free installation in generated staging. Dev modules stay intact.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertTargetArch, targetPackages, pruneNativeTree, assertNativePackages, inspectMachOTree } from '../electron/native-arch-policy.js';

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== '--arch') throw new Error('Usage: prepare-target-arch-modules.mjs --arch arm64|x64');
const arch = assertTargetArch(args[1]);
const root = process.cwd();
const stage = path.join(root, '.next', 'target-modules', arch);
fs.mkdirSync(stage, { recursive: true });
// Install the original dependency graph with its original lock; omit lifecycle
// scripts so a target install never executes foreign binaries or runs setup.
for (const name of ['package.json', 'bun.lock']) fs.copyFileSync(path.join(root, name), path.join(stage, name));
// A `file:` dependency (for example @cortex/chat-markdown) is installed from its
// directory, so the staging project needs that directory at the same relative path.
const rootManifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
for (const group of ['dependencies', 'optionalDependencies']) {
  for (const spec of Object.values(rootManifest[group] || {})) {
    if (typeof spec !== 'string' || !spec.startsWith('file:')) continue;
    const relative = spec.slice('file:'.length);
    if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..')) throw new Error(`Unsupported file: dependency ${spec}`);
    fs.rmSync(path.join(stage, relative), { recursive: true, force: true });
    fs.cpSync(path.join(root, relative), path.join(stage, relative), { recursive: true, filter: (source) => path.basename(source) !== 'node_modules' });
  }
}
const result = spawnSync('bun', ['install', '--production', '--frozen-lockfile', '--ignore-scripts', `--cpu=${arch}`, '--os=darwin'], {
  cwd: stage, stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
});
if (result.error || result.status !== 0) throw new Error(`Locked darwin-${arch} dependency installation failed; checkout dependencies were not changed.`);
const modules = path.join(stage, 'node_modules');
assertNativePackages(modules, targetPackages(arch));
for (const name of ['node-pty', 'uiohook-napi', 'bufferutil', 'utf-8-validate']) {
  if (!fs.existsSync(path.join(modules, name))) continue;
  if (fs.existsSync(path.join(modules, name, 'prebuilds', `darwin-${arch}`))) continue;
  const electron = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), 'utf8')).version;
  const rebuilt = spawnSync(process.execPath, [path.join(root, 'node_modules', '@electron', 'rebuild', 'lib', 'cli.js'),
    '--module-dir', stage, '--only', name, '--arch', arch, '--version', electron, '--force', '--build-from-source'], { cwd: stage, stdio: 'inherit' });
  if (rebuilt.error || rebuilt.status !== 0) throw new Error(`Could not rebuild ${name} for darwin-${arch} in staging.`);
}
pruneNativeTree(modules, arch);
for (const name of ['node-pty', 'uiohook-napi']) {
  const report = inspectMachOTree(path.join(modules, name), arch);
  if (report.failures.length || !report.binaries.some((file) => file.endsWith('.node'))) {
    throw new Error(`${name} has no verified darwin-${arch} native addon after staging/rebuild.`);
  }
}
console.log(`Target dependencies: ${modules}`);
