import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-muse-pool-'));
process.env.CORTEX_PROJECT_DIR = stateRoot;
process.env.MUSE_BIN = path.join(stateRoot, 'fake-muse');
process.env.MUSE_POOL_LOG = path.join(stateRoot, 'host.jsonl');
process.env.XDG_CONFIG_HOME = path.join(stateRoot, 'config');
process.env.ELECTRON_APP_APPROVAL_TOKEN = 'fixture-host-only-token';
const originalSetTimeout = globalThis.setTimeout;
let idleTimer: { callback: () => void; handle: ReturnType<typeof setTimeout> } | undefined;
globalThis.setTimeout = ((callback: (...args: any[]) => void, ms?: number, ...args: any[]) => {
  const handle = originalSetTimeout(callback, ms, ...args);
  if (ms === 5 * 60 * 1000) idleTimer = { callback: () => callback(...args), handle };
  return handle;
}) as typeof setTimeout;

fs.writeFileSync(process.env.MUSE_BIN, `#!/usr/bin/env node
const fs = require('node:fs');
const readline = require('node:readline');
const log = value => fs.appendFileSync(process.env.MUSE_POOL_LOG, JSON.stringify(value) + '\\n');
const args = process.argv.slice(2);
const catalogReady = process.env.MUSE_POOL_LOG + '.catalog-ready';
log({ type: 'spawn', pid: process.pid, cwd: process.cwd(), args, hasAppApprovalToken: !!process.env.ELECTRON_APP_APPROVAL_TOKEN });
const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
const sessions = new Map();
let sequence = 0;
readline.createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line);
  if (!request.method) { log({ type: 'receipt', id: request.id, result: request.result }); return; }
  if (!request.id) return;
  let result = {};
  if (request.method === 'initialize') { if (!request.params.capabilities?.requestedCapabilities?.includes('sessionMcp')) process.exit(23); log({ type: 'sessionMcpRequested' }); }
  if (request.method === 'initialize') result = { serverInfo: { name: 'muse', version: 'fixture' }, schema: { fingerprint: 'fixture', version: 1 } };
  if (request.method === 'model/list') {
    const emptyCatalog = process.env.MUSE_POOL_RECOVERY === '1' && !fs.existsSync(catalogReady);
    result = { source: emptyCatalog ? 'bundledCatalog' : 'providerCatalog', models: emptyCatalog ? [] : [{ providerId: 'meta', modelId: 'muse-spark-1.3' }] };
  }
  if (request.method === 'session/start') {
    if (process.env.MUSE_POOL_RECOVERY === '1' && args.includes('--no-session-log')) fs.writeFileSync(catalogReady, 'ready');
    const sessionId = '01a0e613-e308-7dd2-8d19-' + String(++sequence).padStart(12, '0');
    const session = { sessionId, workspaceRoot: request.params.workspaceRoot, modelId: 'muse-spark-1.3' };
    sessions.set(sessionId, session);
    result = { session, viewCursor: '' };
  }
  if (request.method === 'session/resume' || request.method === 'session/read') result = { session: sessions.get(request.params.sessionId) };
  if (request.method === 'turn/start') {
    const sessionId = request.params.sessionId;
    result = { commandId: request.params.commandId, status: 'accepted', disposition: 'started', turnId: sessionId };
    setTimeout(() => {
      send({ jsonrpc: '2.0', id: Number(sessionId.slice(-12)), method: 'approval/request', params: { sessionId } });
      send({ jsonrpc: '2.0', method: 'turn/completed', params: { sessionId, turnId: sessionId, terminal: 'completed' } });
    }, 10);
  }
  send({ jsonrpc: '2.0', id: request.id, result });
});
`, { mode: 0o755 });

