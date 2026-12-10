import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DetectedMiniAppProject } from '../lib/installed-apps/project-detector';

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-workspace-'));
const stateRoot = path.join(fixture, 'state');
const projectRoot = path.join(fixture, 'project');
const appId = '72345678-1234-4123-8123-123456789abc';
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
  const marker = path.join(fixture, 'must-not-run');
  write('index.html', '<!doctype html><title>Workspace fixture</title>');
  write('package.json', JSON.stringify({
    name: 'workspace-fixture', private: true, packageManager: 'bun@1.3.14', main: 'electron/main.cjs',
    scripts: { preinstall: `node -e "require('fs').writeFileSync('${marker}','bad')"`, 'cortex:build': 'bun build ./index.html --outdir ./dist', 'cortex:run': 'electron .' },
    devDependencies: { electron: '45.0.0' },
  }, null, 2));
  write('bun.lock', 'lockfileVersion = 1\n');
  write('electron/main.cjs', "'use strict';\nmodule.exports = { revision: 1 };\n");
  write('electron/preload.cjs', "'use strict';\n");
  write('native/local-db.cjs', "'use strict';\n");
  write('dist/generated.js', 'excluded');
  write('node_modules/pkg/index.js', 'excluded dependency');
  write('.env.local', 'SECRET=excluded');
  write('.npmrc', '//registry.example/:_authToken=excluded');

  const [{ createNativeSourceManifest }, workspace] = await Promise.all([
    import('../lib/installed-apps/local-runtime/project-source'),
    import('../lib/installed-apps/local-runtime/workspace'),
  ]);
  const source = createNativeSourceManifest(project(), 'electron');
  const prepared = workspace.prepareElectronWorkspace(appId, source);
  assert.equal(prepared.reused, false);
  assert.equal(prepared.status.prepared, true);
  assert.equal(prepared.status.trusted, true);
  assert.equal(prepared.status.stale, false);
  assert.equal(prepared.status.sourceHash, source.sourceHash);
  assert.equal(fs.existsSync(marker), false, 'workspace preparation must not execute package lifecycle scripts');

  const roots = workspace.nativeWorkspaceRoots();
  const revisionRoot = path.join(roots.workspaces, appId, source.sourceHash);
  const copiedRoot = path.join(revisionRoot, 'source');
  const copied = fs.readdirSync(copiedRoot, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(copiedRoot, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort();
  assert.deepEqual(copied, source.files.map((file) => file.path).sort());
  for (const forbidden of ['dist', 'node_modules', '.env.local', '.npmrc']) assert.equal(fs.existsSync(path.join(copiedRoot, forbidden)), false, forbidden);
  assert.equal(fs.existsSync(path.join(copiedRoot, 'package.json')), true);
  assert.equal(fs.existsSync(path.join(revisionRoot, 'workspace.json')), true);
  assert.equal(fs.existsSync(path.join(roots.trust, `${appId}.json`)), true);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(revisionRoot, 'workspace.json')).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.join(roots.trust, `${appId}.json`)).mode & 0o777, 0o600);
  }
  console.log('PASS exact source copied to owner-only workspace without executing lifecycle scripts');

  const reused = workspace.prepareElectronWorkspace(appId, source);
  assert.equal(reused.reused, true);
  assert.equal(reused.status.preparedAt, prepared.status.preparedAt);
  console.log('PASS exact source revision reuses the content-addressed workspace');

  write('electron/main.cjs', "'use strict';\nmodule.exports = { revision: 2 };\n");
  const next = createNativeSourceManifest(project(), 'electron');
  const stale = workspace.readElectronWorkspaceStatus(appId, next);
  assert.equal(stale.prepared, false);
  assert.equal(stale.trusted, true);
  assert.equal(stale.stale, true);
  assert.equal(stale.sourceHash, source.sourceHash);
  const nextPrepared = workspace.prepareElectronWorkspace(appId, next);
  assert.equal(nextPrepared.reused, false);
  assert.equal(nextPrepared.status.sourceHash, next.sourceHash);
  assert.equal(workspace.readElectronWorkspaceStatus(appId, next).stale, false);
  console.log('PASS source change makes prior trust stale and prepares a separate revision');

  write('native/local-db.cjs', "'use strict';\nmodule.exports = { revision: 3 };\n");
  const raced = createNativeSourceManifest(project(), 'electron');
  write('native/local-db.cjs', "'use strict';\nmodule.exports = { revision: 4 };\n");
  assert.throws(() => workspace.prepareElectronWorkspace(appId, raced), /changed after preflight/);
  assert.equal(fs.existsSync(path.join(roots.workspaces, appId, raced.sourceHash)), false);
  console.log('PASS source mutation after preflight leaves no promoted workspace or trust');

  const otherId = '82345678-1234-4123-8123-123456789abc';
  const outside = path.join(fixture, 'outside');
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(roots.workspaces, otherId));
  const current = createNativeSourceManifest(project(), 'electron');
  assert.throws(() => workspace.prepareElectronWorkspace(otherId, current), /directory is unsafe/);
  console.log('PASS symlinked app workspace root is refused');

  const preloadSource = fs.readFileSync(path.join(process.cwd(), 'electron', 'preload.js'), 'utf8');
  const mainSource = fs.readFileSync(path.join(process.cwd(), 'electron', 'installed-app-main.js'), 'utf8');
  assert.match(preloadSource, /prepareRuntime:\s*\(id, options\)\s*=>\s*ipcRenderer\.invoke\('installed-apps:prepare-runtime', id, options\)/);
  assert.doesNotMatch(preloadSource, /nativeTrustConfirmed/);
  assert.match(mainSource, /defaultId:\s*1[\s\S]*cancelId:\s*1/);
  assert.match(mainSource, /nativeTrustConfirmed:\s*true/);
  console.log('PASS renderer supplies only app ID; Electron owns default-cancel native confirmation');
  console.log('PASS installed Mini App managed workspace verification');
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}
