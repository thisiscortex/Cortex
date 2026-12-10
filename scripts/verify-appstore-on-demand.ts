import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'cortex-demand-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'checkout');
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });

const { readCortexAppManifest } = await import('../lib/appstore/manifest');
const { installApp } = await import('../lib/appstore/engine');
const { appPaths } = await import('../lib/appstore/paths');
const { ensureManagedService, hasAppHostBridge, stopManagedServices } = await import('../lib/appstore/runtime-manager');
const { serviceRunning } = await import('../lib/appstore/engine/process-supervisor');

const listener = net.createServer();
await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
const address = listener.address();
assert(address && typeof address !== 'string');
const port = address.port;
await new Promise<void>((resolve) => listener.close(() => resolve()));

const packageDir = path.join(root, 'package');
fs.mkdirSync(packageDir);
const manifestFile = path.join(packageDir, 'cortex-app.json');
const declaration = {
  schemaVersion: 1,
  id: 'demand-probe',
  name: 'Demand Probe',
  kind: 'app',
  version: '1.0.0',
  cortexApiRange: '>=1.13 <2',
  install: { strategy: 'package-only' },
  run: { managed: { services: [{
    id: 'control',
    healthPath: '/health',
    portRange: [port, port],
    portEnv: 'DEMAND_PROBE_PORT',
    activation: 'on-demand',
    start: { cmd: process.execPath, args: ['service.mjs'] },
  }] } },
  surfaces: { window: { title: 'Demand Probe', service: 'control', launchPath: '/open' }, settings: false },
  permissions: [],
};
fs.writeFileSync(manifestFile, JSON.stringify(declaration));
fs.writeFileSync(path.join(packageDir, 'service.mjs'), `
  import http from 'node:http';
  http.createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(request.url === '/health'
      ? { ready: true }
      : { state: 'ready', message: 'Opened on demand' }));
  }).listen(Number(process.env.DEMAND_PROBE_PORT), '127.0.0.1');
`);

const manifest = readCortexAppManifest(manifestFile);
assert(manifest);
assert.equal(manifest.run.managed?.services[0]?.activation, 'on-demand');
const service = manifest.run.managed?.services[0];
assert(service);

try {
  const state = await installApp({
    manifest,
    packageDir,
    bindings: {
      run: async () => ({ code: 0, stdout: '', stderr: '' }),
      fetchSource: async () => { throw new Error('Unexpected source fetch'); },
      isPortFree: async () => true,
      httpProbe: async () => { throw new Error('Install probed a dormant service'); },
    },
  });
  assert.equal(state.status, 'installed');
  assert.equal(state.ports.control, port);
  assert.equal(serviceRunning(manifest.id, service.id), false);
  assert.equal(fs.existsSync(path.join(appPaths(manifest.id).runtime, `${service.id}.json`)), false);

  await ensureManagedService(manifest, service);
  assert.equal(serviceRunning(manifest.id, service.id), true);
  assert.equal(hasAppHostBridge(manifest.id), false, 'A permissionless app must not receive a host bridge.');
  const opened = await fetch(`http://127.0.0.1:${port}/open`, { method: 'POST' });
  assert.equal(opened.status, 200);
  assert.deepEqual(await opened.json(), { state: 'ready', message: 'Opened on demand' });
  console.log('App Store on-demand service remained stopped at install and started on Open.');
} finally {
  await stopManagedServices(manifest);
  fs.rmSync(root, { recursive: true, force: true });
}