const rows = (): any[] => fs.existsSync(process.env.MUSE_POOL_LOG!)
  ? fs.readFileSync(process.env.MUSE_POOL_LOG!, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
const spawns = () => rows().filter((row) => row.type === 'spawn');
const { withWarmMuseHostLease } = await import('../lib/meta-model-api/muse-code-pool');
const { museCodeStatus, withMuseCodeHost, observedSubscriptionUsage, closeMuseCodeHosts } = await import('../lib/meta-model-api/muse-code-host');
const { createMuseTurnLifecycle } = await import('../lib/meta-model-api/muse-code-turn-lifecycle');
try {
  assert.equal(await withWarmMuseHostLease(process.env.MUSE_BIN, async () => 'unexpected'), null);
  assert.equal(await observedSubscriptionUsage(), null);
  assert.equal(spawns().length, 0, 'quota polling never starts a cold host');
  assert.equal((await museCodeStatus()).connected, true);
  assert.equal(spawns().length, 1);
  assert.equal(spawns()[0].hasAppApprovalToken, false, 'Muse shell/MCP children must not inherit App Store approval or lifecycle authority');
  assert.equal(fs.realpathSync(spawns()[0].cwd), fs.realpathSync(os.tmpdir()));
  const roots = ['a', 'b'].map((name) => path.join(stateRoot, name));
  roots.forEach((root) => fs.mkdirSync(root));
  const deliveries: string[][] = [[], []];
  const requests: string[][] = [[], []];
  const sessionIds = await Promise.all(roots.map((cwd, index) => withMuseCodeHost(cwd, async (host) => {
    const { session } = await host.connection.command('session/start', { workspaceRoot: cwd, providerId: 'meta' }) as { session: { sessionId: string; workspaceRoot: string } };
    assert.equal(session.workspaceRoot, cwd);
    let finish!: () => void;
    const done = new Promise<void>((resolve) => { finish = resolve; });
    const listener = {
      onNotification(notification: any) { deliveries[index].push(notification.params.sessionId); finish(); },
      async onServerRequest(request: any) { requests[index].push(request.params.sessionId); return { presented: true }; },
    };
    const unlisten = host.listen(session.sessionId, listener);
    try {
      assert.throws(() => host.listen(session.sessionId, listener), (error: any) => error.code === 'muse_session_busy');
      await host.connection.command('turn/start', { sessionId: session.sessionId, input: [{ type: 'text', text: 'fixture' }] });
      await done;
      const resumed = await host.connection.command('session/resume', { sessionId: session.sessionId, excludeItems: true }) as { session: { workspaceRoot: string } };
      assert.equal(resumed.session.workspaceRoot, cwd, 'session workspace does not inherit host cwd');
      return session.sessionId;
    } finally { unlisten(); }
  })));
  assert.equal(spawns().length, 1, 'status pre-warms the same host used concurrently by both workspaces');
  sessionIds.forEach((id, index) => {
    assert.deepEqual(deliveries[index], [id], 'notifications stay with the owning session');
    assert.deepEqual(requests[index], [id], 'server requests stay with the owning session');
  });

  const timerAfterTurn = idleTimer;
  assert(timerAfterTurn);
  await observedSubscriptionUsage();
  await observedSubscriptionUsage();
  assert.equal(idleTimer, timerAfterTurn, 'quota polling must not extend the five-minute idle lifetime');
  let releaseRead!: () => void;
  let readStarted!: () => void;
  let retiringExited!: Promise<unknown>;
  const started = new Promise<void>((resolve) => { readStarted = resolve; });
  const reading = withWarmMuseHostLease(process.env.MUSE_BIN, async (host) => {
    retiringExited = host.exited;
    readStarted();
    await new Promise<void>((resolve) => { releaseRead = resolve; });
  });
  await started;
  clearTimeout(timerAfterTurn.handle);
  timerAfterTurn.callback();
  assert.equal(await withWarmMuseHostLease(process.env.MUSE_BIN, async () => 'unexpected'), null,
    'expired hosts reject further quota leases while an existing read finishes');
  releaseRead();
  await reading;
  await retiringExited;
  await observedSubscriptionUsage();
  assert.equal(spawns().length, 1, 'quota polling must not respawn an expired host');

  assert.equal((await museCodeStatus()).connected, true);
  assert.equal(spawns().length, 2, 'an active status check can pre-warm a replacement');
  let exited!: Promise<unknown>;
  await withMuseCodeHost(roots[0], async (host) => { exited = host.exited; });
  process.kill(spawns()[1].pid, 'SIGTERM');
  await exited;
  await observedSubscriptionUsage();
  assert.equal(spawns().length, 2, 'quota polling must not respawn a dead host');

  // A foreground timeout must leave the uncertain turn's exact host and
  // listener alive. Even an account close drains it instead of killing it.
  let cleanupDone!: () => void;
  const cleaned = new Promise<void>((resolve) => { cleanupDone = resolve; });
  let deferredExited!: Promise<unknown>;
  let emitTerminal!: () => void;
  let deferredSession = '';
  await withMuseCodeHost(roots[0], async (host) => {
    deferredExited = host.exited;
    const started = await host.connection.command('session/start', { workspaceRoot: roots[0] }) as { session: { sessionId: string } };
    deferredSession = started.session.sessionId;
    const lifecycle = createMuseTurnLifecycle(host);
    emitTerminal = lifecycle.terminalObserved;
    const unlisten = host.listen(deferredSession, { onNotification() {}, async onServerRequest() { return {}; } });
    assert.equal(await lifecycle.waitSettled(1), false, 'a deadline is not terminal proof');
    lifecycle.deferCleanup(() => { unlisten(); cleanupDone(); });
  });
  await withMuseCodeHost(roots[1], async (host) => {
    assert.throws(() => host.listen(deferredSession, { onNotification() {}, async onServerRequest() { return {}; } }),
      (error: any) => error.code === 'muse_session_busy', 'foreground completion must not free an uncertain session');
    const catalog = await host.connection.request('model/list', {});
    assert(Array.isArray(catalog.models) && catalog.models.length, 'other workspaces may continue on the same shared host');
  });
  assert.equal(spawns().length, 3);
  await closeMuseCodeHosts();
  assert.doesNotThrow(() => process.kill(spawns()[2].pid, 0), 'retirement waits for the retained session to settle');
  emitTerminal();
  await cleaned;
  await deferredExited;
  await withMuseCodeHost(roots[0], async () => {});
  const beforeConfigChange = spawns().length;
  const museSettings = path.join(process.env.XDG_CONFIG_HOME!, 'muse', 'settings.json');
  fs.mkdirSync(path.dirname(museSettings), { recursive: true });
  fs.writeFileSync(museSettings, JSON.stringify({ mcpServers: { fixture: { command: 'fixture', type: 'stdio' } } }));
  await withMuseCodeHost(roots[0], async () => {});
  assert.equal(spawns().length, beforeConfigChange + 1, 'native MCP registration recycles the warm host before the next foreground session');
  await withMuseCodeHost(roots[1], async () => {});
  assert.equal(spawns().length, beforeConfigChange + 1, 'unchanged MCP settings keep the replacement warm');
  await closeMuseCodeHosts();
  process.env.MUSE_POOL_RECOVERY = '1';
  const beforeRecovery = spawns().length;
  assert.equal((await museCodeStatus()).connected, true, 'an empty post-login catalog self-recovers without another sign-in');
  const recoverySpawns = spawns().slice(beforeRecovery);
  assert.equal(recoverySpawns.length, 3, 'recovery replaces the stale host with one ephemeral bootstrap and one fresh pooled host');
  assert(recoverySpawns.some((spawn) => spawn.args.includes('--no-session-log') && spawn.args.includes('--model')),
    'catalog bootstrap must not persist a session or run without an explicit reviewed model');
  console.log('Muse shared host: prewarm, concurrent routing, workspace isolation and idle quota lifecycle OK');
} finally {
  globalThis.setTimeout = originalSetTimeout;
  await closeMuseCodeHosts();
  fs.rmSync(stateRoot, { recursive: true, force: true });
}
