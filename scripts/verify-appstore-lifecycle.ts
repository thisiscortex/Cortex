import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'node:assert/strict';
const root = fs.realpathSync(fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'app-lifecycle-')));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'state');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });
const { validateCortexAppManifest } = await import('../lib/appstore/manifest');
const { installApp, uninstallApp, getEngineBindings } = await import('../lib/appstore/engine');
const { runBeforeRemove } = await import('../lib/appstore/engine/removal');
const { appPaths } = await import('../lib/appstore/paths');
const { readAppInstallState } = await import('../lib/appstore/state');
const manifestRaw = { schemaVersion: 1, id: 'lifecycle-probe', name: 'Probe', kind: 'addon', version: '0.1.0', cortexApiRange: '>=1.4 <2', install: { strategy: 'package-only' }, surfaces: { settings: false }, lifecycle: { beforeRemove: 'cleanup.mjs' } };
const manifest = validateCortexAppManifest(manifestRaw);
const packageDir = path.join(root, 'package'); fs.mkdirSync(packageDir);
fs.writeFileSync(path.join(packageDir, 'cortex-app.json'), JSON.stringify(manifestRaw));
fs.writeFileSync(path.join(packageDir, 'cleanup.mjs'), `import fs from 'node:fs'; import path from 'node:path';
const dir=process.env.CORTEX_APP_DATA_DIR;
if (process.env.CORTEX_HOST_TOKEN || process.env.CORTEX_HOST_ENDPOINT) throw Error('host credential leaked');
if (fs.existsSync(path.join(dir,'fail'))) throw Error('cleanup blocked');
fs.appendFileSync(path.join(dir,'calls'), process.env.CORTEX_APP_REMOVE_REASON+'\\n');`);
const bindings = getEngineBindings();
const install = () => installApp({ manifest, packageDir, bindings });
try {
  assert.throws(() => validateCortexAppManifest({ ...manifestRaw, cortexApiRange: '>=1.3 <2' }));
  assert.throws(() => validateCortexAppManifest({ ...manifestRaw, lifecycle: { beforeRemove: '../bad' } }));
  assert.throws(() => validateCortexAppManifest({ ...manifestRaw, lifecycle: { beforeRemove: 'cleanup.mjs', extra: true } }));
  await install();
  const paths = appPaths(manifest.id);
  fs.writeFileSync(path.join(paths.data, 'fail'), 'retry');
  await assert.rejects(uninstallApp(manifest, bindings), { code: 'cleanup_failed' });
  assert.ok(fs.existsSync(paths.current)); assert.equal(readAppInstallState(manifest.id).status, 'error');
  await assert.rejects(install(), { code: 'cleanup_failed' });
  assert.ok(fs.existsSync(path.join(paths.current, 'cleanup.mjs')));
  fs.unlinkSync(path.join(paths.data, 'fail'));
  await install(); assert.equal(fs.readFileSync(path.join(paths.data, 'calls'), 'utf8'), 'replace\n');
  // Incoming registry/caller omitting cleanup cannot bypass installed cleanup.
  await uninstallApp({ ...manifest, lifecycle: undefined }, bindings);
  assert.ok(!fs.existsSync(paths.root));
  await uninstallApp(manifest, bindings);
  await install();
  fs.writeFileSync(path.join(paths.current, 'cleanup.mjs'), 'setInterval(()=>{},1000);');
  await assert.rejects(runBeforeRemove(manifest, 'uninstall', 50), { code: 'cleanup_timeout' });
  assert.ok(fs.existsSync(paths.current));
  fs.unlinkSync(path.join(paths.current, 'cleanup.mjs'));
  await assert.rejects(runBeforeRemove(manifest, 'uninstall'), { code: 'cleanup_missing' });
  if (process.platform !== 'win32') {
    fs.symlinkSync(path.join(packageDir, 'cleanup.mjs'), path.join(paths.current, 'cleanup.mjs'));
    await assert.rejects(runBeforeRemove(manifest, 'uninstall'), { code: 'cleanup_missing' });
    fs.unlinkSync(path.join(paths.current, 'cleanup.mjs'));
  }
  fs.copyFileSync(path.join(packageDir, 'cleanup.mjs'), path.join(paths.current, 'cleanup.mjs'));
  await uninstallApp(manifest, bindings);
  console.log('PASS lifecycle validation, installed-contract cleanup, failure/retry, replacement, timeout, links and idempotent uninstall');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
