import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-mcp-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'project');
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });

async function main(): Promise<void> {
  const { validateCortexAppManifest } = await import('../lib/appstore/manifest');
  const { installApp, uninstallApp } = await import('../lib/appstore/engine');
  const { getEngineBindings } = await import('../lib/appstore/engine/bindings');
  const { installedAppMcpSpecs, codexAppMcpArgs } = await import('../lib/appstore/engine/mcp');
  const { reaInstalled } = await import('../lib/rea-server');
  const { writeAppInstallState } = await import('../lib/appstore/state');
  const { appPaths } = await import('../lib/appstore/paths');
  const { recordAppMcpFailure } = await import('../lib/appstore/mcp-diagnostics');
  const { prepareInstalledAppMcpServices } = await import('../lib/appstore/mcp-services');
  const { serviceRunning } = await import('../lib/appstore/engine/process-supervisor');
  const { disposeAppServerPool, runAppServerTurn } = await import('../lib/engines/codex-app-server');
  const { createSessionStreamed } = await import('../components/session-workspace/createSessionStream');

  assert.equal(reaInstalled(), false);
  writeAppInstallState('rea', { status: 'installed', version: '0.1.0' });
  assert.equal(reaInstalled(), true);
  writeAppInstallState('rea', { status: 'absent', version: null });

  // An installed app MCP that fronts a managed service must receive the exact
  // host-allocated port. Without this, the server exists in a new session but
  // every status/tool call is disconnected from the app it belongs to.
  const serviceApp = appPaths('service-mcp-fixture');
  fs.mkdirSync(path.join(serviceApp.current, 'mcp'), { recursive: true });
  fs.writeFileSync(path.join(serviceApp.current, 'mcp/server.mjs'), 'process.stdin.resume();\n');
  fs.writeFileSync(path.join(serviceApp.current, 'cortex-app.json'), JSON.stringify({
    schemaVersion: 1, id: 'service-mcp-fixture', name: 'Service MCP fixture', kind: 'addon', version: '1.0.0',
    cortexApiRange: '>=1.18 <2', install: { strategy: 'package-only' },
    run: { managed: { services: [{ id: 'control', healthPath: '/health', portRange: [4700, 4710], portEnv: 'FIXTURE_CONTROL_PORT', start: { cmd: 'node', args: ['control.mjs'] } }] } },
    surfaces: { settings: false, mcp: [{ name: 'service-mcp-fixture', transport: 'stdio', cmd: 'node', args: ['mcp/server.mjs'] }] }, permissions: [],
  }));
  writeAppInstallState('service-mcp-fixture', { status: 'installed', version: '1.0.0', ports: { control: 4707 } });
  assert.equal(
    installedAppMcpSpecs({ provider: 'codex' }).find((entry) => entry.name === 'service-mcp-fixture')?.env.FIXTURE_CONTROL_PORT,
    '4707',
    'managed-service port env must reach the app MCP child',
  );

  const packageDir = path.join(root, 'package');
  fs.mkdirSync(path.join(packageDir, 'mcp'), { recursive: true });
  fs.writeFileSync(path.join(packageDir, 'mcp', 'server.mjs'), 'process.stdin.resume();\n');
  fs.writeFileSync(path.join(packageDir, 'control.mjs'), `
import http from 'node:http';
const port = Number(process.env.FIXTURE_SESSION_PORT);
http.createServer((request, response) => {
  response.writeHead(request.url === '/health' ? 200 : 404, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ ready: request.url === '/health' }));
}).listen(port, '127.0.0.1');
`);

  const rawManifest = {
    schemaVersion: 1,
    id: 'session-mcp-fixture',
    name: 'Session MCP fixture',
    kind: 'addon',
    version: '1.0.0',
    cortexApiRange: '>=1.18 <2',
    install: { strategy: 'package-only' },
    run: { managed: { services: [{
      id: 'control', healthPath: '/health', portRange: [4720, 4730],
      portEnv: 'FIXTURE_SESSION_PORT', activation: 'on-demand',
      start: { cmd: 'node', args: ['control.mjs'] },
    }] } },
    surfaces: {
      settings: false,
      window: { title: 'Session fixture', service: 'control', launchPath: '/open' },
      mcp: [{
        name: 'session-mcp-fixture',
        transport: 'stdio',
        cmd: 'node',
        args: ['mcp/server.mjs'],
        activation: 'session',
        providers: ['claude', 'codex', 'meta'],
        startupTimeoutSec: 30,
        toolTimeoutSec: 450,
      }],
    },
    permissions: [],
  };
  const manifest = validateCortexAppManifest(rawManifest);
  fs.writeFileSync(path.join(packageDir, 'cortex-app.json'), `${JSON.stringify(rawManifest, null, 2)}\n`);
  assert.equal(manifest.surfaces.mcp[0]?.activation, 'session');
  assert.deepEqual(manifest.surfaces.mcp[0]?.providers, ['claude', 'codex', 'meta']);

  assert.throws(() => validateCortexAppManifest({
    ...rawManifest,
    cortexApiRange: '>=1.17 <2',
  }), (error: unknown) => (error as { code?: string }).code === 'manifest_session_mcp_api_range');
  assert.throws(() => validateCortexAppManifest({
    ...rawManifest,
    permissions: ['errors:report'],
  }), (error: unknown) => (error as { code?: string }).code === 'manifest_error_reporting_api_range');

  await installApp({ manifest, packageDir, bindings: getEngineBindings() });
  assert.equal(serviceRunning(manifest.id, 'control'), false, 'install must leave an on-demand service stopped');
  await prepareInstalledAppMcpServices();
  assert.equal(serviceRunning(manifest.id, 'control'), false, 'an opted-out turn must not start an on-demand service');
  await prepareInstalledAppMcpServices([manifest.id]);
  assert.equal(serviceRunning(manifest.id, 'control'), true, 'an opted-in session MCP must start its on-demand service');
  assert.equal(installedAppMcpSpecs({ provider: 'claude' }).some((spec) => spec.name === 'session-mcp-fixture'), false);
  assert.equal(installedAppMcpSpecs({ provider: 'grok', enabledAppIds: [manifest.id] }).some((spec) => spec.name === 'session-mcp-fixture'), false);

  const enabled = installedAppMcpSpecs({ provider: 'codex', enabledAppIds: [manifest.id] })
    .find((spec) => spec.name === 'session-mcp-fixture');
  assert(enabled, 'The opted-in Codex session did not receive its MCP.');
  assert.equal(enabled.appId, manifest.id);
  assert.equal(enabled.required, true);
  assert.equal(enabled.env.CORTEX_ENGINE_KIND, 'codex');
  assert.equal(enabled.env.CORTEX_PERMISSION_MODE, 'default');
  for (const permissionMode of ['plan', 'default', 'approve-all', 'full'] as const) {
    const spec = installedAppMcpSpecs({ provider: 'codex', enabledAppIds: [manifest.id], permissionMode })
      .find((entry) => entry.appId === manifest.id);
    assert.equal(spec?.env.CORTEX_PERMISSION_MODE, permissionMode);
  }
  assert.equal(enabled.startupTimeoutSec, 30);
  assert.equal(enabled.toolTimeoutSec, 450);
  const args = codexAppMcpArgs(enabled);
  assert(args.includes('mcp_servers.session-mcp-fixture.startup_timeout_sec=30'));
  assert(args.includes('mcp_servers.session-mcp-fixture.tool_timeout_sec=450'));

  // Run module mocks in a fresh process so the transport checks below remain real.
  execFileSync(process.execPath, [fileURLToPath(new URL('./verify-appstore-session-mcp-runners.ts', import.meta.url))], {
    env: process.env, stdio: 'inherit',
  });

  const readinessLog = path.join(root, 'readiness.log');
  const argvLog = path.join(root, 'argv.json');
  const fakeCodex = path.join(root, 'fake-codex-app-server.cjs');
  fs.writeFileSync(fakeCodex, `
const fs = require('node:fs');
const readline = require('node:readline');
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
let ready = false;
fs.writeFileSync(process.env.ARGV_LOG, JSON.stringify(process.argv));
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.method === 'initialize') return send({ id: message.id, result: {} });
  if (message.method === 'thread/start') {
    send({ id: message.id, result: { thread: { id: 'session-mcp-thread' } } });
    send({ method: 'mcpServer/startupStatus/updated', params: { name: 'session-mcp-fixture', status: 'starting' } });
    return setTimeout(() => {
      if (process.env.MCP_STARTUP_RESULT === 'failed') {
        send({ method: 'mcpServer/startupStatus/updated', params: {
          name: 'session-mcp-fixture', status: 'failed', error: 'fixture startup failed',
        } });
      } else {
        ready = true;
        send({ method: 'mcpServer/startupStatus/updated', params: { name: 'session-mcp-fixture', status: 'ready' } });
      }
    }, 40);
  }
  if (message.method === 'turn/start') {
    fs.appendFileSync(process.env.READINESS_LOG, ready ? 'ready\\n' : 'premature\\n');
    const turn = { id: 'session-mcp-turn', status: 'completed' };
    send({ id: message.id, result: { turn } });
    send({ method: 'item/completed', params: { item: {
      type: 'agentMessage', phase: 'final_answer', text: 'REA tools are ready',
    } } });
    send({ method: 'turn/completed', params: { turn } });
  }
});
`);

  const readyTurn = await runAppServerTurn({
    binPath: process.execPath,
    binArgsPrefix: [fakeCodex],
    cwd: root,
    prompt: 'use the session MCP',
    appMcps: [{ ...enabled, startupTimeoutSec: 1 }],
    env: { ARGV_LOG: argvLog, READINESS_LOG: readinessLog },
  });
  assert.equal(readyTurn.reply, 'REA tools are ready');
  assert(JSON.parse(fs.readFileSync(argvLog, 'utf8')).includes('features.code_mode=true'),
    'A required session MCP must enable Code Mode so large catalogs remain discoverable.');
  assert.equal(fs.readFileSync(readinessLog, 'utf8'), 'ready\n',
    'Codex must not start the model turn until the required session MCP is ready.');

  await assert.rejects(
    runAppServerTurn({
      binPath: process.execPath,
      binArgsPrefix: [fakeCodex],
      cwd: root,
      prompt: 'do not run without the session MCP',
      appMcps: [{ ...enabled, startupTimeoutSec: 1 }],
      env: { ARGV_LOG: argvLog, MCP_STARTUP_RESULT: 'failed', READINESS_LOG: readinessLog },
    }),
    (error: unknown) => (error as { code?: string }).code === 'app_mcp_unavailable'
      && /fixture startup failed/.test((error as Error).message),
  );
  assert.equal(fs.readFileSync(readinessLog, 'utf8'), 'ready\n',
    'A failed required MCP must abort before turn/start.');
  disposeAppServerPool({ emergency: true });

  const diagnostic = recordAppMcpFailure(manifest.id, 'codex', 'mcp_startup_failed');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(`${JSON.stringify({ type: 'error', error: 'MCP unavailable',
    code: 'app_mcp_failed', diagnosticContext: diagnostic })}\n`, { status: 200, headers: { 'content-type': 'application/x-ndjson' } });
  try {
    await assert.rejects(
      () => createSessionStreamed({ message: 'probe', provider: 'codex' }, undefined, undefined),
      (error: unknown) => (error as { code?: string; diagnosticContext?: { incidentId?: string } }).code === 'app_mcp_failed'
        && (error as { diagnosticContext?: { incidentId?: string } }).diagnosticContext?.incidentId === diagnostic.incidentId,
    );
  } finally { globalThis.fetch = originalFetch; }

  fs.rmSync(path.join(appPaths(manifest.id).current, 'mcp', 'server.mjs'));
  assert.throws(
    () => installedAppMcpSpecs({ provider: 'codex', enabledAppIds: [manifest.id] }),
    (error: unknown) => (error as { code?: string }).code === 'app_mcp_unavailable',
  );
  const unavailable = (await import('../lib/self-debug/feature-store')).currentAppRecord(manifest.id);
  assert(unavailable?.state === 'failed' && unavailable.timeline.some((stage) => stage.facts.source === 'app_mcp'),
    'An explicitly enabled broken MCP must retain self-debug evidence instead of disappearing.');

  await uninstallApp(manifest, getEngineBindings());
  assert.equal(installedAppMcpSpecs({ provider: 'codex', enabledAppIds: [manifest.id] }).some((spec) => spec.name === 'session-mcp-fixture'), false);
  console.log('verify:appstore-session-mcp OK — manifest gate, provider filter, Code Mode exposure, readiness barrier, failure gate, timeouts, and uninstall passed.');
}

main().finally(async () => {
  const { disposeAppServerPool } = await import('../lib/engines/codex-app-server');
  disposeAppServerPool({ emergency: true });
  fs.rmSync(root, { recursive: true, force: true });
});
