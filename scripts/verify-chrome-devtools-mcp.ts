import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  CHROME_DEVTOOLS_MCP_SERVER_NAME,
  CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION,
  chromeDevToolsMcpSpawnSpec,
  chromeDevToolsMcpRuntimeStatus,
  createChromeDevToolsLeaseToken,
} from '../lib/chrome-devtools-mcp';
import { CHROME_DEVTOOLS_MCP_BUNDLED_SOURCE_DIR } from '../lib/paths';
import { conflictingInstalledMcpName } from '../lib/appstore/mcp-conflicts';
import { POST as appStoreInstallPost } from '../app/api/appstore/install/route';

const read = (relative: string) => fs.readFileSync(path.join(process.cwd(), relative), 'utf8');

const appStore = read('lib/appstore.ts');
const installRoute = read('app/api/appstore/install/route.ts');
const installer = read('lib/chrome-devtools-mcp-installer.ts');
const registry = read('lib/appstore/engine/mcp.ts');
const conflicts = read('lib/appstore/mcp-conflicts.ts');
const copyPolicy = read('electron/copy-assets-policy.js');

for (const anchor of [
  "CHROME_DEVTOOLS_MCP_PRODUCT_ID = 'chrome-devtools-mcp'",
  'export const CHROME_DEVTOOLS_MCP_PRODUCT',
  'CHROME_DEVTOOLS_MCP_PRODUCT,',
]) {
  assert.ok(appStore.includes(anchor), `App Store catalog is missing ${anchor}`);
}
for (const anchor of [
  'getChromeDevToolsMcpOpStatus',
  'startChromeDevToolsMcpInstall',
  'startChromeDevToolsMcpUninstall',
]) {
  assert.ok(installRoute.includes(anchor), `App Store route is missing ${anchor}`);
}
assert.ok(installer.includes('chromePrerequisites'), 'installer does not enforce Node, npm, and Chrome prerequisites');
assert.ok(installer.includes('CHROME_DEVTOOLS_MCP_VERSIONS_DIR'), 'installer does not use a managed writable runtime root');
assert.ok(registry.includes('chromeDevToolsMcpSpawnSpec(options.chromeDevToolsLeaseSeed)'), 'shared App Store MCP registry does not resolve the stable Chrome DevTools process lease');
assert.equal(createChromeDevToolsLeaseToken('process-a'), createChromeDevToolsLeaseToken('process-a'));
assert.notEqual(createChromeDevToolsLeaseToken('process-a'), createChromeDevToolsLeaseToken('process-b'));
assert.ok(conflicts.includes('CHROME_DEVTOOLS_MCP_SERVER_NAME'), 'manifest MCP conflict checks do not reserve the built-in server name');
assert.ok(copyPolicy.includes("part === 'node_modules'"), 'packaging must omit installed add-on dependencies');
assert.equal(
  conflictingInstalledMcpName({ surfaces: { mcp: [{ name: CHROME_DEVTOOLS_MCP_SERVER_NAME }] } } as never),
  CHROME_DEVTOOLS_MCP_SERVER_NAME,
  'manifest packages must not shadow the built-in Chrome DevTools server',
);
for (const file of [
  'lib/engines/claude.ts',
  'lib/codex-harness-capabilities.ts',
  'lib/engines/local.ts',
  'lib/antigravity-cli-runner.ts',
  'lib/grok-cli-runner.ts',
  'lib/kimi-cli-runner.ts',
]) {
  assert.ok(read(file).includes('installedAppMcpSpecs'), `${file} does not consume the shared App Store MCP registry`);
}
console.log('ok - App Store catalog, lifecycle route, shared registry, and packaging anchors are present');

for (const body of [
  { productId: 'chrome-devtools-mcp', action: 'repair' },
  { productId: 'chrome-devtools-mcp', action: 'install', browserUrl: 'http://127.0.0.1:9222' },
]) {
  const response = await appStoreInstallPost(new Request('http://127.0.0.1/api/appstore/install', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }));
  assert.equal(response.status, 400);
  const payload = await response.json() as { code?: string };
  assert.equal(payload.code, 'invalid_chrome_devtools_mcp_request');
}
console.log('ok - lifecycle route rejects unsupported actions and caller-supplied browser authority');

