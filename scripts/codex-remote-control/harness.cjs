// Runs in Node (the `ws` unix-socket transport is Node's), driven by
// scripts/verify-codex-remote-control.ts with bundled copies of the manager and
// the Codex app-server engine. A fake daemon serves the control socket the way
// codex-cli 0.162/0.163 does: WebSocket frames, one JSON-RPC message each.
//
// argv: <manager.cjs> <codex-app-server.cjs>; env: CODEX_HOME, CODEX_BIN (fake-codex.mjs).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { WebSocketServer } = require('ws');

const manager = require(process.argv[2]);
const engine = require(process.argv[3]);
const home = process.env.CODEX_HOME;
const socketPath = path.join(home, 'app-server-control', 'app-server-control.sock');
const settingsFile = path.join(home, 'app-server-daemon', 'settings.json');

const OWNED = 'thread-owned';
const CONFLICT = 'thread-conflict';
const APPROVAL_ID = 900;

/** Everything the fake daemon received, for assertions. */
const received = [];
let pairingPolls = 0;

function startFakeDaemon() {
  fs.mkdirSync(path.dirname(socketPath), { recursive: true });
  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws) => {
    const send = (message) => ws.send(JSON.stringify(message));
    const reply = (id, result) => send({ id, result });
    let turnCounter = 0;
    ws.on('message', (raw) => {
      const message = JSON.parse(String(raw));
      received.push(message);
      const { id, method, params = {} } = message;
      if (method === undefined) return; // a response to our server request
      switch (method) {
        case 'initialize': return reply(id, { userAgent: 'fake', codexHome: home });
        case 'initialized': return undefined;
        case 'remoteControl/status/read':
          return reply(id, { status: 'connected', serverName: 'fake-mac', installationId: 'inst', environmentId: 'env_fake' });
        case 'remoteControl/client/list':
          assert.equal(params.environmentId, 'env_fake');
          return reply(id, { data: [{ clientId: 'cli_1', displayName: 'iOS iPhone', deviceType: 'phone', platform: 'ios', appVersion: '1.2026.279', lastSeenAt: 1792381325 }], nextCursor: null });
        case 'remoteControl/pairing/start':
          assert.equal(params.manualCode, true);
          return reply(id, { pairingCode: 'long-secret-code', manualPairingCode: 'ABCD-EFGH', environmentId: 'env_fake', expiresAt: Math.floor(Date.now() / 1000) + 600 });
        case 'remoteControl/pairing/status':
          assert.equal(params.pairingCode, 'long-secret-code', 'polls with the full code, which never leaves the server');
          pairingPolls += 1;
          return reply(id, { claimed: pairingPolls >= 2 });
        case 'remoteControl/client/revoke': return reply(id, {});
        case 'thread/loaded/list': return reply(id, { data: [OWNED, CONFLICT], nextCursor: null });
        case 'thread/resume':
          if (params.threadId === CONFLICT) {
            return send({ id, error: { code: -32600, message: `thread ${CONFLICT} already has an active writer` } });
          }
          return reply(id, { thread: { id: params.threadId, status: { type: 'idle' } } });
        case 'turn/start': {
          const turnId = `turn-${++turnCounter}`;
          const prompt = params.input?.[0]?.text ?? '';
          reply(id, { turn: { id: turnId, status: 'inProgress' } });
          const complete = (status, text) => {
            if (text) send({ method: 'item/completed', params: { threadId: params.threadId, turnId, item: { type: 'agentMessage', id: `msg-${turnId}`, text, phase: 'final_answer' } } });
            send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: turnId, status, error: null } } });
          };
          if (prompt === 'approve-elsewhere') {
            send({ id: APPROVAL_ID, method: 'item/commandExecution/requestApproval', params: { threadId: params.threadId, turnId, itemId: 'exec-1', command: "/bin/zsh -lc 'touch x'", cwd: home, availableDecisions: ['accept', 'decline'] } });
            setTimeout(() => {
              // The phone answered: the daemon tells every client the request is resolved.
              send({ method: 'serverRequest/resolved', params: { threadId: params.threadId, requestId: APPROVAL_ID } });
              // Another client's turn finishing on this thread must not end ours.
              send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: 'someone-elses-turn', status: 'completed' } } });
              setTimeout(() => complete('completed', 'Done from the phone.'), 100);
            }, 200);
          }
          if (prompt === 'stop') {
            // Stream part of a reply; Stop arrives before the message completes.
            send({ method: 'item/started', params: { threadId: params.threadId, turnId, item: { type: 'agentMessage', id: `msg-${turnId}`, text: '' } } });
            for (const delta of ['1\n', '2\n', '3\n']) send({ method: 'item/agentMessage/delta', params: { threadId: params.threadId, turnId, itemId: `msg-${turnId}`, delta } });
          }
          return undefined; // 'stop' waits for turn/interrupt
        }
        case 'thread/inject_items': return reply(id, {});
        case 'turn/interrupt':
          reply(id, {});
          return send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: params.turnId, status: 'interrupted', error: null } } });
        default:
          return send({ id, error: { code: -32601, message: `fake daemon: ${method}` } });
      }
    });
  });
  return new Promise((resolve) => server.listen(socketPath, () => resolve(server)));
}

