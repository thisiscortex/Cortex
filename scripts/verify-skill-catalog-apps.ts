import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Real package-only installs for the two read-only skill catalogs.
 *
 * This deliberately runs production preflight/adapter/MCP bindings. The only
 * external input is the already-reviewed local package checkout; package-only
 * means no source clone, package manager, or artifact download can occur.
 */

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PACKAGE_ROOT = path.resolve(REPO_ROOT, '..');
const tempBase = process.platform === 'win32' ? os.tmpdir() : '/tmp';
const root = fs.mkdtempSync(path.join(tempBase, 'cortex-skill-catalogs-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'checkout');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });
fs.mkdirSync(process.env.CORTEX_DATA_DIR, { recursive: true });

interface AppExpectation {
  id: 'anthropic-skills' | 'mattpocock-skills';
  packageDir: string;
  included: number;
  experimental: number;
  excluded: number;
  search: string;
  expectedSkill: string;
  resourceSkill: string;
  resourcePath: string;
  resourceNeedle: RegExp;
}

const apps: AppExpectation[] = [
  {
    id: 'anthropic-skills',
    packageDir: process.env.CORTEX_APP_SOURCE_ANTHROPIC_SKILLS
      ?? path.join(PACKAGE_ROOT, 'cortex-app-anthropic-skills'),
    included: 14,
    experimental: 0,
    excluded: 5,
    search: 'frontend design',
    expectedSkill: 'frontend-design',
    resourceSkill: 'mcp-builder',
    resourcePath: 'reference/mcp_best_practices.md',
    resourceNeedle: /MCP Server Best Practices/,
  },
  {
    id: 'mattpocock-skills',
    packageDir: process.env.CORTEX_APP_SOURCE_MATTPOCOCK_SKILLS
      ?? path.join(PACKAGE_ROOT, 'cortex-app-mattpocock-skills'),
    included: 37,
    experimental: 12,
    excluded: 0,
    search: 'diagnose bugs',
    expectedSkill: 'diagnosing-bugs',
    resourceSkill: 'diagnosing-bugs',
    resourcePath: 'scripts/hitl-loop.template.sh',
    resourceNeedle: /human|HITL/i,
  },
];

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

interface ToolResult {
  content?: Array<{ type?: string; text?: string }>;
  structuredContent?: Record<string, any>;
  isError?: boolean;
}

async function openMcpSession(spec: { nodeBin: string; serverPath: string; env: Record<string, string> }) {
  const { spawn } = await import('node:child_process');
  const child = spawn(spec.nodeBin, [spec.serverPath], {
    env: { ...process.env, ...spec.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let nextId = 1;
  let stdout = '';
  let stderr = '';
  const pending = new Map<number, {
    resolve: (value: Record<string, any>) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();

  const rejectAll = (error: Error) => {
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    pending.clear();
  };
  child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
  child.on('error', rejectAll);
  child.on('exit', (code, signal) => {
    if (pending.size) rejectAll(new Error(`MCP exited (${code}/${signal}): ${stderr.slice(0, 400)}`));
  });
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString();
    const lines = stdout.split('\n');
    stdout = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const message = JSON.parse(line) as { id?: number; result?: Record<string, any>; error?: { message?: string } };
      if (typeof message.id !== 'number') continue;
      const waiter = pending.get(message.id);
      if (!waiter) continue;
      pending.delete(message.id);
      clearTimeout(waiter.timer);
      if (message.error) waiter.reject(new Error(message.error.message ?? 'MCP error'));
      else waiter.resolve(message.result ?? {});
    }
  });

  const request = (method: string, params: unknown): Promise<Record<string, any>> => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP timeout for ${method}: ${stderr.slice(0, 400)}`));
      }, 10_000);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  };

  await request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'verify-skill-catalog-apps', version: '0.1.0' },
  });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

  return {
    listTools: async (): Promise<string[]> => {
      const result = await request('tools/list', {});
      return (result.tools ?? []).map((tool: { name: string }) => tool.name);
    },
    call: async (name: string, args: Record<string, unknown>): Promise<ToolResult> =>
      await request('tools/call', { name, arguments: args }) as ToolResult,
    close: () => child.kill(),
  };
}

async function main() {
  const { readCortexAppManifest } = await import('../lib/appstore/manifest');
  const { installApp, uninstallApp } = await import('../lib/appstore/engine');
  const { getEngineBindings } = await import('../lib/appstore/engine/bindings');
  const { installedAppMcpSpecs } = await import('../lib/appstore/engine/mcp');
  const { appPaths } = await import('../lib/appstore/paths');
  const { readAppInstallState } = await import('../lib/appstore/state');
  const { listCortexSkills } = await import('../lib/cortex-skills/registry');
  const { GET: getSkills } = await import('../app/api/skills/route');

  for (const expected of apps) {
    console.log(expected.id);
    const manifest = readCortexAppManifest(path.join(expected.packageDir, 'cortex-app.json'));
    assert(manifest, `${expected.id}: manifest is missing`);
    assert(manifest.id === expected.id, `${expected.id}: manifest identity differs`);
    assert(manifest.install.strategy === 'package-only', `${expected.id}: must use package-only`);
    assert(manifest.install.sources.length === 0, `${expected.id}: package-only must fetch no sources`);
    assert(manifest.surfaces.mcp.length === 1, `${expected.id}: expected one catalog MCP`);
    assert(manifest.surfaces.skills.length === 1, `${expected.id}: expected one router guide`);

    const state = await installApp({
      manifest,
      packageDir: expected.packageDir,
      provenance: { trust: 'local-checkout' },
      bindings: getEngineBindings(),
    });
    assert(state.status === 'installed' && state.strategy === 'package-only', `${expected.id}: install failed`);
    assert(readAppInstallState(expected.id).status === 'installed', `${expected.id}: state not persisted`);

    const paths = appPaths(expected.id);
    assert(fs.existsSync(path.join(paths.current, 'catalog', 'catalog.json')), `${expected.id}: catalog not staged`);
    const router = listCortexSkills().find((skill) => skill.app === expected.id);
    assert(router?.name === expected.id, `${expected.id}: router guide not registered`);

    const pickerResponse = await getSkills(new Request(`http://127.0.0.1:3101/api/skills?provider=codex`));
    const picker = await pickerResponse.json() as { skills?: Array<{ name: string; source: string }> };
    assert(
      picker.skills?.some((skill) => skill.name === expected.id && skill.source === 'app'),
      `${expected.id}: router guide missing from slash picker`,
    );

    const spec = installedAppMcpSpecs().find((candidate) => candidate.name === expected.id);
    assert(spec, `${expected.id}: MCP spawn spec not registered`);
    const session = await openMcpSession(spec);
    try {
      assert(
        (await session.listTools()).join('|') === 'search_skills|load_skill|read_resource|catalog_status',
        `${expected.id}: unexpected MCP tool surface`,
      );
      const status = await session.call('catalog_status', {});
      assert(status.structuredContent?.included === expected.included, `${expected.id}: included count differs`);
      assert(status.structuredContent?.experimental === expected.experimental, `${expected.id}: experimental count differs`);
      assert(status.structuredContent?.excluded?.length === expected.excluded, `${expected.id}: excluded count differs`);

      const search = await session.call('search_skills', { query: expected.search });
      assert(
        search.structuredContent?.skills?.some((skill: { name: string }) => skill.name === expected.expectedSkill),
        `${expected.id}: search did not find ${expected.expectedSkill}`,
      );
      const loaded = await session.call('load_skill', { name: expected.expectedSkill });
      assert(
        String(loaded.content?.[0]?.text ?? '').includes(`name: ${expected.expectedSkill}`),
        `${expected.id}: load did not return exact skill instructions`,
      );
      assert(!('instructions' in (loaded.structuredContent ?? {})), `${expected.id}: instructions are duplicated in structured content`);
      const resource = await session.call('read_resource', {
        skill: expected.resourceSkill,
        path: expected.resourcePath,
        limit: 4096,
      });
      assert(expected.resourceNeedle.test(String(resource.content?.[0]?.text ?? '')), `${expected.id}: resource read failed`);
      const traversal = await session.call('read_resource', {
        skill: expected.resourceSkill,
        path: '../SKILL.md',
      });
      assert(traversal.isError === true, `${expected.id}: traversal was not rejected`);
    } finally {
      session.close();
    }

    await uninstallApp(manifest, getEngineBindings());
    assert(!fs.existsSync(paths.root), `${expected.id}: app root survives uninstall`);
    assert(!installedAppMcpSpecs().some((candidate) => candidate.name === expected.id), `${expected.id}: MCP survives uninstall`);
    assert(!listCortexSkills().some((skill) => skill.app === expected.id), `${expected.id}: guide survives uninstall`);
    console.log(`  ok ${expected.included} skills, router, MCP, resource read, traversal gate, uninstall`);
  }

  console.log('verify:skill-catalog-apps OK');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