const packageJson = JSON.parse(read('addons/chrome-devtools-mcp/package.json')) as {
  dependencies?: Record<string, string>;
};
const packageLock = JSON.parse(read('addons/chrome-devtools-mcp/package-lock.json')) as {
  packages?: Record<string, { version?: string; integrity?: string }>;
};
assert.equal(packageJson.dependencies?.['chrome-devtools-mcp'], CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION);
const locked = packageLock.packages?.['node_modules/chrome-devtools-mcp'];
assert.equal(locked?.version, CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION);
assert.match(locked?.integrity || '', /^sha512-[A-Za-z0-9+/]+=*$/);
console.log(`ok - upstream package is exactly locked at ${CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION} with npm integrity`);

const wrapper = read('addons/chrome-devtools-mcp/server.mjs');
for (const required of [
  "'--isolated'",
  "'--headless'",
  "'--no-usage-statistics'",
  "'--no-performance-crux'",
  "'--redact-network-headers'",
  'CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS',
  'CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS',
  'allowedEnvironment',
  'CORTEX_CHROME_DEVTOOLS_LEASE_DIR',
]) {
  assert.ok(wrapper.includes(required), `privacy wrapper is missing ${required}`);
}
for (const forbidden of ['--allow-unrestricted-paths', '--auto-connect', '--browser-url', '--ws-endpoint']) {
  assert.ok(!wrapper.includes(forbidden), `privacy wrapper must not include ${forbidden}`);
}
console.log('ok - wrapper enforces isolated Chrome and local-first privacy defaults');

assert.ok(fs.existsSync(CHROME_DEVTOOLS_MCP_BUNDLED_SOURCE_DIR), 'bundled add-on source directory is missing');
const spec = chromeDevToolsMcpSpawnSpec();
const runtime = chromeDevToolsMcpRuntimeStatus();

if (!runtime.installed) {
  assert.equal(spec, null, 'spawn spec must fail closed before App Store installation');
  console.log('ok - spawn spec fails closed before the locked package is installed');
} else {
  assert.ok(spec, 'spawn spec must resolve after installation');
  assert.ok(runtime.runtimeDir, 'installed runtime must resolve to a managed directory');
  assert.match(runtime.runtimeDir, /apps[\\/]chrome-devtools-mcp[\\/]versions[\\/]/, 'runtime must not execute from packaged source');
  assert.equal(spec.name, CHROME_DEVTOOLS_MCP_SERVER_NAME);
  assert.equal(spec.env.CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS, '1');
  assert.equal(spec.env.CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS, '1');

  const client = new Client({ name: 'cortex-chrome-devtools-verifier', version: '1.0.0' }, { capabilities: {} });
  const childEnv = Object.fromEntries(
    Object.entries({ ...process.env, ...spec.env })
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
  const transport = new StdioClientTransport({
    command: spec.nodeBin,
    args: [spec.serverPath],
    env: childEnv,
    stderr: 'pipe',
  });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    const names = new Set(tools.tools.map((tool) => tool.name));
    const expectedTools = [
      'click', 'close_page', 'drag', 'emulate', 'evaluate_script', 'fill', 'fill_form',
      'get_console_message', 'get_network_request', 'handle_dialog', 'hover', 'lighthouse_audit',
      'list_console_messages', 'list_network_requests', 'list_pages', 'navigate_page', 'new_page',
      'performance_analyze_insight', 'performance_start_trace', 'performance_stop_trace', 'press_key',
      'resize_page', 'select_page', 'take_heapsnapshot', 'take_screenshot', 'take_snapshot',
      'type_text', 'upload_file', 'wait_for',
    ].sort();
    for (const name of expectedTools) {
      assert.ok(names.has(name), `installed server is missing ${name}`);
    }
    assert.deepEqual([...names].sort(), expectedTools, 'the isolated Chrome runtime must expose the reviewed default tool surface exactly');
  } finally {
    await client.close();
  }
  console.log('ok - installed wrapper completes a real stdio handshake and exposes the expected DevTools tools');
}

console.log('\nverify-chrome-devtools-mcp passed');