function turn(prompt, extra = {}) {
  return engine.runAppServerTurn({
    provider: 'codex',
    // Nothing may be spawned on the daemon path: a spawn of this path would fail loudly.
    binPath: path.join(home, 'no-such-codex'),
    cwd: home,
    sessionId: OWNED,
    prompt,
    permissionMode: 'default',
    ...extra,
  });
}

async function main() {
  const server = await startFakeDaemon();
  try {
    // Off: nothing is routed, whatever the daemon has loaded.
    assert.equal(manager.readRemoteControlEnabled(), false);
    assert.equal(await manager.daemonOwnsCodexThread(OWNED), false);
    let status = await manager.getCodexRemoteControlStatus();
    assert.equal(status.phase, 'off');
    console.log('ok: off by default, nothing routed');

    status = await manager.setCodexRemoteControlEnabled(true);
    assert.equal(JSON.parse(fs.readFileSync(settingsFile, 'utf8')).remoteControlEnabled, true, 'the daemon setting is the source of truth');
    assert.equal(status.phase, 'connected');
    assert.equal(status.serverName, 'fake-mac');
    assert.equal(status.daemonVersion, '0.163.0');
    assert.equal(status.cliVersion, '0.162.1');
    assert.deepEqual(status.clients.map((client) => client.clientId), ['cli_1']);
    assert.equal(await manager.daemonOwnsCodexThread(OWNED), true);
    assert.equal(await manager.daemonOwnsCodexThread('thread-not-loaded'), false);
    console.log('ok: enable, status, paired devices, thread ownership');

    const offer = await manager.startCodexRemoteControlPairing();
    assert.equal(offer.manualPairingCode, 'ABCD-EFGH');
    assert.ok(!('pairingCode' in offer), 'the full pairing code is never returned to the UI');
    assert.equal((await manager.readCodexRemoteControlPairing()).claimed, false);
    const claimed = await manager.readCodexRemoteControlPairing();
    assert.equal(claimed.claimed, true);
    assert.equal(claimed.manualPairingCode, null);
    assert.equal(await manager.readCodexRemoteControlPairing(), null, 'a claimed code is forgotten');
    console.log('ok: pairing offer, claim, credential dropped');

    // An approval answered on the phone withdraws the Cortex prompt and gets no second reply.
    let approvalAborted = false;
    const result = await turn('approve-elsewhere', {
      fastMode: { provider: 'codex', serviceTier: 'daemon-priority' },
      // Real Cortex turns carry the Local Concierge MCP; the daemon never starts it,
      // so the turn must not wait for its readiness (it used to time out after 15 s).
      concierge: { command: 'unused-on-the-daemon', args: [], env: {} },
      onApproval: (_request, options) => new Promise((resolve) => {
        assert.ok(options && options.signal, 'the engine passes an abort signal');
        options.signal.addEventListener('abort', () => { approvalAborted = true; resolve('deny'); });
      }),
    });
    assert.equal(result.sessionId, OWNED);
    assert.equal(result.reply, 'Done from the phone.');
    assert.equal(approvalAborted, true, 'serverRequest/resolved withdrew the prompt');
    assert.equal(received.some((message) => message.id === APPROVAL_ID && message.method === undefined), false, 'no stale reply to an approval answered elsewhere');
    assert.ok(received.some((message) => message.method === 'thread/resume' && message.params.threadId === OWNED), 'resumed on the daemon');
    assert.equal(received.filter((message) => message.method === 'turn/start').at(-1).params.serviceTierForTurn, 'daemon-priority',
      'daemon-backed Fast turn receives the exact per-turn tier');
    console.log('ok: turn routed through the daemon; approval answered elsewhere withdrawn');

    // Stop interrupts the daemon's turn instead of just dropping the connection.
    const stop = new AbortController();
    const stopped = turn('stop', {
      signal: stop.signal,
      onApproval: async () => 'deny',
      fastMode: { provider: 'codex', serviceTier: 'default' },
    });
    setTimeout(() => stop.abort(), 300);
    await assert.rejects(stopped);
    const interrupt = received.find((message) => message.method === 'turn/interrupt');
    assert.ok(interrupt, 'turn/interrupt sent');
    assert.equal(received.filter((message) => message.method === 'turn/start').at(-1).params.serviceTierForTurn, 'default',
      'daemon-backed Fast Off explicitly requests Standard for this turn');
    assert.equal(interrupt.params.threadId, OWNED);
    assert.match(interrupt.params.turnId, /^turn-\d+$/);
    // Codex drops an interrupted message from the rollout; Cortex keeps it after the turn ends.
    const interruptIndex = received.indexOf(interrupt);
    const kept = received.slice(interruptIndex).find((message) => message.method === 'thread/inject_items');
    assert.ok(kept, 'the partial reply is injected after the interrupt');
    assert.deepEqual(kept.params, {
      threadId: OWNED,
      items: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '1\n2\n3' }] }],
    });
    console.log('ok: Stop sends turn/interrupt to the daemon and keeps the partial reply');

    // Quitting Cortex stops a running daemon turn the same way, instead of leaving it running unattended.
    const interruptsBeforeQuit = received.filter((message) => message.method === 'turn/interrupt').length;
    const quitTurn = turn('stop', { onApproval: async () => 'deny' });
    quitTurn.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(await engine.interruptDaemonTurnsForShutdown(), 1, 'the running daemon turn is stopped');
    await assert.rejects(quitTurn, (error) => error.code === 'cortex_quitting');
    const quitInterrupts = received.filter((message) => message.method === 'turn/interrupt');
    assert.equal(quitInterrupts.length, interruptsBeforeQuit + 1, 'turn/interrupt sent on quit');
    assert.equal(Object.prototype.hasOwnProperty.call(received.filter((message) => message.method === 'turn/start').at(-1).params, 'serviceTierForTurn'), false,
      'a later daemon turn without Fast config must not inherit the previous tier');
    const quitKept = received.slice(received.indexOf(quitInterrupts.at(-1))).find((message) => message.method === 'thread/inject_items');
    assert.ok(quitKept, 'the partial reply is kept on quit');
    assert.equal(await engine.interruptDaemonTurnsForShutdown(), 0, 'a finished turn is no longer tracked');
    console.log('ok: quitting interrupts daemon turns and keeps the partial reply');

    // The daemon's writer-conflict wording maps to Cortex's stable error code.
    await assert.rejects(turn('hello', { sessionId: CONFLICT, onApproval: async () => 'deny' }), (error) => error.code === 'codex_thread_writer_conflict');
    console.log('ok: daemon writer conflict maps to codex_thread_writer_conflict');

    // Isolated homes never share the daemon (the spawn of a missing binary fails instead).
    await assert.rejects(turn('hello', { codexHome: path.join(home, 'isolated') }), (error) => !/daemon/i.test(String(error?.message)));
    assert.equal(received.filter((message) => message.method === 'turn/start').length, 3, 'the isolated-home turn never reached the daemon');
    console.log('ok: isolated Codex homes keep their own app-server');

    status = await manager.setCodexRemoteControlEnabled(false);
    assert.equal(status.phase, 'off');
    assert.equal(await manager.daemonOwnsCodexThread(OWNED), false);
    console.log('ok: disable');
  } finally {
    server.close();
  }
}

main().then(() => process.exit(0), (error) => {
  console.error(error);
  process.exit(1);
});
