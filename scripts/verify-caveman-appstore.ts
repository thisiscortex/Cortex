import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * A real, end-to-end install of the Caveman App Store app.
 *
 * Deliberately NOT the stubbed harness `verify-appstore-dev-install.ts` uses.
 * That one asserts the route's guards with `run` and `fetchSource` faked, which
 * is the right test for the route and the wrong one for this app: everything
 * that can actually be wrong here happens inside those two bindings — a git pin
 * that does not resolve, a checkout that no longer ships the launcher, an
 * adapter that cannot obtain a signed binary. So this runs the production
 * bindings against a throwaway app root and then asserts what landed on disk.
 *
 * Consequences: it needs network access and it downloads ~27MB the first time.
 *
 *   bun scripts/verify-caveman-appstore.ts
 *   CORTEX_APP_SOURCE_CAVEMAN=/path/to/checkout bun scripts/verify-caveman-appstore.ts
 */

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
// The app repo sits beside this checkout, matching how the other app repos are
// laid out and what `verify-appstore-dev-install.ts` assumes.
const PACKAGE_DIR = process.env.CORTEX_APP_SOURCE_CAVEMAN
  ?? path.resolve(REPO_ROOT, '..', 'cortex-app-caveman');

// The host bridge binds an AF_UNIX socket, capped near 104 bytes on macOS.
// `os.tmpdir()` there is a long randomized /var/folders path that blows it.
const tempBase = process.platform === 'win32' ? os.tmpdir() : '/tmp';
const root = fs.mkdtempSync(path.join(tempBase, 'cortex-caveman-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'checkout');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });
fs.mkdirSync(process.env.CORTEX_DATA_DIR, { recursive: true });

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/** Bytes an install occupies, so the uninstall can be shown to reclaim them. */
function directorySize(dir: string): number {
  let total = 0;
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else if (entry.isFile()) total += fs.statSync(absolute).size;
    }
  };
  try { walk(dir); } catch { return 0; }
  return total;
}

let passed = 0;
function ok(message: string): void {
  passed += 1;
  console.log(`  ok ${message}`);
}

