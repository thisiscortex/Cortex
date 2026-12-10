import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DetectedMiniAppProject } from '../lib/installed-apps/project-detector';
import type { DependencyCommandRunner } from '../lib/installed-apps/local-runtime/dependencies';

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-dependencies-'));
const stateRoot = path.join(fixture, 'state');
const projectRoot = path.join(fixture, 'project');
const appId = '92345678-1234-4123-8123-123456789abc';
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
    kind: 'electron',
    confidence: 'exact',
    suggestedRuntime: 'electron',
    evidence: [{ kind: 'electron-dependency', marker: 'package.json#electron' }],
  };
}

try {
  const lifecycleMarker = path.join(fixture, 'lifecycle-must-not-run');
  write('index.html', '<!doctype html><title>Dependency fixture</title>');
  write('package.json', JSON.stringify({
    name: 'dependency-fixture', private: true, packageManager: 'bun@1.3.14', main: 'electron/main.cjs',
    scripts: {
      preinstall: `node -e "require('fs').writeFileSync('${lifecycleMarker}','bad')"`,
      'cortex:build': 'bun build ./index.html --outdir ./dist',
      'cortex:run': 'electron .',
    },
    devDependencies: { electron: '45.0.0' },
  }, null, 2));
  write('bun.lock', 'lockfileVersion = 1\n');
  write('electron/main.cjs', "'use strict';\n");

  const [{ createNativeSourceManifest }, workspace, dependencies] = await Promise.all([
    import('../lib/installed-apps/local-runtime/project-source'),
    import('../lib/installed-apps/local-runtime/workspace'),
    import('../lib/installed-apps/local-runtime/dependencies'),
  ]);
  const source = createNativeSourceManifest(project(), 'electron');
  workspace.prepareElectronWorkspace(appId, source);
  const revisionRoot = workspace.electronWorkspaceRevisionRoot(appId, source.sourceHash);
  const sourceRoot = workspace.electronWorkspaceSourceRoot(appId, source.sourceHash);

  const leakedBase: NodeJS.ProcessEnv = {
    PATH: '/fixture/bin',
    NODE_ENV: 'development',
    CORTEX_HOST_TOKEN: 'cortex-secret',
    OPENAI_API_KEY: 'provider-secret',
    GITHUB_TOKEN: 'github-secret',
    CSC_LINK: 'signing-secret',
    HTTPS_PROXY: 'https://proxy-secret.example',
    NODE_OPTIONS: '--require /tmp/leak.js',
    BUN_OPTIONS: '--smol',
  };
  const sanitized = dependencies.sanitizedElectronDependencyEnv(revisionRoot, leakedBase);
  const expectedKeys = ['BUN_INSTALL_CACHE_DIR', 'CI', 'HOME', 'NODE_ENV', 'NO_COLOR', 'PATH', 'TEMP', 'TMP', 'TMPDIR'];
  if (process.platform === 'win32') expectedKeys.push('ComSpec', 'PATHEXT', 'SystemRoot', 'WINDIR');
  assert.deepEqual(Object.keys(sanitized).sort(), expectedKeys.sort());
  for (const key of ['CORTEX_HOST_TOKEN', 'OPENAI_API_KEY', 'GITHUB_TOKEN', 'CSC_LINK', 'HTTPS_PROXY', 'NODE_OPTIONS', 'BUN_OPTIONS']) {
    assert.equal(sanitized[key], undefined, key);
  }
  for (const key of ['HOME', 'TMPDIR', 'TEMP', 'TMP', 'BUN_INSTALL_CACHE_DIR']) {
    assert.equal(path.resolve(sanitized[key]!).startsWith(`${path.resolve(revisionRoot)}${path.sep}`), true, key);
  }
  if (process.platform !== 'win32') {
    for (const key of ['HOME', 'TMPDIR', 'BUN_INSTALL_CACHE_DIR']) assert.equal(fs.statSync(sanitized[key]!).mode & 0o777, 0o700, key);
  }
  console.log('PASS dependency child receives only isolated workspace-owned environment values');

  const calls: Array<{ command: string; args: string[]; cwd: string; realCwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }> = [];
  let installCalls = 0;
  const successfulRunner: DependencyCommandRunner = async (command, args, options) => {
    calls.push({ command, args, ...options, realCwd: fs.realpathSync(options.cwd) });
    if (args[0] === '--version') return { code: 0, stdout: '1.3.14\n', stderr: '' };
    installCalls += 1;
    await new Promise((resolve) => setTimeout(resolve, 15));
    fs.mkdirSync(path.join(options.cwd, 'node_modules', 'electron'), { recursive: true });
    fs.writeFileSync(path.join(options.cwd, 'node_modules', 'electron', 'package.json'), '{"name":"electron","version":"45.0.0"}\n');
    return {
      code: 0,
      stdout: `bun install v1.3.14\ntoken=fixture-secret\n${os.homedir()}\nhttps://name:password@example.invalid/\n+ electron@45.0.0\n13 packages installed`,
      stderr: '',
    };
  };
  const [first, coalesced] = await Promise.all([
    dependencies.installElectronDependencies(appId, source, successfulRunner),
    dependencies.installElectronDependencies(appId, source, successfulRunner),
  ]);
  assert.deepEqual(first, coalesced);
  assert.equal(first.ready, true);
  assert.equal(first.sourceHash, source.sourceHash);
  assert.equal(first.bunVersion, '1.3.14');
  assert.equal(installCalls, 1, 'same revision installs must coalesce');
  assert.deepEqual(calls.map(({ command, args }) => [command, ...args]), [
    ['bun', '--version'],
    ['bun', 'install', '--frozen-lockfile', '--ignore-scripts'],
  ]);
  assert.equal(calls.every((call) => call.realCwd === fs.realpathSync(sourceRoot)), true, 'short Windows execution aliases must resolve to the exact trusted source');
  assert.equal(calls.every((call) => call.env.CORTEX_HOST_TOKEN === undefined && call.env.HTTPS_PROXY === undefined), true);
  assert.equal(fs.existsSync(lifecycleMarker), false, 'dependency preparation must never execute lifecycle scripts');

  const receiptFile = path.join(revisionRoot, 'dependencies.json');
  assert.equal(fs.existsSync(receiptFile), true);
  if (process.platform !== 'win32') assert.equal(fs.statSync(receiptFile).mode & 0o777, 0o600);
  const receiptText = fs.readFileSync(receiptFile, 'utf8');
  assert.doesNotMatch(receiptText, /fixture-secret|name:password|\/Users\/|CORTEX_HOST_TOKEN|OPENAI_API_KEY/);
  assert.match(receiptText, /\[redacted\]|<home>/);
  assert.equal(dependencies.readElectronDependencyStatus(appId, source).ready, true);
  let reusedCalls = 0;
  await dependencies.installElectronDependencies(appId, source, async () => {
    reusedCalls += 1;
    throw new Error('ready receipt should bypass the runner');
  });
  assert.equal(reusedCalls, 0);
  console.log('PASS exact frozen command coalesces, disables scripts, redacts logs, and reuses its receipt');

  // A bundle built for an earlier name or icon reads as not built, instead of failing the inspection.
  const artifacts = await import('../lib/installed-apps/local-runtime/artifact');
  const { appIdentityHash } = await import('../lib/installed-apps/local-runtime/artifact-identity');
  const built = { title: 'Dependency fixture', icon: { background: '#112233', accent: '#ffffff', glyph: 'DF', symbol: 'letters' as const } };
  const windowsArtifact = process.platform === 'win32';
  const artifactRelative = windowsArtifact ? 'local-artifact/Fixture' : 'local-artifact/Fixture.app';
  const appExecutable = windowsArtifact ? 'Fixture.exe' : 'Contents/MacOS/Fixture';
  const executableRelative = `${artifactRelative}/${appExecutable}`;
  fs.mkdirSync(path.join(revisionRoot, path.dirname(executableRelative)), { recursive: true });
  fs.writeFileSync(path.join(revisionRoot, executableRelative), 'binary', { mode: 0o700 });
  const artifactReceiptFile = path.join(revisionRoot, 'local-artifact.json');
  const hex = 'a'.repeat(64);
  fs.writeFileSync(artifactReceiptFile, JSON.stringify({
    version: 1, appId, runtime: 'electron', adapterId: 'cortex-electron-v1', adapterVersion: source.adapterVersion,
    sourceHash: source.sourceHash, identityHash: appIdentityHash(built), lockHash: dependencies.readElectronDependencyStatus(appId, source).lockHash,
    binaryHash: hex, platform: windowsArtifact ? 'win32' : 'darwin', architecture: process.arch,
    bundleId: `${(await import('../lib/product/profile')).ACTIVE_PRODUCT_PROFILE.appId}.miniapp.${appId}`,
    productName: 'Fixture', artifactRelative, executableRelative: appExecutable,
    artifactHash: hex, mainBinaryHash: hex, fileCount: 1, totalBytes: 6, signature: windowsArtifact ? 'unsigned' : 'adhoc', builtAt: new Date().toISOString(),
  }), { mode: 0o600 });
  assert.equal(artifacts.readElectronLocalArtifactStatus(appId, source, false, built).ready, true);
  const renamed = artifacts.readElectronLocalArtifactStatus(appId, source, false, { ...built, title: 'Renamed' });
  assert.deepEqual([renamed.ready, renamed.lockHash], [false, dependencies.readElectronDependencyStatus(appId, source).lockHash]);
  fs.rmSync(artifactReceiptFile);
  fs.rmSync(path.join(revisionRoot, 'local-artifact'), { recursive: true });
  console.log('PASS a renamed app reads its earlier native bundle as not built');

  const failedAppId = 'a2345678-1234-4123-8123-123456789abc';
  workspace.prepareElectronWorkspace(failedAppId, source);
  const failedRevisionRoot = workspace.electronWorkspaceRevisionRoot(failedAppId, source.sourceHash);
  let failedInstallCalls = 0;
  const failingRunner: DependencyCommandRunner = async (_command, args) => {
    if (args[0] === '--version') return { code: 0, stdout: '1.3.14\n', stderr: '' };
    failedInstallCalls += 1;
    return { code: 1, stdout: 'token=failed-secret', stderr: `${os.homedir()} lockfile had changes` };
  };
  await assert.rejects(
    dependencies.installElectronDependencies(failedAppId, source, failingRunner),
    (reason: unknown) => {
      assert.match(String(reason), /Frozen dependency install failed/);
      assert.match(String(reason), /\[redacted\]|<home>/);
      assert.doesNotMatch(String(reason), /failed-secret|\/Users\//);
      return true;
    },
  );
  assert.equal(failedInstallCalls, 1);
  assert.equal(fs.existsSync(path.join(failedRevisionRoot, 'dependencies.json')), false, 'failure must not promote a receipt');
  assert.equal(dependencies.readElectronDependencyStatus(failedAppId, source).ready, false);
  console.log('PASS failed frozen install promotes no receipt and exposes only a redacted bounded tail');

  const retryRunner: DependencyCommandRunner = async (_command, args, options) => {
    if (args[0] === '--version') return { code: 0, stdout: '1.3.14\n', stderr: '' };
    fs.mkdirSync(path.join(options.cwd, 'node_modules'));
    return { code: 0, stdout: 'retry installed', stderr: '' };
  };
  assert.equal((await dependencies.installElectronDependencies(failedAppId, source, retryRunner)).ready, true);
  console.log('PASS failed jobs leave the coalescing key retryable');

  const tampered = JSON.parse(fs.readFileSync(receiptFile, 'utf8')) as Record<string, unknown>;
  tampered.lockHash = '0'.repeat(64);
  fs.writeFileSync(receiptFile, `${JSON.stringify(tampered)}\n`);
  assert.throws(() => dependencies.readElectronDependencyStatus(appId, source), /does not match the trusted source/);
  fs.rmSync(receiptFile);
  const modules = path.join(sourceRoot, 'node_modules');
  fs.rmSync(modules, { recursive: true, force: true });
  fs.symlinkSync(fixture, modules);
  const matchingReceipt = JSON.parse(fs.readFileSync(path.join(failedRevisionRoot, 'dependencies.json'), 'utf8')) as Record<string, unknown>;
  matchingReceipt.appId = appId;
  fs.writeFileSync(receiptFile, `${JSON.stringify(matchingReceipt)}\n`, { mode: 0o600 });
  assert.throws(() => dependencies.readElectronDependencyStatus(appId, source), /directory is unsafe/);
  console.log('PASS tampered receipts and symlinked dependency roots are refused');

  const { defaultDependencyCommandRunner } = await import('../lib/installed-apps/local-runtime/dependencies');
  await assert.rejects(defaultDependencyCommandRunner('cortex-no-such-tool', ['--version'], { cwd: fixture, env: { PATH: fixture } as unknown as NodeJS.ProcessEnv, timeoutMs: 5_000 }),
    { code: 'installed_app_tool_unavailable', status: 409, message: /cortex-no-such-tool.*not found/ });
  console.log('PASS a missing tool is a readable route error, not an internal one');

  const preloadSource = fs.readFileSync(path.join(process.cwd(), 'electron', 'preload.js'), 'utf8');
  const mainSource = fs.readFileSync(path.join(process.cwd(), 'electron', 'installed-app-main.js'), 'utf8');
  assert.match(preloadSource, /prepareDependencies:\s*\(id, options\)\s*=>\s*ipcRenderer\.invoke\('installed-apps:prepare-dependencies', id, options\)/);
  assert.doesNotMatch(preloadSource, /nativeDependencyInstallConfirmed/);
  assert.match(mainSource, /bun install --frozen-lockfile --ignore-scripts/);
  assert.match(mainSource, /defaultId:\s*1[\s\S]*cancelId:\s*1/);
  assert.match(mainSource, /dependencyInstallConfirmed:\s*true/);
  assert.match(mainSource, /const options = nativeSetupOptions\(rawOptions\);[\s\S]*kind: 'dependencies'/);
  console.log('PASS renderer supplies the app ID plus a sanitized locale/chain flag; Electron owns fixed-command default-cancel confirmation');

  // Live progress and Cancel of a running install.
  const progress = await import('../lib/installed-apps/local-runtime/progress');
  let started!: () => void;
  const waiting = new Promise<void>((resolve) => { started = resolve; });
  const slowRunner: DependencyCommandRunner = (_command, _args, options) => new Promise((resolve, reject) => {
    options.onOutput?.('resolving 12 packages\n');
    started();
    options.signal?.addEventListener('abort', () => reject(Object.assign(new Error('Cancelled.'), { code: 'installed_app_native_step_cancelled' })), { once: true });
  });
  const tracked = progress.beginNativeStep('progress-app', 'dependencies', slowRunner);
  const pending = tracked.runner('bun', ['install', '--frozen-lockfile'], { cwd: fixture, env: {} as NodeJS.ProcessEnv, timeoutMs: 60_000 });
  await waiting;
  const live = progress.nativeStepProgress('progress-app');
  assert.equal(live?.step, 'dependencies');
  assert.deepEqual(live?.lines, ['$ bun install --frozen-lockfile', 'resolving 12 packages']);
  assert.equal(progress.cancelNativeStep('progress-app'), true);
  await assert.rejects(pending, /Cancelled/);
  await assert.rejects(tracked.runner('bun', ['--version'], { cwd: fixture, env: {} as NodeJS.ProcessEnv, timeoutMs: 1_000 }), /Cancelled/);
  tracked.end();
  assert.equal(progress.nativeStepProgress('progress-app'), null);
  assert.equal(progress.cancelNativeStep('progress-app'), false);
  console.log('PASS a running dependency install reports its output and Cancel stops it');

  // This computer's tools are checked before any native step.
  const host = await import('../lib/installed-apps/local-runtime/host-environment');
  const { withHostEnvironment } = await import('../lib/installed-apps/local-runtime/inspect');
  const probes = { ...host.hostEnvironmentProbes };
  try {
    host.hostEnvironmentProbes.bunVersion = () => '1.1.0';
    host.hostEnvironmentProbes.rustToolchain = () => null;
    const tauriChecks = host.hostEnvironmentChecks('tauri');
    assert.equal(tauriChecks.find((check) => check.id === 'host-bun')?.state, 'fail');
    const rustCheck = tauriChecks.find((check) => check.id === 'host-rust')!;
    if (process.platform === 'win32' && process.arch === 'x64') {
      assert.equal(rustCheck.state, 'warning');
      assert.match(rustCheck.detail, /Cortex will download and install Rust 1\.92\.0/);
    } else assert.match(rustCheck.detail, /rustup toolchain install 1\.92\.0/);
    assert.equal(host.hostEnvironmentChecks('electron').some((check) => check.id === 'host-rust'), false);
    const eligible = { runtime: 'tauri', checks: [], buildEligible: true } as unknown as Parameters<typeof withHostEnvironment>[0];
    assert.equal(withHostEnvironment(eligible).buildEligible, false, 'a missing tool blocks the native steps');
    host.hostEnvironmentProbes.bunVersion = () => '1.3.14';
    host.hostEnvironmentProbes.rustToolchain = () => '/rust/cargo';
    assert.equal(withHostEnvironment(eligible).buildEligible, true);
  } finally { Object.assign(host.hostEnvironmentProbes, probes); }
  console.log('PASS missing tools are named up front; Windows Rust uses confirmed managed provisioning');
  console.log('PASS installed Mini App dependency preparation verification');
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}
