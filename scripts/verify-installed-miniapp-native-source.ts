import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DetectedMiniAppProject } from '../lib/installed-apps/project-detector';
import { createNativeSourceManifest } from '../lib/installed-apps/local-runtime/project-source';
import { inspectElectronSource } from '../lib/installed-apps/local-runtime/electron';

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-native-source-'));

function write(root: string, relative: string, contents: string): string {
  const target = path.join(root, ...relative.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}

function project(root: string): DetectedMiniAppProject {
  return {
    htmlPath: fs.realpathSync(path.join(root, 'index.html')),
    sessionRoot: fs.realpathSync(root),
    projectRoot: fs.realpathSync(root),
    inSessionProject: true,
    kind: 'electron',
    confidence: 'exact',
    suggestedRuntime: 'electron',
    evidence: [{ kind: 'electron-dependency', marker: 'package.json#electron' }],
  };
}

function packageJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    name: 'fixture', private: true, packageManager: 'bun@1.3.14', main: 'electron/main.cjs',
    scripts: { 'cortex:build': 'bun build ./index.html --outdir ./dist', 'cortex:run': 'electron .' },
    devDependencies: { electron: '45.0.0' },
    ...overrides,
  }, null, 2);
}

try {
  const packageContract = await import('../lib/installed-apps/local-runtime/package-contract');
  const rootPackage = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as { packageManager?: string };
  assert.equal(rootPackage.packageManager, packageContract.CORTEX_NATIVE_PACKAGE_MANAGER, 'native Mini Apps and Cortex must pin the same Bun release');
  const root = path.join(fixture, 'project');
  write(root, 'index.html', '<!doctype html><title>Fixture</title>');
  write(root, 'package.json', packageJson());
  write(root, 'bun.lock', 'lockfileVersion = 1\n');
  write(root, 'electron/main.cjs', "'use strict';\nmodule.exports = {};\n");
  write(root, 'electron/preload.cjs', "'use strict';\n");
  write(root, 'native/local-db.cjs', "'use strict';\n");
  write(root, 'dist/generated.js', 'ignored-v1');
  write(root, 'node_modules/pkg/index.js', 'ignored dependency');
  write(root, '.env', 'SECRET=must-not-enter-native-source');
  write(root, '.npmrc', '//registry.example/:_authToken=must-not-enter-native-source');

  const first = createNativeSourceManifest(project(root), 'electron');
  assert.equal(first.fileCount, 6);
  assert.equal(first.excludedCount, 4);
  assert(!first.files.some((file) => file.path.startsWith('dist/') || file.path.startsWith('node_modules/')));
  assert(!first.files.some((file) => file.path === '.env' || file.path === '.npmrc'));
  const eligible = inspectElectronSource(first, 'authored');
  assert.equal(eligible.buildEligible, true);
  assert.deepEqual(eligible.lockfiles, ['bun.lock']);
  assert.deepEqual(eligible.scripts, ['cortex:build', 'cortex:run']);
  assert.equal(eligible.packageManager, 'bun@1.3.14');
  assert.deepEqual(eligible.commands, { build: 'bun run cortex:build', run: 'bun run cortex:run' });
  assert(eligible.checks.every((check) => check.state === 'pass'));
  console.log('PASS authored Electron source with exact lock/version/main is preflight eligible');

  write(root, 'dist/generated.js', 'ignored-v2');
  write(root, '.env.local', 'ANOTHER_SECRET=excluded');
  const excludedChange = createNativeSourceManifest(project(root), 'electron');
  assert.equal(excludedChange.sourceHash, first.sourceHash);
  assert.equal(excludedChange.fileCount, first.fileCount);
  assert.equal(excludedChange.totalBytes, first.totalBytes);
  assert.equal(excludedChange.excludedCount, first.excludedCount + 1);
  console.log('PASS generated/dependency/env credential files are excluded from source hash and workspace input');

  write(root, 'electron/main.cjs', "'use strict';\nmodule.exports = { revision: 2 };\n");
  const sourceChange = createNativeSourceManifest(project(root), 'electron');
  assert.notEqual(sourceChange.sourceHash, first.sourceHash);
  assert(sourceChange.totalBytes > first.totalBytes);
  console.log('PASS native source byte change advances deterministic source hash');

  assert.equal(inspectElectronSource(sourceChange, 'downloaded').buildEligible, false);
  assert.equal(inspectElectronSource(sourceChange, 'downloaded').checks.find((check) => check.id === 'authored')?.state, 'fail');

  fs.unlinkSync(path.join(root, 'bun.lock'));
  const noLock = inspectElectronSource(createNativeSourceManifest(project(root), 'electron'), 'authored');
  assert.equal(noLock.buildEligible, false);
  assert.equal(noLock.checks.find((check) => check.id === 'lockfile')?.state, 'fail');
  write(root, 'bun.lock', 'lockfileVersion = 1\n');

  write(root, 'package.json', packageJson({ devDependencies: { electron: '^45.0.0' } }));
  const ranged = inspectElectronSource(createNativeSourceManifest(project(root), 'electron'), 'authored');
  assert.equal(ranged.buildEligible, false);
  assert.equal(ranged.checks.find((check) => check.id === 'electron-version')?.state, 'fail');

  write(root, 'package.json', packageJson({ main: 'electron/missing.cjs' }));
  const missingMain = inspectElectronSource(createNativeSourceManifest(project(root), 'electron'), 'authored');
  assert.equal(missingMain.buildEligible, false);
  assert.equal(missingMain.checks.find((check) => check.id === 'main-entry')?.state, 'fail');
  write(root, 'package.json', packageJson({ packageManager: 'npm@11.0.0', scripts: { 'cortex:build': 'npm run build', 'cortex:run': 'electron .' } }));
  write(root, 'package-lock.json', '{}');
  const mixedManager = inspectElectronSource(createNativeSourceManifest(project(root), 'electron'), 'authored');
  assert.equal(mixedManager.buildEligible, false);
  assert.equal(mixedManager.checks.find((check) => check.id === 'package-manager')?.state, 'fail');
  assert.equal(mixedManager.checks.find((check) => check.id === 'single-lockfile')?.state, 'fail');
  assert.equal(mixedManager.checks.find((check) => check.id === 'cortex-build-script')?.state, 'fail');
  fs.unlinkSync(path.join(root, 'package-lock.json'));
  console.log('PASS downloaded source, missing lock, ranged Electron, missing main and mixed package managers fail closed');

  write(root, 'package.json', packageJson());
  fs.symlinkSync(path.join(root, 'electron/main.cjs'), path.join(root, 'electron/link.cjs'));
  assert.throws(() => createNativeSourceManifest(project(root), 'electron'), /cannot be a symlink/);
  fs.unlinkSync(path.join(root, 'electron/link.cjs'));

  const oversized = path.join(root, 'native', 'oversized.bin');
  fs.closeSync(fs.openSync(oversized, 'w'));
  fs.truncateSync(oversized, 100 * 1024 * 1024 + 1);
  assert.throws(() => createNativeSourceManifest(project(root), 'electron'), /exceeds 100 MiB/);
  console.log('PASS symlink and per-file bounds fail before native trust');
  // Homebrew and npm put a symlink on PATH; the builders need the file behind it.
  const tools = fs.realpathSync(fs.mkdtempSync(path.join(fixture, 'tools-')));
  const link = (directory: string, target: string) => {
    fs.mkdirSync(path.join(tools, directory), { recursive: true });
    fs.symlinkSync(target, path.join(tools, directory, 'bun'));
    return path.join(tools, directory);
  };
  const cellar = write(tools, 'cellar/bun', 'fixture bun');
  const npmBinary = write(tools, 'npm/bun.exe', 'fixture bun');
  const shim = write(tools, 'shim/mise', 'fixture shim');
  const find = (...directories: string[]) => packageContract.resolveCortexBunExecutable({ PATH: directories.join(path.delimiter) } as unknown as NodeJS.ProcessEnv);
  if (process.platform !== 'win32') {
    assert.equal(find(link('brew', cellar)), cellar);
    assert.equal(find(link('node', npmBinary)), npmBinary);
    const dangling = link('dangling', path.join(tools, 'gone'));
    const shimmed = link('shims', shim);
    assert.equal(find(dangling, shimmed, path.dirname(cellar)), cellar, 'a dangling link or a foreign shim is skipped');
    assert.throws(() => find(dangling, shimmed), { code: 'installed_app_bun_unavailable', status: 409 });
    console.log('PASS a symlinked Bun resolves to its binary; shims and dangling links are refused with a readable reason');
  }
  console.log('PASS installed Mini App native source verification');
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}
