import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-bundled-app-'));
const packageDir = path.join(root, 'package');
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
fs.mkdirSync(path.join(packageDir, 'control'), { recursive: true });
fs.mkdirSync(path.join(packageDir, 'web'), { recursive: true });
fs.writeFileSync(path.join(packageDir, 'control', 'server.mjs'), '');
fs.writeFileSync(path.join(packageDir, 'web', 'index.html'), '<!doctype html>');
fs.writeFileSync(path.join(packageDir, 'cortex-app.json'), JSON.stringify({
  schemaVersion: 1,
  id: 'bundled-probe',
  name: 'Bundled Probe',
  kind: 'app',
  version: '1.0.0',
  cortexApiRange: '>=1.4 <2',
  install: {
    strategy: 'bundled',
    bundled: { expectedInstalledPaths: ['control/server.mjs', 'web/index.html'] },
  },
  run: {},
  surfaces: { mcp: [], window: { route: '/about', title: 'Bundled Probe' }, settings: false, skills: [] },
  subscriptions: { events: [] },
  permissions: [],
}));

try {
  const { readCortexAppManifest, supportsCortexAppApi } = await import('../lib/appstore/manifest');
  const engine = await import('../lib/appstore/engine');
  const { appPaths } = await import('../lib/appstore/paths');
  const manifest = readCortexAppManifest(path.join(packageDir, 'cortex-app.json'));
  assert(manifest?.install.strategy === 'bundled');
  assert.deepEqual(manifest.install.bundled?.expectedInstalledPaths, ['control/server.mjs', 'web/index.html']);
  assert.equal(supportsCortexAppApi('>=1.3 <2'), true, 'API 1.3 packages remain compatible');
  assert.equal(supportsCortexAppApi('>=1.4 <2'), true, 'API 1.4 bundled packages are compatible');

  const bindings = {
    run: async () => ({ code: 0, stdout: '', stderr: '' }),
    fetchSource: async () => { throw new Error('bundled installs fetch no source'); },
    isPortFree: async () => true,
    httpProbe: async () => 200,
  };
  const state = await engine.installApp({ manifest, packageDir, bindings });
  assert.equal(state.status, 'installed');
  assert.equal(state.strategy, 'bundled');
  assert.ok(fs.existsSync(path.join(appPaths('bundled-probe').current, 'web', 'index.html')));

  fs.rmSync(path.join(packageDir, 'web', 'index.html'));
  await assert.rejects(
    engine.installApp({ manifest, packageDir, bindings }),
    (error: { code?: string }) => error.code === 'bundled_expected_path_missing',
  );
  await engine.uninstallApp(manifest, bindings);
  console.log('verify:appstore-bundled-strategy OK');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
