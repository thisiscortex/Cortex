import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DetectedMiniAppProject } from '../lib/installed-apps/project-detector';

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-tauri-source-'));
const projectRoot = path.join(fixture, 'project');
const stateRoot = path.join(fixture, 'state');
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
    kind: 'tauri', confidence: 'exact', suggestedRuntime: 'tauri',
    evidence: [{ kind: 'tauri-config', marker: 'src-tauri/tauri.conf.json' }, { kind: 'cargo', marker: 'src-tauri/Cargo.toml' }],
  };
}

function config(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    productName: 'Tauri Fixture', version: '1.0.0', identifier: 'com.local.fixture',
    build: { frontendDist: '../dist' }, bundle: { active: true, externalBin: ['binaries/helper'] },
    ...overrides,
  }, null, 2);
}

try {
  write('index.html', '<!doctype html><title>Tauri Fixture</title>');
  write('package.json', JSON.stringify({
    name: 'tauri-fixture', private: true, packageManager: 'bun@1.3.14',
    scripts: { 'cortex:build': 'bun build ./index.html --outdir ./dist', 'cortex:run': 'tauri dev' },
    devDependencies: { '@tauri-apps/cli': '2.9.4' },
  }, null, 2));
  write('bun.lock', 'lockfileVersion = 1\n');
  write('src-tauri/tauri.conf.json', config());
  write('src-tauri/Cargo.toml', '[package]\nname="fixture"\nversion="0.1.0"\n[dependencies]\ntauri = { version = "2.9.5" }\ntauri-plugin-shell = "2.3.3"\n');
  write('src-tauri/Cargo.lock', 'version = 4\n');
  write('src-tauri/src/main.rs', 'fn main() {}\n');
  write('src-tauri/capabilities/default.json', '{"identifier":"default","windows":["main"],"permissions":[]}');
  write('src-tauri/binaries/helper-aarch64-apple-darwin', 'fixture sidecar');
  write('target/generated', 'excluded');
  write('.env', 'SECRET=excluded');

  const [{ createNativeSourceManifest }, { inspectTauriSource, TAURI_RECIPE }, workspace] = await Promise.all([
    import('../lib/installed-apps/local-runtime/project-source'),
    import('../lib/installed-apps/local-runtime/tauri'),
    import('../lib/installed-apps/local-runtime/workspace'),
  ]);
  const source = createNativeSourceManifest(project(), 'tauri');
  const inspection = inspectTauriSource(source, 'authored');
  assert.equal(inspection.adapterId, 'cortex-tauri-v1');
  assert.equal(inspection.adapterVersion, TAURI_RECIPE.version);
  assert.equal(inspection.buildEligible, true);
  assert.deepEqual(inspection.lockfiles, ['Cargo.lock', 'bun.lock']);
  assert.equal(inspection.packageManager, 'bun@1.3.14');
  assert.deepEqual(inspection.commands, { build: 'bun run cortex:build', run: 'bun run cortex:run' });
  assert.deepEqual(inspection.nativeDependencies, ['tauri-plugin-shell', 'sidecar:binaries/helper']);
  assert(inspection.checks.every((check) => check.state === 'pass'));
  console.log('PASS authored Tauri v2 source, exact CLI, Cargo/frontend locks, capability, plugin and sidecar inventory');

  const prepared = workspace.prepareTauriWorkspace(appId, source);
  assert.equal(prepared.status.prepared, true);
  assert.equal(prepared.status.adapterId, 'cortex-tauri-v1');
  const revisionRoot = workspace.tauriWorkspaceRevisionRoot(appId, source.sourceHash);
  const receipt = JSON.parse(fs.readFileSync(path.join(revisionRoot, 'workspace.json'), 'utf8'));
  assert.equal(receipt.runtime, 'tauri');
  assert.equal(receipt.adapterId, 'cortex-tauri-v1');
  assert.equal(fs.existsSync(path.join(revisionRoot, 'source', 'target')), false);
  assert.equal(fs.existsSync(path.join(revisionRoot, 'source', '.env')), false);
  assert.equal(workspace.prepareTauriWorkspace(appId, source).reused, true);
  console.log('PASS exact Tauri source copies atomically into the shared app/hash-owned workspace without executing Cargo or scripts');

  const tauriDependencies = await import('../lib/installed-apps/local-runtime/tauri-dependencies');
  const calls: Array<{ command: string; args: string[]; env: NodeJS.ProcessEnv; cwd: string; realCwd: string }> = [];
  let bunInstalls = 0; let cargoFetches = 0;
  const runner = async (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }) => {
    calls.push({ command, args, env: options.env, cwd: options.cwd, realCwd: fs.realpathSync(options.cwd) });
    if (command === 'bun' && args[0] === '--version') return { code: 0, stdout: '1.3.14\n', stderr: '' };
    if (command === 'cargo' && args[0] === '--version') return { code: 0, stdout: 'cargo 1.92.0 (fixture)\n', stderr: '' };
    if (command === 'rustc') return { code: 0, stdout: 'rustc 1.92.0 (fixture)\n', stderr: '' };
    if (command === 'bun') { bunInstalls += 1; fs.mkdirSync(path.join(options.cwd, 'node_modules'), { recursive: true }); return { code: 0, stdout: 'frontend installed token=hidden', stderr: '' }; }
    cargoFetches += 1;
    return { code: 0, stdout: 'cargo fetched https://name:password@example.invalid', stderr: '' };
  };
  const [dependencies, coalesced] = await Promise.all([
    tauriDependencies.installTauriDependencies(appId, source, runner, { cargo: 'cargo', rustc: 'rustc' }),
    tauriDependencies.installTauriDependencies(appId, source, runner, { cargo: 'cargo', rustc: 'rustc' }),
  ]);
  assert.deepEqual(dependencies, coalesced);
  assert.equal(dependencies.ready, true);
  assert.equal(dependencies.cargoVersion, '1.92.0');
  assert.equal(dependencies.rustcVersion, '1.92.0');
  assert.equal(bunInstalls, 1);
  assert.equal(cargoFetches, 1);
  assert(calls.some((call) => call.command === 'bun' && call.args.join(' ') === 'install --frozen-lockfile --ignore-scripts'));
  assert(calls.some((call) => call.command === 'cargo' && call.args.join(' ') === 'fetch --locked --manifest-path src-tauri/Cargo.toml'));
  for (const call of calls) {
    assert.equal(call.realCwd, fs.realpathSync(path.join(revisionRoot, 'source')), 'execution must resolve to the exact trusted source');
    if (process.platform === 'win32') {
      assert.notEqual(call.cwd, path.join(revisionRoot, 'source'), 'Windows frozen commands use the short workspace alias');
      assert.equal(fs.existsSync(path.dirname(call.cwd)), false, 'the execution junction must be removed after installation');
      for (const name of ['HOME', 'BUN_INSTALL_CACHE_DIR', 'CARGO_HOME', 'CARGO_TARGET_DIR', 'TEMP']) {
        assert.equal(path.dirname(call.env[name]!), path.dirname(call.cwd), `${name} uses the same short managed revision alias`);
      }
    } else assert.equal(call.cwd, path.join(revisionRoot, 'source'), 'macOS keeps its existing execution path');
    for (const secret of ['CORTEX_HOST_TOKEN', 'OPENAI_API_KEY', 'GITHUB_TOKEN', 'CARGO_REGISTRY_TOKEN', 'HTTPS_PROXY', 'NODE_OPTIONS', 'RUSTFLAGS']) {
      assert.equal(call.env[secret], undefined, secret);
    }
  }
  const dependencyReceipt = path.join(revisionRoot, 'tauri-dependencies.json');
  assert.equal(fs.statSync(dependencyReceipt).mode & 0o777, process.platform === 'win32' ? fs.statSync(dependencyReceipt).mode & 0o777 : 0o600);
  assert.doesNotMatch(fs.readFileSync(dependencyReceipt, 'utf8'), /hidden|name:password|\/Users\//);
  assert.equal(tauriDependencies.readTauriDependencyStatus(appId, source).ready, true);
  console.log('PASS fixed Bun/Cargo frozen dependency commands, pinned Rust toolchain, isolated env, redacted owner-only receipt and coalescing');

  const mismatchId = 'a2345678-1234-4123-8123-123456789abc';
  workspace.prepareTauriWorkspace(mismatchId, source);
  await assert.rejects(() => tauriDependencies.installTauriDependencies(mismatchId, source, async (command, args) => {
    if (command === 'bun') return { code: 0, stdout: '1.3.14\n', stderr: '' };
    if (command === 'cargo') return { code: 0, stdout: 'cargo 1.91.0 (old)\n', stderr: '' };
    return { code: 0, stdout: 'rustc 1.92.0 (fixture)\n', stderr: '' };
  }, { cargo: 'cargo', rustc: 'rustc' }), /requires cargo\/rustc 1\.92\.0/);
  assert.equal(fs.existsSync(path.join(workspace.tauriWorkspaceRevisionRoot(mismatchId, source.sourceHash), 'tauri-dependencies.json')), false);
  console.log('PASS wrong Rust toolchain and failed frozen preparation promote no Tauri dependency receipt');

  assert.equal(inspectTauriSource(source, 'downloaded').buildEligible, false);
  fs.unlinkSync(path.join(projectRoot, 'src-tauri', 'Cargo.lock'));
  assert.equal(inspectTauriSource(createNativeSourceManifest(project(), 'tauri'), 'authored').checks.find((check) => check.id === 'cargo-lock')?.state, 'fail');
  write('src-tauri/Cargo.lock', 'version = 4\n');
  write('src-tauri/Cargo.toml', '[package]\nname="fixture"\nversion="0.1.0"\n[dependencies]\ntauri = "1.8.0"\n');
  assert.equal(inspectTauriSource(createNativeSourceManifest(project(), 'tauri'), 'authored').checks.find((check) => check.id === 'cargo')?.state, 'fail');
  const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
  try {
    for (const requirement of ['"=2.9.5"', '{ version = "=2.9.5" }']) {
      write('src-tauri/Cargo.toml', `[dependencies]\ntauri = ${requirement}\n`);
      const pinnedSource = createNativeSourceManifest(project(), 'tauri');
      Object.defineProperty(process, 'platform', { value: 'win32' });
      assert.equal(inspectTauriSource(pinnedSource, 'authored').checks.find(check => check.id === 'cargo')?.state, 'pass');
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      assert.equal(inspectTauriSource(pinnedSource, 'authored').checks.find(check => check.id === 'cargo')?.state, 'fail', 'macOS validation remains unchanged');
      Object.defineProperty(process, 'platform', platformDescriptor);
    }
  } finally { Object.defineProperty(process, 'platform', platformDescriptor); }
  write('src-tauri/Cargo.toml', '[package]\nname="fixture"\nversion="0.1.0"\n[dependencies]\ntauri = "2.9.5"\n');
  write('src-tauri/capabilities/default.json', '{not-json');
  assert.equal(inspectTauriSource(createNativeSourceManifest(project(), 'tauri'), 'authored').checks.find((check) => check.id === 'capabilities')?.state, 'fail');
  write('src-tauri/capabilities/default.json', '{}');
  write('src-tauri/tauri.conf.json', config({ bundle: { externalBin: ['../escape'] } }));
  assert.equal(inspectTauriSource(createNativeSourceManifest(project(), 'tauri'), 'authored').checks.find((check) => check.id === 'sidecars')?.state, 'fail');
  console.log('PASS downloaded source, missing lock, Tauri v1, malformed capability and escaping sidecar fail closed');
  console.log('PASS installed Mini App Tauri source/trust verification');
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}
