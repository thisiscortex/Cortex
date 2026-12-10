import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Cold probe of every App Store app's MCP server, the way Codex will start it.
 *
 * Two modes, one harness:
 *   - default (no `CORTEX_E2E_BASE_URL`): a network-free self-test. A tiny
 *     in-process fake MCP server, with and without `_meta` support, proves the
 *     harness flags a server that rejects `_meta` with -32602. This is what
 *     `bun run verify:appstore-registry-mcp` runs in CI.
 *   - live (`CORTEX_E2E_BASE_URL=http://127.0.0.1:<port>`): installs each app
 *     through the real App Store routes, spawns each `surfaces.mcp[]` entry with
 *     the app-store Node, does the Codex-shaped handshake, compares the tool list
 *     with the manifest's `mcp.expectedTools`, then always uninstalls and asserts
 *     the app is `absent`. It installs and removes real apps: point it only at an
 *     instance you own.
 *
 * Env: CORTEX_E2E_BASE_URL, CORTEX_E2E_DATA_DIR (the Cortex data dir that holds
 * `appstore/<id>/current`), CORTEX_E2E_NODE (default `node`),
 * CORTEX_E2E_REGISTRY_FILE (default `<data dir>/appstore-registry/registry.json`).
 * Flags: `--apps a,b`, `--skip-heavy`, `--concurrency N`, `--json-out file`,
 * `--require-none-declaration`, `--install-timeout-sec N`.
 *
 * Handshake lesson: stdin stays OPEN until the id=2 response arrives. Closing it
 * right after writing made servers that answer asynchronously look like they
 * never responded.
 */

export const HEAVY_APPS = [
  'voicebox', 'openshorts', 'pyvideotrans', 'video-use', 'gods-eye-view', 'capforge', 'opencreator',
] as const;

export function skipReason(id: string, options: { skipHeavy: boolean }): string | null {
  if (id.startsWith('w3i-')) return 'w3i app';
  if (id.startsWith('ai-trader')) return 'ai-trader app';
  if (options.skipHeavy && (HEAVY_APPS as readonly string[]).includes(id)) return 'heavy app (--skip-heavy)';
  return null;
}

// ---------------------------------------------------------------------------
// Handshake
// ---------------------------------------------------------------------------

export interface McpTransport {
  send(message: Record<string, unknown>): void;
  onMessage(listener: (message: Record<string, any>) => void): void;
  /** Called once when the probe is done. */
  close(): void;
  /** Resolves with captured stderr, for diagnostics. */
  stderr(): string;
}

export type ProbeStatus = 'ok' | 'meta-rejected' | 'rpc-error' | 'no-response';

export interface ProbeResult {
  status: ProbeStatus;
  tools: string[];
  errorCode?: number;
  detail?: string;
}

export const PROTOCOL_VERSION = '2025-06-18';

/** initialize -> notifications/initialized -> tools/list with `params._meta`. */
export async function probeMcp(transport: McpTransport, timeoutMs = 25_000): Promise<ProbeResult> {
  return new Promise<ProbeResult>((resolve) => {
    let settled = false;
    const finish = (result: ProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      transport.close();
      resolve(result);
    };
    const timer = setTimeout(() => {
      finish({ status: 'no-response', tools: [], detail: transport.stderr().slice(-200) || 'no response' });
    }, timeoutMs);

    transport.onMessage((message) => {
      if (message.id === 1 && message.error) {
        const code = Number(message.error.code);
        finish({ status: code === -32602 ? 'meta-rejected' : 'rpc-error', tools: [], errorCode: code, detail: `initialize: ${JSON.stringify(message.error).slice(0, 200)}` });
      }
      if (message.id !== 2) return;
      if (message.error) {
        const code = Number(message.error.code);
        // -32602 "Invalid params" on a request that only differs by `_meta` is
        // exactly the failure Codex hits against a server that validates params
        // strictly.
        finish({
          status: code === -32602 ? 'meta-rejected' : 'rpc-error',
          tools: [],
          errorCode: code,
          detail: JSON.stringify(message.error).slice(0, 200),
        });
        return;
      }
      const tools = Array.isArray(message.result?.tools) ? message.result.tools.map((tool: { name: string }) => tool.name) : [];
      finish({ status: 'ok', tools });
    });

    transport.send({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'codex', version: '1' }, _meta: { x: 1 } },
    });
    transport.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    transport.send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta: { progressToken: 'p1' } } });
  });
}

