import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-app-mcp-runtime-'));
process.env.CORTEX_APPS_ROOT = path.join(temporary, 'apps');
process.env.CORTEX_DATA_DIR = path.join(temporary, 'data');
process.env.CORTEX_PROJECT_DIR = path.join(temporary, 'project');

try {
  const { appPaths } = await import('../lib/appstore/paths');
  const { writeAppInstallState } = await import('../lib/appstore/state');
  const { enginePackageFor } = await import('../lib/appstore/package-source');
  const { installedAppMcpSpecs } = await import('../lib/appstore/engine/mcp');

  const paths = appPaths('mcp-port-probe');
  fs.mkdirSync(path.join(paths.current, 'mcp'), { recursive: true });
  fs.writeFileSync(path.join(paths.current, 'mcp', 'server.mjs'), '// fixture\n');
  fs.writeFileSync(path.join(paths.current, 'cortex-app.json'), `${JSON.stringify({
    schemaVersion: 1,
    id: 'mcp-port-probe',
    name: 'MCP Port Probe',
    kind: 'app',
    version: '1.0.0',
    cortexApiRange: '>=1.17 <2',
    install: { strategy: 'package-only' },
    run: {
      managed: {
        services: [
          { id: 'control', healthPath: '/health', portRange: [4901, 4901], portEnv: 'MCP_PORT_PROBE_CONTROL_PORT', portAllocation: 'host', start: { cmd: 'node', args: ['control.mjs'] } },
          { id: 'worker', healthPath: '/health', portRange: [4902, 4902], portEnv: 'MCP_PORT_PROBE_WORKER_PORT', portAllocation: 'host', start: { cmd: 'node', args: ['worker.mjs'] } },
        ],
      },
    },
    surfaces: {
      mcp: [{ name: 'mcp-port-probe', transport: 'stdio', cmd: 'node', args: ['mcp/server.mjs'] }],
      window: { route: '/probe', title: 'MCP Port Probe' },
      settings: false,
      skills: [],
    },
    subscriptions: { events: [] },
    permissions: [],
  }, null, 2)}\n`);
  writeAppInstallState('mcp-port-probe', {
    status: 'installed',
    version: '1.0.0',
    strategy: 'package-only',
    ports: { control: 4901, worker: 4902, undeclared: 4999 },
  });

  const resolved = enginePackageFor('mcp-port-probe');
  assert.equal(resolved.handled, true);
  assert('app' in resolved, 'MCP port probe package must resolve.');

  const specs = installedAppMcpSpecs({ chromeDevToolsTarget: 'cortex' });
  const probeSpecs = specs.filter((spec) => spec.name === 'mcp-port-probe');
  assert.equal(probeSpecs.length, 1);
  const probe = probeSpecs[0]!;
  assert.equal(probe.env.MCP_PORT_PROBE_CONTROL_PORT, '4901');
  assert.equal(probe.env.MCP_PORT_PROBE_WORKER_PORT, '4902');
  assert.equal(probe.env.undeclared, undefined);
  assert.equal(probe.env.PROBE_TOKEN, undefined);
  assert.equal(probe.env.CORTEX_APP_CURRENT_DIR, paths.current);
  assert.equal(probe.env.CORTEX_APP_DATA_DIR, paths.data);
  assert.equal(probe.serverPath, path.join(paths.current, 'mcp', 'server.mjs'));

  console.log('App Store product MCP runtime verification passed.');
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
