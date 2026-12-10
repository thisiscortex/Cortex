import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DetectedMiniAppProject } from '../lib/installed-apps/project-detector';
import type { DependencyCommandRunner } from '../lib/installed-apps/local-runtime/dependencies';

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-dev-runtime-'));
const stateRoot = path.join(fixture, 'state');
const projectRoot = path.join(fixture, 'project');
const appId = 'c2345678-1234-4123-8123-123456789abc';
process.env.CORTEX_INSTALLED_APPS_DIR = stateRoot;
fs.mkdirSync(stateRoot, { recursive: true });

function write(relative: string, contents: string): string {
  const target = path.join(projectRoot, ...relative.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}

function project(): DetectedMiniAppProject {
  return {
    htmlPath: fs.realpathSync(path.join(projectRoot, 'index.html')),
    sessionRoot: fs.realpathSync(projectRoot),
    projectRoot: fs.realpathSync(projectRoot),
    inSessionProject: true,
    kind: 'electron', confidence: 'exact', suggestedRuntime: 'electron',
    evidence: [{ kind: 'electron-dependency', marker: 'package.json#electron' }],
  };
}

try {
  write('index.html', '<!doctype html><title>Native runtime fixture</title>');
  write('package.json', JSON.stringify({
    name: 'native-runtime-fixture', private: true, packageManager: 'bun@1.3.14', main: 'electron/main.cjs',
    scripts: { 'cortex:build': 'bun build ./index.html --outdir ./dist', 'cortex:run': 'electron .' },
    devDependencies: { electron: '45.0.0' },
  }, null, 2));
  write('bun.lock', 'lockfileVersion = 1\n');
  write('electron/main.cjs', "'use strict';\n");

  const [{ createNativeSourceManifest }, workspace, dependencies, adapter] = await Promise.all([
    import('../lib/installed-apps/local-runtime/project-source'),
    import('../lib/installed-apps/local-runtime/workspace'),
    import('../lib/installed-apps/local-runtime/dependencies'),
    import('../lib/installed-apps/local-runtime/adapter-runtime'),
  ]);
  const source = createNativeSourceManifest(project(), 'electron');
  workspace.prepareElectronWorkspace(appId, source);
  const sourceRoot = workspace.electronWorkspaceSourceRoot(appId, source.sourceHash);
  const revisionRoot = workspace.electronWorkspaceRevisionRoot(appId, source.sourceHash);
  const dependencyRunner: DependencyCommandRunner = async (_command, args, options) => {
    if (args[0] === '--version') return { code: 0, stdout: '1.3.14\n', stderr: '' };
    const electron = path.join(options.cwd, 'node_modules', 'electron');
    fs.mkdirSync(electron, { recursive: true });
    fs.writeFileSync(path.join(electron, 'package.json'), '{"name":"electron","version":"45.0.0"}\n');
    fs.writeFileSync(path.join(electron, 'install.js'), '// official fixture installer\n');
    fs.writeFileSync(path.join(electron, 'checksums.json'), '{"electron-v45.0.0-fixture.zip":"hash"}\n');
    return { code: 0, stdout: 'dependencies ready', stderr: '' };
  };
  await dependencies.installElectronDependencies(appId, source, dependencyRunner);

  const platformPath = process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron'
    : process.platform === 'win32' ? 'electron.exe' : 'electron';
  const runtimeCalls: Array<{ command: string; args: string[]; env: NodeJS.ProcessEnv }> = [];
  const runtimeRunner: DependencyCommandRunner = async (command, args, options) => {
    runtimeCalls.push({ command, args, env: options.env });
    const electron = path.join(options.cwd);
    const binary = path.join(electron, 'dist', ...platformPath.split('/'));
    fs.mkdirSync(path.dirname(binary), { recursive: true });
    fs.writeFileSync(binary, 'verified electron binary');
    fs.writeFileSync(path.join(electron, 'dist', 'version'), '45.0.0\n');
    fs.writeFileSync(path.join(electron, 'path.txt'), platformPath);
    return { code: 0, stdout: 'runtime ready', stderr: '' };
  };
  assert.equal(adapter.readElectronAdapterRuntimeStatus(appId, source).ready, false);
  const prepared = await adapter.prepareElectronAdapterRuntime(appId, source, runtimeRunner);
  assert.equal(prepared.ready, true);
  assert.equal(prepared.consented, false);
  assert.equal(runtimeCalls.length, 1);
  assert.equal(runtimeCalls[0].command, process.execPath);
  assert.equal(runtimeCalls[0].args[0], path.join(sourceRoot, 'node_modules', 'electron', 'install.js'));
  assert.equal(runtimeCalls[0].env.CORTEX_HOST_TOKEN, undefined);
  assert.equal(runtimeCalls[0].env.NODE_OPTIONS, undefined);
  assert.equal(runtimeCalls[0].env.ELECTRON_RUN_AS_NODE, '1', 'packaged Cortex runs install.js through the Electron helper, which needs ELECTRON_RUN_AS_NODE');
  assert.equal(path.resolve(runtimeCalls[0].env.electron_config_cache!).startsWith(`${path.resolve(revisionRoot)}${path.sep}`), true);

  const consented = adapter.acceptElectronDevRun(appId, source);
  assert.equal(consented.consented, true);
  const launch = adapter.electronDevLaunchPlan(appId, source);
  assert.equal(launch.cwd, sourceRoot);
  assert.equal(launch.logFile, path.join(revisionRoot, 'native-debug.log'));
  assert.equal(path.basename(launch.executable), process.platform === 'win32' ? 'bun.exe' : 'bun');
  assert.equal(launch.packageManager, 'bun@1.3.14');
  assert.equal(launch.script, 'cortex:run');
  assert.deepEqual(launch.args.slice(0, 3), ['run', 'cortex:run', '--']);
  assert.match(launch.args[3], /^--user-data-dir=/);
  assert.equal(launch.env.NODE_ENV, 'development');
  assert.equal(launch.env.CORTEX_HOST_TOKEN, undefined);
  for (const file of ['electron-runtime.json', 'dev-consent.json']) {
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(revisionRoot, file)).mode & 0o777, 0o600);
  }
  fs.appendFileSync(path.join(sourceRoot, 'node_modules', 'electron', 'dist', ...platformPath.split('/')), 'tampered');
  assert.throws(() => adapter.electronDevLaunchPlan(appId, source), /does not match its receipt/);
  console.log('PASS official exact Electron runtime receipt, consent and isolated launch plan');

  const preload = fs.readFileSync(path.join(process.cwd(), 'electron', 'preload.js'), 'utf8');
  const main = fs.readFileSync(path.join(process.cwd(), 'electron', 'installed-app-main.js'), 'utf8');
  assert.match(preload, /startDev:\s*\(id, options\)\s*=>\s*ipcRenderer\.invoke\('installed-apps:dev-start', id, options\)/);
  assert.match(preload, /restartDev:\s*\(id, options\)\s*=>\s*ipcRenderer\.invoke\('installed-apps:dev-restart', id, options\)/);
  assert.match(preload, /devDiagnostics:\s*\(id\)\s*=>\s*ipcRenderer\.invoke\('installed-apps:dev-diagnostics', id\)/);
  assert.doesNotMatch(preload, /nativeRunConfirmed/);
  assert.match(main, /nativeSetupDialog\(\{\s*kind: 'run'/);
  assert.match(main, /prepareDevLaunch\(record, nativeSetupOptions\(rawOptions\)\)/);
  assert.match(main, /nativeRunConfirmed:\s*true/);
  assert.match(main, /await devRunner\.stop\(record\.id\)/);
  assert.match(main, /return devRunner\.diagnostics\(id\)/);
  console.log('PASS renderer sends app ID only; Electron owns native consent, diagnostics and lifecycle cleanup');
  console.log('PASS installed Mini App native dev runtime verification');
} finally { fs.rmSync(fixture, { recursive: true, force: true }); }