export function processTransport(node: string, script: string, cwd: string, env: NodeJS.ProcessEnv): McpTransport {
  const child = spawn(node, [script], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let errors = '';
  const listeners: Array<(message: Record<string, any>) => void> = [];
  let buffer = '';
  child.stderr.on('data', (chunk: Buffer) => { errors = (errors + chunk.toString()).slice(-2000); });
  child.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString();
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
      if (!line.startsWith('{')) continue;
      try { const message = JSON.parse(line); for (const listener of listeners) listener(message); } catch { /* non-JSON noise */ }
    }
  });
  child.on('error', (error) => { errors += `spawn error: ${error.message}`; });
  child.stdin.on('error', () => { /* server exited early: surfaces as no-response */ });
  return {
    send: (message) => { child.stdin.write(`${JSON.stringify(message)}\n`); },
    onMessage: (listener) => { listeners.push(listener); },
    close: () => { try { child.stdin.end(); } catch { /* gone */ } child.kill(); },
    stderr: () => errors,
  };
}

// ---------------------------------------------------------------------------
// Manifest comparison
// ---------------------------------------------------------------------------

export interface McpDeclaration {
  /** Names of the `surfaces.mcp` entries. */
  servers: Array<{ name: string; args: string[]; activation: string | null; expectedTools?: string[] }>;
  /** `mcp.expectedTools` (top level) when the manifest declares it. */
  expectedTools: string[] | null;
  /** The app explicitly says it has no MCP (`mcp: "none"` / `mcp.none: true`). */
  declaredNone: boolean;
}

export function readMcpDeclaration(manifest: Record<string, any>): McpDeclaration {
  const entries: any[] = Array.isArray(manifest.surfaces?.mcp) ? manifest.surfaces.mcp : [];
  const top = manifest.mcp;
  const topExpected = top && typeof top === 'object' && Array.isArray(top.expectedTools) ? top.expectedTools.map(String) : null;
  const declaredNone = top === 'none' || (top && typeof top === 'object' && top.none === true);
  return {
    servers: entries.map((entry) => ({
      name: String(entry.name),
      args: Array.isArray(entry.args) ? entry.args.map(String) : [],
      activation: typeof entry.activation === 'string' ? entry.activation : null,
      expectedTools: Array.isArray(entry.expectedTools) ? entry.expectedTools.map(String) : undefined,
    })),
    expectedTools: topExpected,
    declaredNone: Boolean(declaredNone),
  };
}

export function compareExpectedTools(actual: readonly string[], expected: readonly string[] | null | undefined): { missing: string[]; unexpected: string[] } | null {
  if (!expected) return null;
  const have = new Set(actual);
  const want = new Set(expected);
  return {
    missing: [...want].filter((name) => !have.has(name)).sort(),
    unexpected: [...have].filter((name) => !want.has(name)).sort(),
  };
}

// ---------------------------------------------------------------------------
// Live mode
// ---------------------------------------------------------------------------

interface ServerRow {
  server: string;
  activation: string | null;
  status: ProbeStatus | 'expected-mismatch';
  tools: number;
  sample: string[];
  detail?: string;
}

interface AppRow {
  app: string;
  skipped?: string;
  install?: string;
  version?: string | null;
  error?: string;
  mcp?: ServerRow[] | 'none-declared' | 'none-undeclared' | 'no-manifest';
  uninstall?: string;
  ok: boolean;
  secs?: number;
}

interface LiveConfig {
  base: string;
  dataDir: string;
  node: string;
  installTimeoutMs: number;
  requireNoneDeclaration: boolean;
}