async function main(): Promise<void> {
  assert(
    fs.existsSync(path.join(PACKAGE_DIR, 'cortex-app.json')),
    `No app checkout at ${PACKAGE_DIR}. Set CORTEX_APP_SOURCE_CAVEMAN.`,
  );

  const { readCortexAppManifest, supportsCortexAppApi } = await import('../lib/appstore/manifest');
  const { installApp, uninstallApp } = await import('../lib/appstore/engine');
  const { getEngineBindings } = await import('../lib/appstore/engine/bindings');
  const { appPaths } = await import('../lib/appstore/paths');
  const { readAppInstallState } = await import('../lib/appstore/state');

  // -------------------------------------------------------------------------
  // Manifest
  // -------------------------------------------------------------------------
  console.log('manifest');
  const manifest = readCortexAppManifest(path.join(PACKAGE_DIR, 'cortex-app.json'));
  assert(manifest, 'The app ships no cortex-app.json.');
  assert(manifest.id === 'caveman', `Expected id "caveman", got "${manifest.id}".`);
  assert(supportsCortexAppApi(manifest.cortexApiRange), `This Cortex does not provide ${manifest.cortexApiRange}.`);
  ok('parses and targets an API this build provides');

  // The app is useless without both surfaces, and both are contributed by core
  // generically — so asserting them here is asserting the whole integration.
  assert(
    manifest.surfaces.mcp.some((server) => server.name === 'caveman'),
    'The manifest declares no "caveman" MCP server.',
  );
  assert(manifest.surfaces.skills.length > 0, 'The manifest declares no skills.');
  ok(`declares the MCP server and ${manifest.surfaces.skills.length} skills`);

  // A 40-char SHA, never a branch: a branch would let the tree move under a pin
  // that still looks pinned.
  const [source] = manifest.install.sources;
  assert(source && /^[0-9a-f]{40}$/.test(source.commit), 'The upstream source is not pinned to a full SHA.');
  ok(`pins ${source.repo} at ${source.commit.slice(0, 12)}`);

  // -------------------------------------------------------------------------
  // Install, with the production bindings: a real git fetch, a real adapter.
  // -------------------------------------------------------------------------
  console.log('install');
  const paths = appPaths('caveman');
  let lastPhase = '';
  const state = await installApp({
    manifest,
    packageDir: PACKAGE_DIR,
    provenance: { trust: 'local-checkout' },
    bindings: getEngineBindings(),
    onProgress: ({ phase }) => {
      if (phase && phase !== lastPhase) {
        lastPhase = phase;
        console.log(`     … ${phase}`);
      }
    },
  });
  assert(state.status === 'installed', `Install ended as "${state.status}": ${state.lastError ?? ''}`);
  assert(readAppInstallState('caveman').status === 'installed', 'The install state was not recorded.');
  ok('installs');

  // The pin landed, and it carries what the two surfaces point at. A checkout
  // that resolves but no longer ships the launcher is the failure a bumped pin
  // produces, and it would otherwise only surface as a dead MCP in a session.
  const launcher = path.join(paths.current, 'upstream', 'mcp', 'bin', 'caveman-mcp.mjs');
  assert(fs.existsSync(launcher), `The pinned checkout has no launcher at ${launcher}.`);
  ok('the pinned checkout ships the MCP launcher');

  for (const relative of manifest.surfaces.skills) {
    const file = path.join(paths.current, relative);
    assert(fs.existsSync(file), `The manifest lists ${relative} but the install has no such file.`);
  }
  ok('every declared skill file exists in the install');

  // The adapter's whole reason to exist: the binary is cached BEFORE any
  // session asks for it, and cached inside the app so uninstall reclaims it.
  const binDir = path.join(paths.data, 'caveman', 'bin');
  assert(fs.existsSync(binDir), `The adapter did not pre-warm a binary cache at ${binDir}.`);
  const cached = fs.readdirSync(binDir);
  assert(cached.length > 0, 'The binary cache directory is empty.');
  ok(`the adapter pre-warmed ${cached.join(', ')} into the app's own data dir`);

  // -------------------------------------------------------------------------
  // The surfaces reach a session
  // -------------------------------------------------------------------------
  console.log('surfaces');
  const { installedAppMcpSpecs } = await import('../lib/appstore/engine/mcp');
  const spec = installedAppMcpSpecs().find((entry) => entry.name === 'caveman');
  assert(spec, 'installedAppMcpSpecs() does not offer the caveman server.');
  assert(
    spec.serverPath === path.join(paths.current, 'mcp', 'server.mjs'),
    `The spawn spec points at ${spec.serverPath}.`,
  );
  // Core ignores the manifest's `cmd` and resolves args[0] inside the install;
  // a server path it cannot find is dropped silently, so assert it is there.
  assert(fs.existsSync(spec.serverPath), 'The MCP entry point is missing from the install.');
  ok('every engine is offered the caveman MCP server');

  // The shim derives CAVEMAN_HOME from this. It is not decoration: the Go
  // server opens its recovery store — what makes compression reversible —
  // under CAVEMAN_HOME, and does not create the directory. Pointed at a
  // missing path it dies during the MCP handshake with `open recovery store`,
  // which reaches a session as a server that simply never answers.
  assert(
    spec.env.CORTEX_APP_DATA_DIR === paths.data,
    `The spawn env carries CORTEX_APP_DATA_DIR=${spec.env.CORTEX_APP_DATA_DIR ?? '(nothing)'}, `
    + `so the shim cannot place CAVEMAN_HOME under ${paths.data}.`,
  );
  ok('the spawn env carries the data dir the shim derives CAVEMAN_HOME from');

  const { listCortexSkills, renderCortexSkillBody } = await import('../lib/cortex-skills/registry');
  const skills = listCortexSkills();
  for (const relative of manifest.surfaces.skills) {
    const expected = path.basename(path.dirname(relative));
    const found = skills.find((skill) => skill.name === expected);
    assert(found, `The skill "${expected}" is not contributed to a session.`);
    assert(found.app === 'caveman', `"${expected}" is contributed by "${found.app}", not caveman.`);
  }
  ok(`all ${manifest.surfaces.skills.length} skills reach a session's capability list`);

  // -------------------------------------------------------------------------
  // The server actually speaks MCP. Everything above only proves the wiring.
  // -------------------------------------------------------------------------
  console.log('protocol');
  const session = await openMcpSession(spec);
  try {
    const tools = await session.listTools();
    for (const name of ['caveman_compress', 'caveman_retrieve', 'caveman_stats']) {
      assert(tools.includes(name), `The server does not offer ${name}. Got: ${tools.join(', ') || '(none)'}`);
    }
    ok(`the server offers ${tools.length} tools over stdio`);

    // The claim worth testing. Compression is lossy, so the only thing standing
    // between it and data loss is that every drop comes back byte-exact — if
    // `caveman_retrieve` returns anything but the original, a session that
    // compressed something has lost it.
    //
    // Repetitive log output, not prose: the engine elides repeated structure,
    // so a paragraph of English passes straight through with a null handle and
    // would test nothing. This is also the payload shape the tool is actually
    // for — an agent re-reading logs and diffs is where the tokens go.
    const original = Array.from(
      { length: 40 },
      (_, i) => `2026-09-03T10:${String(i % 60).padStart(2, '0')}:12.345Z INFO  [worker-3] `
        + `handled request id=${1000 + i} path=/api/items status=200 duration_ms=${12 + i}`,
    ).join('\n');
    const compressed = await session.call('caveman_compress', { input: original });
    const handle = findHandle(compressed);
    assert(handle, `caveman_compress returned no recovery handle: ${JSON.stringify(compressed).slice(0, 300)}`);

    const restored = await session.call('caveman_retrieve', { recovery_handle: handle });
    const restoredText = textOf(restored);
    assert(
      restoredText === original,
      'caveman_retrieve did not return the original bytes.\n'
      + `  expected ${original.length} chars, got ${restoredText.length}`,
    );
    ok('compress → retrieve round-trips byte-exact');

    // Incompressible input must pass through, never error: an MCP tool that
    // throws on ordinary input is worse than one that declines to help.
    const passthrough = await session.call('caveman_compress', { input: 'x' });
    assert(
      !passthrough.isError,
      `caveman_compress errored on incompressible input: ${JSON.stringify(passthrough).slice(0, 300)}`,
    );
    ok('incompressible input passes through instead of erroring');
  } finally {
    session.close();
  }

  // -------------------------------------------------------------------------
  // Uninstall reclaims what the install put down
  // -------------------------------------------------------------------------
  console.log('uninstall');
  const skillNames = skills.filter((skill) => skill.app === 'caveman').map((skill) => skill.name);
  const bytesInstalled = directorySize(paths.root);
  await uninstallApp(manifest, getEngineBindings());
  assert(readAppInstallState('caveman').status !== 'installed', 'The app is still marked installed.');
  assert(
    !installedAppMcpSpecs().some((entry) => entry.name === 'caveman'),
    'The MCP server survives uninstall.',
  );
  ok('uninstall withdraws the app and its MCP server');

  // Both surfaces, not just the MCP. The capability index caches guide BODIES
  // for a few seconds, so without an explicit invalidation a turn starting
  // right after an uninstall was still handed the full text of guides whose
  // files had already been deleted. No sleep here on purpose: waiting for the
  // TTL would pass whether or not the invalidation exists.
  const leftover = listCortexSkills().filter((skill) => skill.app === 'caveman');
  assert(leftover.length === 0, `Skills survive uninstall: ${leftover.map((s) => s.name).join(', ')}`);
  for (const name of skillNames) {
    assert(
      renderCortexSkillBody(name, 'http://127.0.0.1:3000') === null,
      `The body of "${name}" is still served after uninstall.`,
    );
  }
  ok('uninstall withdraws all 3 skills, with no wait for a cache TTL');

  // The signed binary is ~27MB. It lives under the app's data dir precisely so
  // that this removes it rather than leaving it in ~/.caveman forever.
  assert(!fs.existsSync(paths.root), `The app root survives at ${paths.root}.`);
  assert(!fs.existsSync(path.join(os.homedir(), '.caveman')), 'The install leaked a ~/.caveman outside the app.');
  ok(`uninstall reclaims ${(bytesInstalled / 1e6).toFixed(0)} MB, the pre-warmed binary included`);

  console.log(`\n${passed} checks passed.`);
}

