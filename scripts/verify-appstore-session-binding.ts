import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';

/**
 * API 1.12: session bindings, the real `session.startTurn` handler and
 * `program.status`, driven through a real host bridge against a fake Cortex
 * resume route.
 *
 *   bun scripts/verify-appstore-session-binding.ts
 */

const tempBase = process.platform === 'win32' ? os.tmpdir() : '/tmp';
const root = fs.mkdtempSync(path.join(tempBase, 'cxsb-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
delete process.env.CORTEX_APP_URL;

let checks = 0;
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
  checks += 1;
}

async function rejectsWith(body: () => Promise<unknown>, code: string, label: string): Promise<void> {
  try {
    await body();
  } catch (error) {
    const actual = (error as { code?: string }).code;
    assert(actual === code, `${label}: expected "${code}", got "${actual}" (${(error as Error).message})`);
    return;
  }
  throw new Error(`${label}: expected a rejection, but the call succeeded.`);
}

type Mode = 'busy409' | 'busyStream' | 'started';

interface Seen { url: string; body: Record<string, unknown> }

function fakeCortex(): Promise<{ origin: string; set(mode: Mode): void; posts: Seen[]; approvals: Seen[]; close(): Promise<void> }> {
  let mode: Mode = 'started';
  const posts: Seen[] = [];
  const approvals: Seen[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const url = req.url || '';
      if (url.endsWith('/approval')) {
        approvals.push({ url, body });
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
        return;
      }
      posts.push({ url, body });
      if (mode === 'busy409') {
        res.writeHead(409, { 'content-type': 'application/json' }).end('{"error":"busy"}');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      if (mode === 'busyStream') {
        res.end(`${JSON.stringify({ type: 'error', error: 'Another turn is already running', code: 'session_turn_in_progress' })}\n`);
        return;
      }
      res.write(`${JSON.stringify({ type: 'turn', turnId: 'turn-1' })}\n`);
      setTimeout(() => {
        res.write(`${JSON.stringify({ type: 'approval', id: 'appr-1' })}\n`);
        res.end(`${JSON.stringify({ type: 'done', sessionId: 'sess-1' })}\n`);
      }, 50);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      resolve({
        origin: `http://127.0.0.1:${port}`,
        set: (next) => { mode = next; },
        posts,
        approvals,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

async function main(): Promise<void> {
  const binding = await import('../lib/appstore/session-binding');
  const { startHostBridge } = await import('../lib/appstore/host-bridge/server');
  const { appProgramStatuses } = await import('../lib/appstore/host-bridge/session');
  const sdk = await import('../packages/app-sdk/index.mjs');

  // --- Bindings -------------------------------------------------------------
  const identity = { provider: 'claude' as const, slug: '-Users-me-proj', sessionId: 'sess-1' };
  const token = binding.mintAppSessionBinding('fomo', identity);
  assert(typeof token === 'string', 'A binding is minted for a valid identity.');
  const verified = binding.verifyAppSessionBinding(token, 'fomo');
  assert(verified.sessionId === 'sess-1' && verified.slug === identity.slug, 'A binding round-trips its identity.');
  let crossApp = false;
  try { binding.verifyAppSessionBinding(token, 'other-app'); } catch { crossApp = true; }
  assert(crossApp, 'A binding minted for one app is refused for another.');
  let tampered = false;
  const [v, encoded, sig] = token!.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(encoded, 'base64url').toString()), sessionId: 'other' })).toString('base64url');
  try { binding.verifyAppSessionBinding(`${v}.${forged}.${sig}`, 'fomo'); } catch { tampered = true; }
  assert(tampered, 'A binding whose claims were edited is refused.');
  const keyMode = fs.statSync(path.join(process.env.CORTEX_APPS_ROOT!, '.session-binding.key')).mode & 0o777;
  assert(keyMode === 0o600, `The binding key is private (mode ${keyMode.toString(8)}).`);

  const draft = { ...identity, sessionId: 'draft:turn-9' };
  assert(binding.resolveAppSessionIdentity(draft) === null, 'A draft binding stays unresolved until adopted.');
  binding.adoptAppSessionDraft('turn-9', { ...identity, sessionId: 'sess-9' });
  assert(binding.resolveAppSessionIdentity(draft)?.sessionId === 'sess-9', 'An adopted draft resolves to its durable session.');
  const later = binding.mintAppSessionBinding('fomo', { ...identity, sessionId: 'sess-9' })!;
  const laterClaims = JSON.parse(Buffer.from(later.split('.')[1], 'base64url').toString('utf8'));
  assert(Array.isArray(laterClaims.aliases) && laterClaims.aliases.includes('draft:turn-9'), 'A saved session\'s binding names the draft it was, so an app can match first-turn subscriptions.');
  assert(binding.verifyAppSessionBinding(later, 'fomo').sessionId === 'sess-9', 'A binding with aliases still verifies.');

  // --- Host bridge: permission gate ----------------------------------------
  const bridge = await startHostBridge({ appId: 'fomo', permissions: ['session:write', 'program:status'] });
  Object.assign(process.env, bridge.env);
  const host = await sdk.connectHost({ timeoutMs: 10_000 });
  assert(host, 'The SDK connects to the bridge.');

  // No turn served yet: no origin to post to.
  await rejectsWith(
    () => host.session.startTurn({ binding: token, message: 'hi' }),
    'cortex_origin_unknown',
    'startTurn refuses before Cortex has recorded its own origin',
  );
  binding.rememberCortexOrigin('https://example.com');
  assert(binding.cortexOrigin() === null, 'A non-loopback origin is never recorded.');

  const cortex = await fakeCortex();
  binding.rememberCortexOrigin(cortex.origin);

  await rejectsWith(
    () => host.session.startTurn({ binding: binding.mintAppSessionBinding('other-app', identity), message: 'hi' }),
    'session_binding_invalid',
    'startTurn refuses a binding minted for another app',
  );
  await rejectsWith(
    () => host.session.startTurn({ binding: binding.mintAppSessionBinding('fomo', { ...identity, sessionId: 'draft:never' }), message: 'hi' }),
    'session_binding_unresolved',
    'startTurn refuses a draft that was never saved',
  );
  await rejectsWith(
    () => host.session.startTurn({ binding: token, message: '' }),
    'invalid_params',
    'startTurn requires a message',
  );

  cortex.set('busy409');
  assert((await host.session.startTurn({ binding: token, message: 'hi' }) as { status: string }).status === 'busy', 'A 409 from the resume route reads as busy.');
  cortex.set('busyStream');
  assert((await host.session.startTurn({ binding: token, message: 'hi' }) as { status: string }).status === 'busy', 'An in-stream session lock refusal reads as busy.');

  cortex.set('started');
  const started = await host.session.startTurn({ binding: token, message: 'event arrived', memory: '{"price":1}' }) as { status: string; turnId: string };
  assert(started.status === 'started' && started.turnId === 'turn-1', 'An accepted turn answers started with its turn id.');
  const last = cortex.posts.at(-1)!;
  assert(last.url.startsWith('/api/session/-Users-me-proj/sess-1?provider=claude'), `The turn goes to the bound session's resume route (${last.url}).`);
  assert(last.body.message === 'event arrived' && last.body.browserMemory === '{"price":1}', 'Message and memory are forwarded.');
  assert(!('permissionMode' in last.body), 'The app cannot choose a permission mode; the session\'s own applies.');
  const deadline = Date.now() + 2000;
  while (cortex.approvals.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
  assert(cortex.approvals[0]?.body.decision === 'deny', 'Approvals raised by an unattended app turn are denied.');

  // --- program.status -------------------------------------------------------
  await host.program.status({ state: 'running', label: 'fomo watcher', subscriptions: 2, bindings: [token, 'garbage', binding.mintAppSessionBinding('other-app', identity)] });
  const [status] = appProgramStatuses();
  assert(status?.state === 'running' && status.subscriptions === 2, 'program.status records a running program.');
  assert(status.sessions.length === 1 && status.sessions[0].sessionId === 'sess-1', 'Only valid bindings for this app become indicator sessions.');
  const [expired] = appProgramStatuses(Date.now() + 60_000);
  assert(expired.state === 'stopped' && expired.stale, 'A missed heartbeat reads as stopped.');
  const persisted = JSON.parse(fs.readFileSync(path.join(process.env.CORTEX_APPS_ROOT!, '.program-status.json'), 'utf8'));
  assert(persisted.fomo?.state === 'running', 'The last status is persisted, so a restart still shows the program.');
  delete (globalThis as { __cortexAppProgramStatus?: unknown }).__cortexAppProgramStatus;
  const [reloaded] = appProgramStatuses(Date.now() + 60_000);
  assert(reloaded?.appId === 'fomo' && reloaded.state === 'stopped' && reloaded.sessions.length === 1, 'After a restart the program reads as stopped in its sessions.');
  await rejectsWith(() => host.program.status({ state: 'weird' }), 'invalid_params', 'program.status validates state');

  await bridge.close();
  const limited = await startHostBridge({ appId: 'plain', permissions: ['settings:read'] });
  Object.assign(process.env, limited.env);
  const plain = await sdk.connectHost();
  await rejectsWith(() => plain!.program.status({ state: 'running' }), 'permission_denied', 'program.status needs its permission');
  await rejectsWith(() => plain!.session.startTurn({ binding: token, message: 'x' }), 'permission_denied', 'startTurn needs session:write');
  await limited.close();
  await cortex.close();

  console.log(`${checks} checks passed.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(root, { recursive: true, force: true }));