async function call(url: string, body?: unknown): Promise<{ status: number; json: any }> {
  try {
    const response = await fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    let json: any = {};
    try { json = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
    return { status: response.status, json };
  } catch (error) {
    return { status: 0, json: { error: error instanceof Error ? error.message : String(error) } };
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitSettled(config: LiveConfig, app: string, limitMs: number) {
  const started = Date.now();
  while (Date.now() - started < limitMs) {
    await sleep(3000);
    const { json } = await call(`${config.base}/api/appstore/apps/${app}/status`);
    const op = json.operation ?? {};
    if (['running', 'installing', 'pending', 'queued'].includes(op.state)) continue;
    const install = json.install ?? {};
    return { status: install.status as string | undefined, version: install.version as string | null | undefined, error: String(install.lastError?.message ?? '').slice(0, 260) };
  }
  return { status: 'timeout', version: null, error: '' };
}

async function probeInstalledApp(config: LiveConfig, app: string): Promise<AppRow['mcp']> {
  const current = path.join(config.dataDir, 'appstore', app, 'current');
  const manifestFile = path.join(current, 'cortex-app.json');
  if (!fs.existsSync(manifestFile)) return 'no-manifest';
  const declaration = readMcpDeclaration(JSON.parse(fs.readFileSync(manifestFile, 'utf8')));
  if (declaration.servers.length === 0) return declaration.declaredNone ? 'none-declared' : 'none-undeclared';
  const rows: ServerRow[] = [];
  for (const server of declaration.servers) {
    const script = path.join(current, server.args[0] ?? '');
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      CORTEX_APP_ID: app,
      CORTEX_APP_CURRENT_DIR: current,
      CORTEX_APP_DATA_DIR: path.join(config.dataDir, 'appstore', app, 'data'),
      CORTEX_PERMISSION_MODE: 'default',
      CORTEX_ENGINE_KIND: 'codex',
    };
    const result = await probeMcp(processTransport(config.node, script, current, env));
    const comparison = result.status === 'ok'
      ? compareExpectedTools(result.tools, server.expectedTools ?? declaration.expectedTools)
      : null;
    const mismatch = comparison && (comparison.missing.length > 0 || comparison.unexpected.length > 0);
    rows.push({
      server: server.name,
      activation: server.activation,
      status: mismatch ? 'expected-mismatch' : result.status,
      tools: result.tools.length,
      sample: result.tools.slice(0, 4),
      detail: mismatch
        ? `missing=[${comparison!.missing.join(',')}] unexpected=[${comparison!.unexpected.join(',')}]`
        : result.detail,
    });
  }
  return rows;
}

function mcpOk(row: AppRow, config: LiveConfig): boolean {
  if (row.mcp === undefined || row.mcp === 'none-declared') return true;
  if (row.mcp === 'none-undeclared') return !config.requireNoneDeclaration;
  if (row.mcp === 'no-manifest') return false;
  return row.mcp.every((server) => server.status === 'ok');
}

async function runApp(config: LiveConfig, app: string): Promise<AppRow> {
  const started = Date.now();
  const row: AppRow = { app, ok: false };
  try {
    const installed = await call(`${config.base}/api/appstore/apps/${app}/install`, { action: 'install' });
    if (installed.status >= 400 || installed.status === 0) {
      row.install = 'REJECTED';
      row.error = `${installed.status} ${JSON.stringify(installed.json).slice(0, 200)}`;
    } else {
      const settled = await waitSettled(config, app, config.installTimeoutMs);
      row.install = settled.status;
      row.version = settled.version;
      row.error = settled.error || undefined;
      if (settled.status === 'installed') row.mcp = await probeInstalledApp(config, app);
    }
  } finally {
    const removed = await call(`${config.base}/api/appstore/apps/${app}/install`, { action: 'uninstall' });
    if (removed.status >= 400 || removed.status === 0) {
      row.uninstall = `REJECTED ${removed.status}`;
    } else {
      const settled = await waitSettled(config, app, 240_000);
      row.uninstall = settled.status;
    }
  }
  row.secs = Math.round((Date.now() - started) / 1000);
  row.ok = row.install === 'installed' && mcpOk(row, config) && row.uninstall === 'absent';
  return row;
}

function listRegistryIds(file: string): string[] {
  const registry = JSON.parse(fs.readFileSync(file, 'utf8'));
  return (registry.packages as Array<{ id: string }>).map((entry) => entry.id).sort();
}

function formatTable(rows: AppRow[]): string {
  const lines = ['app | install | mcp | uninstall | ok', '--- | --- | --- | --- | ---'];
  for (const row of rows) {
    const mcp = row.skipped
      ? `skipped: ${row.skipped}`
      : Array.isArray(row.mcp)
        ? row.mcp.map((server) => `${server.server}:${server.status}(${server.tools})`).join(' ')
        : row.mcp ?? '-';
    lines.push(`${row.app} | ${row.skipped ? '-' : `${row.install ?? '?'}${row.version ? ` ${row.version}` : ''}`} | ${mcp} | ${row.uninstall ?? '-'} | ${row.skipped ? '-' : row.ok ? 'PASS' : 'FAIL'}`);
  }
  return lines.join('\n');
}

export function parseFlags(argv: readonly string[]) {
  const flags = { apps: null as string[] | null, skipHeavy: false, concurrency: 1, jsonOut: null as string | null, requireNoneDeclaration: false, installTimeoutSec: 900 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--skip-heavy') flags.skipHeavy = true;
    else if (arg === '--require-none-declaration') flags.requireNoneDeclaration = true;
    else if (arg === '--apps') flags.apps = (argv[++i] ?? '').split(',').map((id) => id.trim()).filter(Boolean);
    else if (arg === '--concurrency') flags.concurrency = Math.max(1, Number(argv[++i]) || 1);
    else if (arg === '--json-out') flags.jsonOut = argv[++i] ?? null;
    else if (arg === '--install-timeout-sec') flags.installTimeoutSec = Number(argv[++i]) || 900;
  }
  return flags;
}

async function runLive(): Promise<void> {
  const flags = parseFlags(process.argv.slice(2));
  const base = process.env.CORTEX_E2E_BASE_URL!.replace(/\/$/, '');
  const dataDir = process.env.CORTEX_E2E_DATA_DIR;
  if (!dataDir) throw new Error('CORTEX_E2E_DATA_DIR is required in live mode (the Cortex data dir that holds appstore/<id>/current).');
  const config: LiveConfig = {
    base,
    dataDir,
    node: process.env.CORTEX_E2E_NODE || 'node',
    installTimeoutMs: flags.installTimeoutSec * 1000,
    requireNoneDeclaration: flags.requireNoneDeclaration,
  };
  const registryFile = process.env.CORTEX_E2E_REGISTRY_FILE || path.join(dataDir, 'appstore-registry', 'registry.json');
  const ids = flags.apps ?? (fs.existsSync(registryFile) ? listRegistryIds(registryFile) : []);
  if (ids.length === 0) throw new Error(`No apps to probe: pass --apps a,b or provide a registry cache at ${registryFile}.`);

  const rows: AppRow[] = new Array(ids.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const index = next++;
      if (index >= ids.length) return;
      const id = ids[index];
      const skipped = skipReason(id, { skipHeavy: flags.skipHeavy });
      rows[index] = skipped ? { app: id, skipped, ok: true } : await runApp(config, id);
      console.error(`[${index + 1}/${ids.length}] ${id}: ${rows[index].skipped ? `skipped (${rows[index].skipped})` : rows[index].ok ? 'PASS' : 'FAIL'}`);
    }
  };
  await Promise.all(Array.from({ length: flags.concurrency }, worker));

  console.log(formatTable(rows));
  const json = JSON.stringify({ base, generatedAt: new Date().toISOString(), apps: rows }, null, 2);
  console.log(json);
  if (flags.jsonOut) fs.writeFileSync(flags.jsonOut, `${json}\n`);
  if (rows.some((row) => !row.ok)) process.exitCode = 1;
}

// ---------------------------------------------------------------------------
// Fixture self-test (no network)
// ---------------------------------------------------------------------------

/** An in-process MCP server. `strict` mimics the SDK-less servers that reject `_meta`. */
function fakeServer(options: { strict: boolean; tools: string[]; silent?: boolean }): McpTransport {
  const listeners: Array<(message: Record<string, any>) => void> = [];
  const reply = (message: Record<string, unknown>) => queueMicrotask(() => { for (const listener of listeners) listener(message); });
  return {
    onMessage: (listener) => { listeners.push(listener); },
    close: () => { /* nothing to stop */ },
    stderr: () => '',
    send: (message) => {
      if (options.silent) return;
      if (message.method === 'initialize') {
        reply({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } });
      } else if (message.method === 'tools/list') {
        const params = (message.params ?? {}) as Record<string, unknown>;
        const unknown = Object.keys(params).filter((key) => key !== 'cursor');
        if (options.strict && unknown.length > 0) {
          reply({ jsonrpc: '2.0', id: message.id, error: { code: -32602, message: `Invalid params: unexpected ${unknown.join(',')}` } });
        } else {
          reply({ jsonrpc: '2.0', id: message.id, result: { tools: options.tools.map((name) => ({ name, inputSchema: { type: 'object' } })) } });
        }
      }
    },
  };
}

