// Verifier for the mini_app_* chat tools, end to end and hermetic: the real
// cortex MCP server (stdio) calls the real API route over loopback, which asks
// the real approval registry and drives the real Electron agent bridge over a
// stand-in desktop server. Electron's handlers are fakes that record calls.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const require = createRequire(import.meta.url);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-mini-app-mcp-'));
process.env.HOME = path.join(root, 'home');
process.env.CORTEX_INSTALLED_APPS_DIR = path.join(root, 'installed');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'project');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_BUILDER_STATE_DIR = path.join(root, 'builder');
const DESKTOP_TOKEN = 'd'.repeat(64);
const appDir = path.join(root, 'home', 'tally');
const entry = path.join(appDir, 'index.html');
fs.mkdirSync(appDir, { recursive: true });
fs.writeFileSync(entry, '<!doctype html><title>Tally</title>');

async function listen(handler: http.RequestListener): Promise<{ server: http.Server; origin: string }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, origin: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
}

const body = async (req: http.IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
};

async function main() {
  const { writeInstalledAppsIndexForTest } = await import('../lib/installed-apps/store');
  const now = new Date().toISOString();
  const hash = 'a'.repeat(64);
  const record = { id: '0a1b2c3d-1111-4222-8333-444455556666', title: 'Tally', snapshotHash: hash, grant: { level: 1, hash }, source: { path: entry, provider: 'codex', slug: 's', sessionId: 'x' }, installedAt: now, updatedAt: now };
  writeInstalledAppsIndexForTest({ version: 1, apps: [record] } as never);

  // ── Desktop: the real agent bridge over fake handlers ──
  const calls: { channel: string; input: unknown }[] = [];
  const events: { type: string; entry: string | null }[] = [];
  let uninstallAnswer: Record<string, unknown> = { cancelled: true };
  const { createInstalledAppAgentBridge } = require('../electron/installed-app-agent.js');
  const bridge = createInstalledAppAgentBridge({
    ipcMain: { handle: () => undefined },
    getMainWindow: () => ({ isDestroyed: () => false, isMinimized: () => false, restore() {}, show() {}, focus() {}, webContents: { send: (_c: string, event: never) => events.push(event) } }),
  });
  const answers: Record<string, () => unknown> = {
    'installed-apps:open': () => ({ open: true }),
    'installed-apps:update': () => ({ app: { id: '0a1b2c3d-1111-4222-8333-444455556666' } }),
    'installed-apps:uninstall': () => uninstallAnswer,
    'installed-apps:install': () => ({ app: { id: '9f8e7d6c-aaaa-4bbb-8ccc-ddddeeeeffff' }, cancelled: false }),
    'installed-apps:removal-plan': () => ({ folder: appDir, entry, removesFolder: false }),
    'installed-apps:delete-app': () => ({ plan: { folder: appDir } }),
    'installed-apps:inspect': () => ({}),
  };
  for (const [channel, answer] of Object.entries(answers)) {
    bridge.ipc.handle(channel, (event: unknown, input: unknown) => {
      assert.ok(bridge.isAgentEvent(event));
      calls.push({ channel, input });
      return answer();
    });
  }
  await assert.rejects(bridge.action('installed-apps:inspect', {}), /not available/, 'only allowlisted channels');

  const desktop = await listen(async (req, res) => {
    const send = (status: number, value: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (req.headers['x-cortex-appstore-token'] !== DESKTOP_TOKEN) return send(403, { error: 'Forbidden' });
    const request = JSON.parse(await body(req));
    try { send(200, await bridge.action(request.operation, request.input)); }
    catch (error) { send((error as { status?: number }).status ?? 500, { error: (error as Error).message, code: (error as { code?: string }).code }); }
  });
  process.env.ELECTRON_INTERNAL_BROWSER_URL = `${desktop.origin}/api/internal-browser`;
  process.env.ELECTRON_APP_APPROVAL_TOKEN = DESKTOP_TOKEN;

  // ── Cortex: the real route, with a live turn ──
  const { POST } = await import('../app/api/mini-apps/agent/route');
  const { registerActiveTurn } = await import('../lib/turn-control-registry');
  const { registerApprovalTurn, resolveApprovalUiDecision } = await import('../lib/approval-registry');
  const { mintInternalBrowserCapability } = await import('../lib/internal-browser-capability');
  let origin = '';
  const cortex = await listen(async (req, res) => {
    const response = await POST(new Request(`${origin}${req.url}`, { method: 'POST', headers: req.headers as Record<string, string>, body: await body(req) }));
    res.writeHead(response.status, { 'content-type': 'application/json' });
    res.end(await response.text());
  });
  origin = cortex.origin;

  const cards: { id: string; title: string; reason: string }[] = [];
  let decision: 'allow' | 'deny' = 'deny';
  const turn = (turnId: string, sessionId: string) => {
    registerActiveTurn({ turnId, provider: 'codex', slug: 'my-slug', sessionId });
    registerApprovalTurn({ turnId, sessionId, permissionMode: 'approve-all', send: (event) => {
      const card = event as { type: string; id: string; title: string; reason: string };
      if (card.type !== 'approval') return;
      cards.push(card);
      setTimeout(() => resolveApprovalUiDecision(card.id, decision), 20);
    } });
    return mintInternalBrowserCapability(sessionId, origin);
  };

  function mcp(env: Record<string, string>) {
    const child = spawn('node', [path.join(process.cwd(), 'scripts/cortex-mcp/server.mjs')], {
      env: { NODE_ENV: 'test', PATH: process.env.PATH ?? '', HOME: process.env.HOME!, CORTEX_CAPABILITY_ORIGIN: origin, ...env },
    });
    child.stderr.pipe(process.stderr);
    const waiting = new Map<number, (value: any) => void>();
    readline.createInterface({ input: child.stdout }).on('line', (line) => { const message = JSON.parse(line); waiting.get(message.id)?.(message); });
    let next = 0;
    const call = (method: string, params: unknown = {}) => new Promise<any>((resolve, reject) => {
      const id = ++next;
      const timer = setTimeout(() => reject(new Error(`MCP ${method} timed out`)), 20_000);
      waiting.set(id, (value) => { clearTimeout(timer); resolve(value); });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
    const tool = async (name: string, args: unknown = {}) => {
      const reply = await call('tools/call', { name, arguments: args });
      assert.ok(reply.result, JSON.stringify(reply.error));
      let value: any;
      try { value = JSON.parse(reply.result.content[0].text); } catch { value = { text: reply.result.content[0].text }; }
      return { value, isError: !!reply.result.isError };
    };
    const start = async () => { await call('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'verify', version: '1' } }); };
    return { child, call, tool, start };
  }

  const capability = turn('turn-1', 'session-1');
  const client = mcp({ CORTEX_CAPABILITY: capability, CORTEX_CAPABILITY_SESSION_ID: 'session-1', CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID: 'turn-1' });
  const bare = mcp({});
  const other = mcp({ CORTEX_CAPABILITY: turn('turn-2', 'session-2'), CORTEX_CAPABILITY_SESSION_ID: 'session-2', CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID: 'turn-2' });
  const forged = mcp({ CORTEX_CAPABILITY: 'forged', CORTEX_CAPABILITY_SESSION_ID: 'session-1', CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID: 'turn-1' });
  try {
    await Promise.all([client.start(), bare.start(), other.start(), forged.start()]);
    const names = async (target: typeof client) => ((await target.call('tools/list')).result.tools as { name: string }[]).map((item) => item.name).filter((name) => name.startsWith('mini_app_'));
    assert.equal((await names(client)).length, 11);
    assert.deepEqual(await names(bare), [], 'no mini app tools without a Cortex turn');

    const refused = await forged.tool('mini_app_list');
    assert.equal(refused.isError, true);
    assert.match(JSON.stringify(refused.value), /authorized Cortex turn/, 'a forged capability reads nothing');

    const listed = await client.tool('mini_app_list');
    assert.equal(listed.isError, false, JSON.stringify(listed.value));
    assert.equal(listed.value.apps[0].key, 'app:0a1b2c3d-1111-4222-8333-444455556666');
    assert.equal(listed.value.builder.installed, false);

    const noBuilder = await client.tool('mini_app_create', { template: 'blank', idea: 'notes' });
    assert.match(JSON.stringify(noBuilder.value), /Cortex Builder add-on/);

    const opened = await client.tool('mini_app_manage', { action: 'open', key: 'app:0a1b2c3d-1111-4222-8333-444455556666' });
    assert.equal(opened.value.result.open, true, JSON.stringify(opened.value));
    assert.deepEqual(calls.at(-1), { channel: 'installed-apps:open', input: '0a1b2c3d-1111-4222-8333-444455556666' });
    assert.equal(cards.length, 0, 'opening needs no card');

    const finish = async (value: any) => (await client.tool('mini_app_operation', { operationId: value.operationId, waitMs: 10_000 })).value.operation;

    // Denied, even in approve-all mode: nothing runs.
    const before = calls.length;
    const denied = await finish((await client.tool('mini_app_manage', { action: 'update', key: 'app:0a1b2c3d-1111-4222-8333-444455556666' })).value);
    assert.equal(denied.state, 'failed');
    assert.equal(denied.error.code, 'approval_denied');
    assert.equal(calls.length, before);
    assert.equal(cards.length, 1, 'approve-all never skips the card');

    decision = 'allow';
    const started = (await client.tool('mini_app_manage', { action: 'update', key: 'app:0a1b2c3d-1111-4222-8333-444455556666' })).value;
    const updated = await finish(started);
    assert.equal(updated.state, 'succeeded', JSON.stringify(updated));
    assert.equal(calls.at(-1)?.channel, 'installed-apps:update');
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(events.at(-1)?.type, 'changed', 'the window is told');
    const bracket = events.filter((event) => event.type === 'approval').slice(-2) as unknown as { pending: boolean; sessionId: string }[];
    assert.deepEqual(bracket.map((event) => [event.pending, event.sessionId]), [[true, 'session-1'], [false, 'session-1']], 'the window knows while a card waits');
    const foreign = await other.tool('mini_app_operation', { operationId: started.operationId });
    assert.match(JSON.stringify(foreign.value), /unknown in this chat/);

    // Electron's own dialog confirms uninstall: no second card, and Cancel is reported.
    const cardsBefore = cards.length;
    const kept = await finish((await client.tool('mini_app_manage', { action: 'uninstall', key: 'app:0a1b2c3d-1111-4222-8333-444455556666' })).value);
    assert.equal(kept.error.code, 'not_confirmed');
    assert.equal(cards.length, cardsBefore);
    uninstallAnswer = { cancelled: false };
    assert.equal((await finish((await client.tool('mini_app_manage', { action: 'uninstall', key: 'app:0a1b2c3d-1111-4222-8333-444455556666' })).value)).state, 'succeeded');

    const installed = await finish((await client.tool('mini_app_install', { path: entry })).value);
    assert.equal(installed.state, 'succeeded', JSON.stringify(installed));
    assert.deepEqual(calls.at(-1)?.input, { provider: 'codex', slug: 'my-slug', sessionId: 'session-1', path: entry }, 'identity comes from the turn, not the model');

    const removed = await finish((await client.tool('mini_app_manage', { action: 'delete', key: 'app:0a1b2c3d-1111-4222-8333-444455556666' })).value);
    assert.equal(removed.state, 'succeeded', JSON.stringify(removed));
    assert.match(cards.at(-1)!.reason, new RegExp(appDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(events.some((event) => event.type === 'removed' && event.entry === entry));

    const unknown = await client.tool('mini_app_manage', { action: 'open', key: 'app:nope' });
    assert.match(JSON.stringify(unknown.value), /mini_app_list/);
  } finally {
    for (const target of [client, bare, other, forged]) target.child.kill();
    desktop.server.close();
    cortex.server.close();
  }
  console.log('Mini app MCP verification passed.');
}

main().then(() => { fs.rmSync(root, { recursive: true, force: true }); process.exit(0); }).catch((error) => { console.error(error); process.exit(1); });
