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

  // A Realtime voice executor that mints a session binds apps with a
  // `draft-voice:` placeholder slug and the call's own draft id.
  const voicePlaceholder = { provider: identity.provider, slug: `${binding.VOICE_DRAFT_SLUG_PREFIX}call-1`, sessionId: 'draft-voice-abc' };
  assert(binding.mintAppSessionBinding('fomo', voicePlaceholder), 'A voice placeholder identity still mints a binding.');
  assert(binding.resolveAppSessionIdentity(voicePlaceholder) === null, 'A voice placeholder stays unresolved until the minted session is adopted, so apps retry instead of posting to a fake session.');
  binding.adoptAppSessionVoiceDraft(voicePlaceholder, { ...voicePlaceholder, slug: 'draft-voice:still-a-draft', sessionId: 'sess-v' });
  assert(binding.resolveAppSessionIdentity(voicePlaceholder) === null, 'A voice placeholder is never adopted as another placeholder.');
  binding.adoptAppSessionVoiceDraft(voicePlaceholder, { provider: identity.provider, slug: '-Users-me-proj', sessionId: 'sess-v' });
  const voiceResolved = binding.resolveAppSessionIdentity(voicePlaceholder);
  assert(voiceResolved?.sessionId === 'sess-v' && voiceResolved.slug === '-Users-me-proj', 'An adopted voice placeholder resolves to the minted session and its real slug.');
  assert(binding.resolveAppSessionIdentity({ ...identity, sessionId: 'sess-plain' })?.sessionId === 'sess-plain', 'An ordinary saved identity still resolves to itself.');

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
  assert(last.body.surface === 'appstore', 'App-authored event turns identify their surface so phone-call tools cannot rotate the bound session.');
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

  // --- notify (API 1.13) ----------------------------------------------------
  const feed = await import('../lib/session-completion-feed');
  const alerts = await startHostBridge({ appId: 'fomo', permissions: ['notify'] });
  Object.assign(process.env, alerts.env);
  const alertHost = await sdk.connectHost({ timeoutMs: 10_000 });
  const cursor = feed.readSessionNotifications(null).latestSeq;
  const shown = await alertHost!.notify({ binding: token, title: 'STONK  up\n12%', body: 'Liquidity\u0007 $3.5M' }) as { shown: boolean };
  assert(shown.shown === true, 'notify shows an alert for a bound session.');
  const [alertEvent] = feed.readSessionNotifications(cursor).events;
  assert(alertEvent?.kind === 'app_alert', 'The alert enters the notification feed Cortex already delivers.');
  assert(alertEvent.activation.type === 'durable' && alertEvent.activation.sessionId === 'sess-1', 'Clicking the alert opens the bound session.');
  assert(alertEvent.alert?.title === 'STONK up 12%' && alertEvent.alert.body === 'Liquidity $3.5M', 'Alert text is stripped of control characters and collapsed.');
  assert(alertEvent.label === 'fomo' && alertEvent.alert.appId === 'fomo', 'The alert is labelled with the app, never supplied by it.');
  const again = await alertHost!.notify({ binding: token, title: 'STONK up 12%', body: 'Liquidity $3.5M' }) as { shown: boolean; reason?: string };
  assert(again.shown === false && again.reason === 'duplicate', 'The same alert again within a minute is dropped.');
  // --- notify hints (API 1.14) ---------------------------------------------
  await rejectsWith(() => alertHost!.notify({ binding: token, title: 'x', placement: 'center' } as never), 'invalid_params', 'notify only takes known placements');
  await rejectsWith(() => alertHost!.notify({ binding: token, title: 'x', sound: 'file:///tmp/a.wav' } as never), 'invalid_params', 'notify never takes a sound file');
  await rejectsWith(() => alertHost!.notify({ binding: token, title: 'x', durationSec: 120 } as never), 'invalid_params', 'notify bounds the duration');
  await rejectsWith(() => alertHost!.notify({ binding: token, title: 'x', body: 'a\nb\nc\nd\ne' }), 'invalid_params', 'notify bounds the body to four lines');
  const hinted = await alertHost!.notify({ binding: token, title: 'Bought STONK', body: 'MC $18.7M\n\n  Holders 14 793 ', placement: 'top-left', sound: 'bell', durationSec: 20 }) as { shown: boolean };
  assert(hinted.shown === true, 'notify shows an alert with hints.');
  const hintedEvent = feed.readSessionNotifications(cursor).events.at(-1);
  assert(hintedEvent?.alert?.body === 'MC $18.7M\nHolders 14 793', 'Body keeps line breaks and drops blank lines.');
  assert(JSON.stringify(hintedEvent?.alert?.hints) === JSON.stringify({ placement: 'top-left', sound: 'bell', durationSec: 20 }), 'Hints reach the feed.');
  await rejectsWith(() => alertHost!.notify({ title: 'x' }), 'session_binding_invalid', 'notify needs a session binding');
  await rejectsWith(() => alertHost!.notify({ binding: binding.mintAppSessionBinding('other-app', identity), title: 'x' }), 'session_binding_invalid', 'notify refuses another app\'s binding');
  await rejectsWith(() => alertHost!.notify({ binding: token, title: '' }), 'invalid_params', 'notify needs a title');
  await rejectsWith(() => alertHost!.notify({ binding: token, title: 'x'.repeat(81) }), 'invalid_params', 'notify bounds the title');
  await rejectsWith(
    () => alertHost!.notify({ binding: binding.mintAppSessionBinding('fomo', { ...identity, sessionId: 'draft:turn-unsaved' }), title: 'x' }),
    'session_binding_unresolved',
    'notify waits for a first-turn session to be saved',
  );
  for (let index = 3; index <= 6; index += 1) await alertHost!.notify({ binding: token, title: `Alert ${index}` });
  await rejectsWith(() => alertHost!.notify({ binding: token, title: 'Alert 7' }), 'notify_rate_limited', 'notify is limited to 6 alerts a minute per app');
  assert(feed.readSessionNotifications(cursor).events.filter((event) => event.kind === 'app_alert').length === 6, 'Only shown alerts reach the feed.');
  await alerts.close();
  const limited = await startHostBridge({ appId: 'plain', permissions: ['settings:read'] });
  Object.assign(process.env, limited.env);
  const plain = await sdk.connectHost();
  await rejectsWith(() => plain!.program.status({ state: 'running' }), 'permission_denied', 'program.status needs its permission');
  await rejectsWith(() => plain!.session.startTurn({ binding: token, message: 'x' }), 'permission_denied', 'startTurn needs session:write');
  await rejectsWith(() => plain!.notify({ binding: token, title: 'x' }), 'permission_denied', 'notify needs its permission');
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