async function selfTest(): Promise<void> {
  const good = await probeMcp(fakeServer({ strict: false, tools: ['a', 'b'] }), 1000);
  assert.deepEqual(good, { status: 'ok', tools: ['a', 'b'] });

  const bad = await probeMcp(fakeServer({ strict: true, tools: ['a', 'b'] }), 1000);
  assert.equal(bad.status, 'meta-rejected', 'a server rejecting _meta with -32602 must be flagged');
  assert.equal(bad.errorCode, -32602);

  const silent = await probeMcp(fakeServer({ strict: false, tools: [], silent: true }), 50);
  assert.equal(silent.status, 'no-response');

  assert.deepEqual(compareExpectedTools(['a', 'b'], ['a', 'b']), { missing: [], unexpected: [] });
  assert.deepEqual(compareExpectedTools(['a', 'x'], ['a', 'b']), { missing: ['b'], unexpected: ['x'] });
  assert.equal(compareExpectedTools(['a'], null), null);

  const none = readMcpDeclaration({ surfaces: { mcp: [] }, mcp: 'none' });
  assert.equal(none.declaredNone, true);
  assert.equal(readMcpDeclaration({ surfaces: { mcp: [] } }).declaredNone, false);
  const withTools = readMcpDeclaration({ surfaces: { mcp: [{ name: 's', args: ['mcp/server.mjs'], activation: 'installed' }] }, mcp: { expectedTools: ['t'] } });
  assert.deepEqual(withTools.expectedTools, ['t']);
  assert.equal(withTools.servers[0].args[0], 'mcp/server.mjs');

  assert.equal(skipReason('w3i-chat', { skipHeavy: false }), 'w3i app');
  assert.equal(skipReason('ai-trader', { skipHeavy: false }), 'ai-trader app');
  assert.equal(skipReason('voicebox', { skipHeavy: false }), null);
  assert.equal(skipReason('voicebox', { skipHeavy: true }), 'heavy app (--skip-heavy)');
  assert.deepEqual(parseFlags(['--apps', 'a,b', '--skip-heavy', '--concurrency', '3']), {
    apps: ['a', 'b'], skipHeavy: true, concurrency: 3, jsonOut: null, requireNoneDeclaration: false, installTimeoutSec: 900,
  });

  // The real process transport: a child that echoes a valid handshake, answering
  // after a delay, to prove stdin stays open until the id=2 response.
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'cx-registry-mcp-'));
  try {
    const script = path.join(dir, 'server.mjs');
    fs.writeFileSync(script, `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
let pending = 0;
rl.on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'f', version: '1' } } }) + '\\n');
  if (m.method === 'tools/list') { pending++; setTimeout(() => { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'late' }] } }) + '\\n'); }, 300); }
});
rl.on('close', () => { if (pending === 0) process.exit(0); });
`);
    const result = await probeMcp(processTransport(process.execPath, script, dir, { ...process.env }), 10_000);
    assert.deepEqual(result, { status: 'ok', tools: ['late'] }, 'a slow server must still be heard (stdin kept open)');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('verify:appstore-registry-mcp fixture self-test OK');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  (async () => {
    await selfTest();
    if (process.env.CORTEX_E2E_BASE_URL) await runLive();
  })().catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error);
    process.exitCode = 1;
  });
}
