#!/usr/bin/env node
// Live acceptance check for the *contract* between Cortex's action vocabulary
// and a real installed cua-driver's MCP surface. Separate from
// verify-cua-driver-live.ts (installer lifecycle) and from
// verify-cua-driver-service.mjs (hermetic, fake driver): this one launches the
// real daemon exactly the way electron/cua-driver-main.js does, then asserts
// that every tool name and every argument key produced by
// mapCuaActionToDriverCall + driverArgsFor actually exists in that driver's
// `tools/list` schema.
//
// It exists because those mappings were previously guessed by naming
// convention; a wrong guess fails closed at runtime but only in production.
//
// Usage: node scripts/verify-cua-driver-tools.mjs [--driver <path>]

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { mapCuaActionToDriverCall, buildSanitizedDriverEnv } from '../electron/cua-driver-service.mjs';
import { CUA_ACTIONS } from '../electron/cua-driver-protocol.js';

const require = createRequire(import.meta.url);
const { resolveCuaDriverInstall } = require('../electron/cua-driver-resolve.js');

const DAEMON_START_TIMEOUT_MS = 15_000;
const DAEMON_SHUTDOWN_TIMEOUT_MS = 5_000;

function fail(message) {
  process.stderr.write(`FAIL ${message}\n`);
  process.exitCode = 1;
}

/**
 * Resolves the installed driver the same way Electron's main process does,
 * rather than reconstructing a path. The previous hardcoded
 * `CuaDriver.app/Contents/MacOS/cua-driver` suffix only existed on macOS and
 * made this script unrunnable anywhere else.
 */
function resolveDriverBinary() {
  const flagIndex = process.argv.indexOf('--driver');
  if (flagIndex !== -1 && process.argv[flagIndex + 1]) return process.argv[flagIndex + 1];
  if (process.env.CUA_DRIVER_EXECUTABLE) return process.env.CUA_DRIVER_EXECUTABLE;
  const dataDir = process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex-ai-sessions-w3i');
  const install = resolveCuaDriverInstall({
    driverRoot: process.env.CORTEX_CUA_DRIVER_ROOT || path.join(dataDir, 'apps', 'cua-driver'),
    receiptKeyFile: path.join(dataDir, 'security', 'cua-driver', 'cua-driver-install-receipts.key'),
    descriptorFile: path.join(import.meta.dirname, '..', 'addons', 'cua-driver', 'runtime-descriptor.json'),
  });
  if (!install.installed) throw new Error('no verified cua-driver install found');
  return install.driverBinary || install.driverExecutable;
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, options, (err, stdout, stderr) => {
      if (err) reject(new Error(stderr?.toString() || err.message));
      else resolve(stdout);
    });
  });
}

/**
 * Starts the daemon through EmbeddedCuaDriverHost -- the same API
 * electron/cua-driver-main.js uses in production.
 *
 * This used to shell out to `open -g -n <bundle> ... --socket <path>`, which
 * had drifted from the production path (that stopped being how the daemon is
 * launched when the embedded host landed) and was macOS-only twice over: the
 * `open` command and the app-bundle layout. Going through the SDK fixes both,
 * and means the transport detail this script no longer hardcodes -- a Unix
 * socket on POSIX, a named pipe on Windows -- is chosen by the same code that
 * chooses it for real.
 */
async function startDaemon(binaryPath) {
  const { EmbeddedCuaDriverHost, EmbeddedPermissionMode } = await import('@trycua/cua-driver');
  const host = EmbeddedCuaDriverHost.withOptions({
    binaryPath,
    hostBundleId: 'com.local.cortex',
    permissionMode: EmbeddedPermissionMode.Standard,
    approveSessionPolicy: false,
    dangerouslyBypassApprovals: false,
    startupTimeoutMs: BigInt(DAEMON_START_TIMEOUT_MS),
    shutdownTimeoutMs: BigInt(DAEMON_SHUTDOWN_TIMEOUT_MS),
    environment: Object.entries(buildSanitizedDriverEnv(process.env)).map(([name, value]) => ({ name, value })),
    inheritStderr: false,
  });
  const connection = await host.start();
  return { host, connection };
}

/**
 * Every argument key Cortex can put on the wire for an action, taken from
 * driverArgsFor()'s branches. Kept as data here rather than exercised through
 * driverArgsFor() itself so a *missing* branch in that function is visible as
 * a diff instead of silently producing an empty arg set.
 */
// `prompt` and `action` exist only in the non-Windows driver schemas, and
// cua-driver-service.mjs omits them on Windows for that reason. This table
// mirrors that split so the check stays exact on both rather than being
// loosened to the union of every platform's arguments.
const WINDOWS_DRIVER = process.platform === 'win32';
const EXPECTED_ARG_KEYS = {
  status: [],
  doctor: [],
  permissions: WINDOWS_DRIVER ? [] : ['prompt'],
  list_apps: [],
  list_windows: process.platform === 'darwin' ? ['on_screen_only', 'pid'] : [],
  capture: ['pid', 'window_id', 'include_screenshot', 'full_output', 'max_dimension', 'session'],
  click: ['pid', 'window_id', 'delivery_mode', 'x', 'y', 'button', 'count', 'element_token', 'session', ...(WINDOWS_DRIVER ? [] : ['action'])],
  scroll: ['pid', 'window_id', 'delivery_mode', 'x', 'y', 'element_token', 'amount', 'direction', 'session', ...(process.platform === 'darwin' ? ['by'] : [])],
  type: ['pid', 'window_id', 'delivery_mode', 'element_token', 'text', 'session'],
  key: ['pid', 'window_id', 'delivery_mode', 'element_token', 'key', 'modifiers', 'session'],
  drag: ['pid', 'window_id', 'delivery_mode', 'from_x', 'from_y', 'to_x', 'to_y', 'duration_ms', 'steps', 'button', 'session'],
};