interface ToolResult {
  content?: Array<{ type?: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/** The text an MCP tool result carries, whichever shape the server used. */
function textOf(result: ToolResult): string {
  return (result.content ?? [])
    .filter((entry) => entry.type === 'text' || typeof entry.text === 'string')
    .map((entry) => entry.text ?? '')
    .join('');
}

/**
 * The recovery handle, wherever the server put it. Servers legitimately answer
 * with structured content, a JSON blob in a text block, or both; hunting for
 * the key beats hardcoding one shape and calling a passing server broken.
 */
function findHandle(result: ToolResult): string | null {
  const fromStructured = result.structuredContent?.recovery_handle;
  if (typeof fromStructured === 'string' && fromStructured) return fromStructured;
  const text = textOf(result);
  try {
    const parsed = JSON.parse(text) as { recovery_handle?: unknown };
    if (typeof parsed.recovery_handle === 'string' && parsed.recovery_handle) return parsed.recovery_handle;
  } catch {
    // Not JSON; fall through to the regex.
  }
  const match = text.match(/"recovery_handle"\s*:\s*"([^"]+)"/);
  return match?.[1] ?? null;
}

/** Just enough MCP over stdio to drive a real server: initialize, list, call. */
async function openMcpSession(spec: { nodeBin: string; serverPath: string; env: Record<string, string> }): Promise<{
  listTools: () => Promise<string[]>;
  call: (name: string, args: Record<string, unknown>) => Promise<ToolResult>;
  close: () => void;
}> {
  const { spawn } = await import('child_process');
  const child = spawn(spec.nodeBin, [spec.serverPath], {
    env: { ...process.env, ...spec.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });

  let nextId = 1;
  const pending = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }>();
  let exited: Error | null = null;

  const failAll = (error: Error): void => {
    exited = error;
    for (const waiter of pending.values()) waiter.reject(error);
    pending.clear();
  };

  child.on('error', (error) => failAll(error));
  child.on('exit', (code, signal) => {
    if (pending.size === 0) return;
    failAll(new Error(
      `The server exited (code ${code}, signal ${signal}) with requests outstanding. `
      + `stderr: ${stderr.trim().slice(0, 400)}`,
    ));
  });

  let buffer = '';
  child.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString();
    // Newline-delimited JSON-RPC; a partial trailing line is kept for the next chunk.
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      let message: { id?: number; result?: Record<string, unknown>; error?: { message?: string } };
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof message.id !== 'number') continue;
      const waiter = pending.get(message.id);
      if (!waiter) continue;
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message ?? 'The server returned an error.'));
      else waiter.resolve(message.result ?? {});
    }
  });

  const request = (method: string, params: unknown): Promise<Record<string, unknown>> => {
    if (exited) return Promise.reject(exited);
    const id = nextId;
    nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`The server did not answer ${method} in 60s. stderr: ${stderr.trim().slice(0, 400)}`));
      }, 60_000);
      pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  };

  await request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'verify-caveman-appstore', version: '0.1.0' },
  });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

  return {
    listTools: async () => {
      const result = await request('tools/list', {}) as { tools?: Array<{ name: string }> };
      return (result.tools ?? []).map((tool) => tool.name);
    },
    call: async (name, args) => await request('tools/call', { name, arguments: args }) as ToolResult,
    close: () => { child.kill(); },
  };
}

main()
  .then(() => {
    fs.rmSync(root, { recursive: true, force: true });
    process.exit(0);
  })
  .catch((error) => {
    console.error(`\nFAILED: ${error instanceof Error ? error.message : error}`);
    console.error(`Leaving ${root} in place for inspection.`);
    process.exit(1);
  });