const CURSOR_CONTROL_TOOLS = {
  start_session: ['session', 'capture_scope', 'cursor_theme'],
  set_agent_cursor_motion: ['session', 'glide_duration_ms', 'dwell_after_click_ms', 'idle_hide_ms'],
  set_agent_cursor_enabled: ['session', 'enabled'],
  end_session: ['session'],
};

const TARGET_FOCUS_TOOLS = {
  bring_to_front: ['pid', 'window_id'],
};

async function main() {
  const driverBinary = resolveDriverBinary();
  if (!fs.existsSync(driverBinary)) throw new Error(`driver executable not found: ${driverBinary}`);
  process.stdout.write(`driver=${driverBinary}\n`);
  process.stdout.write(`version=${(await run(driverBinary, ['--version'])).trim()}\n`);

  const { host, connection } = await startDaemon(driverBinary);
  process.stdout.write(`daemon=listening socket=${connection.socketPath}\n`);

  // The host reports the exact MCP invocation for the daemon it started, which
  // is what electron/cua-driver-service.mjs connects with too -- no hand-built
  // `mcp --embedded --socket` line that could drift from the pinned driver.
  const transport = new StdioClientTransport({
    command: connection.mcp.command,
    args: connection.mcp.args,
    env: {
      ...buildSanitizedDriverEnv(process.env),
      ...Object.fromEntries(connection.mcp.environment.map((entry) => [entry.name, entry.value])),
    },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'cortex-cua-driver-verify', version: '1' }, { capabilities: {} });

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    process.stdout.write(`tools=${tools.length}\n`);

    for (const action of CUA_ACTIONS) {
      if (action === 'wait') continue; // local sleep, never reaches the driver
      const mapped = mapCuaActionToDriverCall(action, action === 'capture' ? 'ax' : undefined);
      const tool = byName.get(mapped.toolName);
      if (!tool) {
        fail(`action "${action}" maps to tool "${mapped.toolName}" which the driver does not expose`);
        continue;
      }
      const properties = tool.inputSchema?.properties || {};
      const unknown = (EXPECTED_ARG_KEYS[action] || []).filter((key) => !(key in properties));
      if (unknown.length > 0) {
        fail(`action "${action}" -> ${mapped.toolName}: unknown arg(s) ${unknown.join(', ')}; accepted: ${Object.keys(properties).sort().join(', ')}`);
        continue;
      }
      const required = tool.inputSchema?.required || [];
      const missing = required.filter((key) => !(EXPECTED_ARG_KEYS[action] || []).includes(key));
      if (missing.length > 0) {
        fail(`action "${action}" -> ${mapped.toolName}: never sends required arg(s) ${missing.join(', ')}`);
        continue;
      }
      process.stdout.write(`ok ${action} -> ${mapped.toolName}\n`);
    }

    for (const [name, keys] of Object.entries(CURSOR_CONTROL_TOOLS)) {
      const tool = byName.get(name);
      if (!tool) {
        fail(`agent cursor lifecycle tool "${name}" is unavailable`);
        continue;
      }
      const properties = tool.inputSchema?.properties || {};
      const unknown = keys.filter((key) => !(key in properties));
      if (unknown.length) fail(`${name}: missing cursor arg(s) ${unknown.join(', ')}`);
      else process.stdout.write(`ok cursor lifecycle -> ${name}\n`);
    }

    for (const [name, keys] of Object.entries(TARGET_FOCUS_TOOLS)) {
      const tool = byName.get(name);
      if (!tool) {
        fail(`target-focus tool "${name}" is unavailable`);
        continue;
      }
      const properties = tool.inputSchema?.properties || {};
      const unknown = keys.filter((key) => !(key in properties));
      if (unknown.length) fail(`${name}: missing target-focus arg(s) ${unknown.join(', ')}`);
      else process.stdout.write(`ok target focus -> ${name}\n`);
    }

    // capture mode=vision resolves to a different tool than mode=ax/som.
    const vision = mapCuaActionToDriverCall('capture', 'vision');
    const visionTool = byName.get(vision.toolName);
    if (!visionTool) fail(`capture(mode=vision) maps to "${vision.toolName}" which the driver does not expose`);
    else if (!('screenshot_out_file' in (visionTool.inputSchema?.properties || {}))) {
      fail(`${vision.toolName} has no screenshot_out_file; the file-capture downscale path in cua-driver-service.mjs cannot work`);
    } else process.stdout.write(`ok capture(vision) -> ${vision.toolName} (screenshot_out_file supported)\n`);

    // A real read round-trip proves the whole daemon+client path, not just the schema.
    const health = await client.callTool({ name: 'health_report', arguments: {} });
    if (health?.isError) fail('health_report returned isError');
    else process.stdout.write('ok health_report round-trip\n');
  } finally {
    await client.close().catch(() => {});
    // The host owns daemon teardown, including removing whatever transport
    // endpoint it created; `uniffiDestroy` releases the Rust-side handle the
    // JS GC does not free.
    await host.stop().catch((err) => {
      process.stderr.write(`WARN daemon stop failed: ${err.message}\n`);
    });
    try { host.uniffiDestroy(); } catch { /* teardown must not fail the run */ }
  }

  process.stdout.write(process.exitCode ? 'cua-driver tool contract FAIL\n' : 'cua-driver tool contract PASS\n');
}

await main();
