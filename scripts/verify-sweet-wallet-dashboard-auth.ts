import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { sweetAuthLaunchIsFresh, sweetAuthHandoffWasReplaced, sweetAuthShouldShowProgress, sweetAuthPollIsCurrent, type SweetAuthProvider } from '../lib/sweet-wallet-dashboard/auth-types';

// Separate process: paths.ts must bind only to fixture state, never user state.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-sweet-auth-'));
process.env.APP_PRODUCT_ID = 'w3i';
process.env.CORTEX_PROJECT_DIR = temp;
process.env.CORTEX_SWEET_APPLE_RELAY_URL = 'https://relay.example/auth/cortex/apple';
process.env.CORTEX_SWEET_GOOGLE_RELAY_URL = 'https://relay.example/auth/cortex/google';
const originalFetch = globalThis.fetch;
const auth = await import('../lib/sweet-wallet-dashboard/auth');
const config = await import('../lib/sweet-wallet-dashboard/config');
const startRoutes = {
  google: (await import('../app/api/appstore/sweet-wallet-dashboard/auth/start/google/route')).GET,
  apple: (await import('../app/api/appstore/sweet-wallet-dashboard/auth/start/apple/route')).GET,
};
const callbackRoutes = {
  google: (await import('../app/api/appstore/sweet-wallet-dashboard/auth/callback/google/route')).GET,
  apple: (await import('../app/api/appstore/sweet-wallet-dashboard/auth/callback/apple/route')).GET,
};
const cancelRoute = (await import('../app/api/appstore/sweet-wallet-dashboard/auth/cancel/route')).POST;
const origin = 'http://localhost:34567';
const stateDir = path.join(temp, 'sweet-wallet-dashboard');
const sessionPath = path.join(stateDir, 'auth-session.json');
const authPath = path.join(stateDir, 'auth.json');
const status = (app = 'sweet') => auth.sweetWalletDashboardAuthStatus(origin, app);
const readSession = () => JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
const ticket = (url: string) => new URL(url, origin).searchParams.get('ticket')!;
let checks = 0;

async function launch(provider: SweetAuthProvider = 'apple') {
  auth.signOutSweetWalletDashboard();
  const current = status();
  const response = await startRoutes[provider](new NextRequest(new URL(current.providers[provider].startPath!, origin)));
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  return new URL(response.headers.get('location')!);
}

function envelope(relay: URL, overrides: Record<string, unknown> = {}): string {
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.from(JSON.stringify({
    schemaVersion: 1, state: relay.searchParams.get('state'),
    accessToken: 'fixture-access-token', refreshToken: 'fixture-refresh-token',
    issuedAt: Date.now(), expiresAt: Date.now() + 120_000, ...overrides,
  }));
  const ciphertext = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.from(JSON.stringify({
    schemaVersion: 1, algorithm: 'RSA-OAEP-256+A256GCM',
    wrappedKey: crypto.publicEncrypt({
      key: crypto.createPublicKey({ key: Buffer.from(relay.searchParams.get('public_key')!, 'base64url'), format: 'der', type: 'spki' }),
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256',
    }, key).toString('base64url'),
    iv: iv.toString('base64url'), tag: cipher.getAuthTag().toString('base64url'), ciphertext: ciphertext.toString('base64url'),
  })).toString('base64url');
}

function callback(provider: SweetAuthProvider, relay: URL, params: Record<string, string>) {
  const query = new URLSearchParams({ state: relay.searchParams.get('state')!, ...params });
  return callbackRoutes[provider](new NextRequest(`${origin}/api/appstore/sweet-wallet-dashboard/auth/callback/${provider}?${query}`));
}

function cancel(attemptId: string, requestOrigin = origin) {
  return cancelRoute(new NextRequest(`${origin}/api/appstore/sweet-wallet-dashboard/auth/cancel`, {
    method: 'POST', headers: { origin: requestOrigin, 'content-type': 'application/json' }, body: JSON.stringify({ attemptId }),
  }));
}

try {
  const initial = status();
  assert.equal(initial.providers.apple.available, true);
  assert.equal(initial.providers.google.available, true);
  assert(sweetAuthLaunchIsFresh(initial));
  assert.notEqual(ticket(initial.providers.apple.startPath!), ticket(initial.providers.google.startPath!));
  assert.throws(() => auth.beginSweetWalletAppleSignIn(ticket(initial.providers.google.startPath!)), /invalid or expired/);
  const apple = new URL(auth.beginSweetWalletAppleSignIn(ticket(initial.providers.apple.startPath!)));
  assert.equal(apple.pathname, '/auth/cortex/apple');
  assert.equal(apple.searchParams.get('callback_port'), '34567');
  assert.equal(apple.searchParams.get('app'), 'sweet');
  assert.equal(apple.searchParams.has('return_uri'), false);
  assert.equal(status().pendingProvider, 'apple');
  assert.equal(status().pendingPhase, 'browser');
  assert.equal(status().attemptId, initial.attemptId);
  assert.equal(status().launchExpiresAt, null);
  assert.equal(status().providers.google.startPath, null);
  assert.equal(readSession().provider, 'apple');
  assert.match(readSession().callbackUri, /\/callback\/apple$/);
  assert.throws(() => auth.beginSweetWalletGoogleSignIn(ticket(initial.providers.google.startPath!)), /invalid or expired/);
  assert.equal((await callback('google', apple, { error: 'access_denied' })).status, 400);
  assert.equal(readSession().provider, 'apple');
  assert.equal((await callback('apple', apple, { state: 'wrong-state', error: 'access_denied' })).status, 400);
  assert.equal(readSession().provider, 'apple');
  assert.equal((await callback('apple', apple, { error: 'access_denied' })).status, 400);
  assert.equal(status().state, 'cancelled');
  assert.equal((await callback('apple', apple, { error: 'access_denied' })).status, 400);
  checks++;

  for (const app of ['sweet_donut', 'sweet_dopamine', 'sweet_make']) {
    auth.signOutSweetWalletDashboard();
    const current = status(app);
    assert.equal(current.providers.apple.available, false);
    assert.equal(current.providers.apple.startPath, null);
    assert.match(current.providers.apple.reason!, /Sweet tab/);
    assert.equal(current.providers.google.available, true);
    assert.throws(() => auth.beginSweetWalletAppleSignIn(ticket(current.providers.google.startPath!)), /invalid or expired/);
    checks++;
  }

  auth.signOutSweetWalletDashboard();
  assert.throws(() => status('sweet_hyper'), /supported Web3Intelligence Earning Dashboard app/);
  checks++;

  for (const url of ['http://outside.example/auth/cortex/apple', 'https://relay.example/auth/cortex/google', 'https://user:password@relay.example/auth/cortex/apple', 'https://relay.example/auth/cortex/apple?override=1']) {
    process.env.CORTEX_SWEET_APPLE_RELAY_URL = url;
    auth.signOutSweetWalletDashboard();
    assert.equal(status().providers.apple.available, false);
    assert.equal(status().providers.google.available, true);
    checks++;
  }
  process.env.CORTEX_SWEET_APPLE_RELAY_URL = 'https://relay.example/auth/cortex/apple';

  for (const [error, expectedState, message] of [
    ['hidden_email_not_supported', 'provider_denied', /Hide My Email/],
    ['exchange_error', 'exchange_error', /could not complete Apple/],
    ['provider_denied', 'provider_denied', /could not authorize Apple/],
    ['<script>secret-provider-value</script>', 'provider_denied', /could not authorize Apple/],
  ] as const) {
    const relay = await launch();
    const response = await callback('apple', relay, { error });
    const html = await response.text();
    assert.equal(response.status, 400);
    assert.match(html, message);
    assert.doesNotMatch(html, /secret-provider-value|<script>/);
    assert.match(response.headers.get('content-security-policy')!, /default-src 'none'/);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(status().state, expectedState);
    assert.equal(fs.existsSync(authPath), false);
    checks++;
  }

  for (const provider of ['google', 'apple'] as const) {
    const relay = await launch(provider);
    if (process.platform !== 'win32') assert.equal(fs.statSync(sessionPath).mode & 0o777, 0o600);
    assert.doesNotMatch(JSON.stringify(status()), /PRIVATE KEY|privateKey|nonce/);
    let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ data: { me: { id: 'test-user', email: 'test@example.com' } } })); };
    const response = await callback(provider, relay, { relay: envelope(relay) });
    assert.equal(response.status, 200);
    assert(calls > 0, 'Must reconcile the Sweet identity');
    assert.equal(fs.existsSync(sessionPath), false);
    assert.equal(status().signedIn, true);
    assert.equal(config.loadSweetWalletDashboardSession()?.app, 'sweet');
    assert.equal(config.loadSweetWalletDashboardSession()?.accessToken, 'fixture-access-token');
    assert.doesNotMatch(await response.text(), /fixture-access-token|fixture-refresh-token/);
    const saved = fs.readFileSync(authPath, 'utf8');
    assert.equal((await callback(provider, relay, { relay: envelope(relay) })).status, 400);
    assert.equal(fs.readFileSync(authPath, 'utf8'), saved);
    checks++;
  }

  for (const invalid of ['tampered', 'expired', 'payload-state', 'missing'] as const) {
    const relay = await launch();
    const encoded = invalid === 'tampered' ? 'invalid-envelope'
      : invalid === 'expired' ? envelope(relay, { issuedAt: Date.now() - 600_000, expiresAt: Date.now() - 500_000 })
        : envelope(relay, { state: 'wrong-payload-state' });
    const response = await callback('apple', relay, invalid === 'missing' ? {} : { relay: encoded });
    assert.equal(response.status, 400);
    assert.equal(fs.existsSync(authPath), false);
    assert.equal(status().state, 'exchange_error');
    checks++;
  }

  const rejected = await launch();
  globalThis.fetch = async () => new Response(JSON.stringify({ errors: [{ message: 'Identity rejected' }] }));
  assert.equal((await callback('apple', rejected, { relay: envelope(rejected) })).status, 400);
  assert.equal(fs.existsSync(authPath), false, 'Failed me must roll back the session');
  checks++;

  const missingUser = await launch();
  globalThis.fetch = async () => new Response(JSON.stringify({ data: { me: null } }));
  assert.equal((await callback('apple', missingUser, { relay: envelope(missingUser) })).status, 400);
  assert.equal(fs.existsSync(authPath), false, 'A missing me user is not a verified identity');
  checks++;

  const legacy = await launch('google');
  const stored = readSession();
  delete stored.provider;
  fs.writeFileSync(sessionPath, JSON.stringify(stored));
  assert.equal(status().pendingProvider, 'google');
  assert.equal((await callback('apple', legacy, { error: 'access_denied' })).status, 400);
  assert.equal((await callback('google', legacy, { error: 'access_denied' })).status, 400);
  assert.equal(status().state, 'cancelled');
  checks++;

  const expired = await launch();
  fs.writeFileSync(sessionPath, JSON.stringify({ ...readSession(), expiresAt: new Date(0).toISOString() }));
  const renewed = status();
  assert.equal(renewed.pendingProvider, null);
  assert.equal(renewed.providers.apple.available, true);
  assert.equal((await callback('apple', expired, { error: 'access_denied' })).status, 400);
  assert.equal(readSession().phase, 'launch', 'An old callback must preserve a newer launch');
  checks++;

  auth.signOutSweetWalletDashboard();
  const idle = status();
  const almostExpired = { ...idle, launchExpiresAt: new Date(Date.now() + 45_000).toISOString() };
  fs.writeFileSync(sessionPath, JSON.stringify({ ...readSession(), expiresAt: almostExpired.launchExpiresAt }));
  assert.equal(sweetAuthLaunchIsFresh(almostExpired), false, 'Do not open an OS browser with a near-expiry link');
  const renewedEarly = status();
  assert(sweetAuthLaunchIsFresh(renewedEarly));
  assert.notEqual(renewedEarly.providers.apple.startPath, idle.providers.apple.startPath);
  const staleStart = await startRoutes.apple(new NextRequest(new URL(idle.providers.apple.startPath!, origin)));
  assert.equal(staleStart.status, 400);
  assert.match(staleStart.headers.get('content-type')!, /text\/html/);
  assert.match(await staleStart.text(), /press Continue again/);
  const handoff = { ...idle, state: 'waiting_for_browser' as const, pendingProvider: 'apple' as const };
  assert.equal(sweetAuthPollIsCurrent(idle, handoff), false, 'An idle/focus response cannot replace a newer click with a consumed link');
  assert.equal(sweetAuthPollIsCurrent(idle, idle, 1, 2), false, 'Ignore stale responses even before React renders the click update');
  assert.equal(sweetAuthPollIsCurrent(handoff, { ...handoff, attemptId: 'new-attempt' }), false);
  assert.equal(sweetAuthPollIsCurrent(handoff, { ...handoff, state: 'signed_in', signedIn: true }), false);
  assert(sweetAuthPollIsCurrent(handoff, handoff));
  assert(sweetAuthHandoffWasReplaced(handoff, renewedEarly), 'A stale native handoff must stop polling and offer the new ticket');
  assert(!sweetAuthHandoffWasReplaced(handoff, idle), 'Do not abort before the external browser reaches /start');
  assert(!sweetAuthHandoffWasReplaced(handoff, { ...idle, state: 'cancelled' }), 'An old terminal message on the same unused launch must not abort a new handoff');
  const freshStart = await startRoutes.apple(new NextRequest(new URL(renewedEarly.providers.apple.startPath!, origin)));
  assert.equal(freshStart.status, 302);
  assert(!sweetAuthHandoffWasReplaced(handoff, status()));
  fs.writeFileSync(sessionPath, JSON.stringify({ ...readSession(), expiresAt: new Date(Date.now() + 45_000).toISOString() }));
  assert.equal(status().state, 'waiting_for_browser', 'Only unused launch tickets renew early, never an active OAuth attempt');
  checks++;

  for (const provider of ['google', 'apple'] as const) {
    const relay = await launch(provider);
    const waiting = status();
    const attemptId = waiting.attemptId!;
    assert(sweetAuthShouldShowProgress(waiting, null));
    assert.equal(sweetAuthShouldShowProgress(waiting, attemptId), false, 'Returning from a closed browser stops its spinner');
    assert(sweetAuthShouldShowProgress({ ...waiting, pendingPhase: 'verifying' }, attemptId), 'A callback in progress must still finish');
    const foreign = await cancel(attemptId, 'https://attacker.example');
    assert.equal(foreign.status, 403);
    assert.equal(readSession().attemptId, attemptId);
    const stale = await (await cancel('x'.repeat(43))).json();
    assert.equal(stale.cancelled, false);
    assert.equal(readSession().attemptId, attemptId);
    const cancelled = await (await cancel(attemptId)).json();
    assert.equal(cancelled.cancelled, true);
    assert.equal(cancelled.auth.state, 'cancelled');
    assert.equal(cancelled.auth.signedIn, false);
    assert(cancelled.auth.providers[provider].startPath);
    assert.notEqual(cancelled.auth.attemptId, attemptId);
    assert.equal((await callback(provider, relay, { relay: envelope(relay) })).status, 400, 'A late callback cannot revive a cancelled attempt');
    assert.equal(fs.existsSync(authPath), false);
    const nextId = readSession().attemptId;
    assert.equal((await (await cancel(attemptId)).json()).cancelled, false);
    assert.equal(readSession().attemptId, nextId, 'An old cancel cannot delete the new launch');
    checks++;

    const inFlight = await launch(provider);
    const activeId = status().attemptId!;
    let finishIdentity!: () => void;
    globalThis.fetch = () => new Promise<Response>((resolve) => {
      finishIdentity = () => resolve(new Response(JSON.stringify({ data: { me: { id: 'test-user' } } })));
    });
    const completing = callback(provider, inFlight, { relay: envelope(inFlight) });
    assert.equal(status().pendingPhase, 'verifying');
    assert.equal(status().signedIn, false);
    assert.equal(fs.existsSync(authPath), false, 'Unverified credentials must stay in memory');
    assert.equal((await (await cancel(activeId)).json()).cancelled, true);
    const afterCancelId = readSession().attemptId;
    finishIdentity();
    assert.equal((await completing).status, 400);
    assert.equal(fs.existsSync(authPath), false, 'Cancelling during me prevents persistence');
    assert.equal(readSession().attemptId, afterCancelId);
    assert.equal(status().state, 'cancelled');
    checks++;

    const completedRelay = await launch(provider);
    const completedId = status().attemptId!;
    globalThis.fetch = async () => new Response(JSON.stringify({ data: { me: { id: 'test-user' } } }));
    assert.equal((await callback(provider, completedRelay, { relay: envelope(completedRelay) })).status, 200);
    const completedSession = fs.readFileSync(authPath, 'utf8');
    const lateCancel = await (await cancel(completedId)).json();
    assert.equal(lateCancel.cancelled, false);
    assert.equal(lateCancel.auth.signedIn, true);
    assert.equal(fs.readFileSync(authPath, 'utf8'), completedSession);
    checks++;

    await launch(provider);
    fs.writeFileSync(sessionPath, JSON.stringify({ ...readSession(), expiresAt: new Date(0).toISOString() }));
    const timedOut = status();
    assert.equal(timedOut.state, 'cancelled');
    assert.match(timedOut.message!, /expired/);
    assert(timedOut.providers[provider].startPath);
    checks++;
  }

  // A verified callback raises the native window only after persistence. A
  // missing/failed bridge cannot invalidate the successful provider session.
  for (const provider of ['google', 'apple'] as const) {
    for (const bridgeFails of [false, true]) {
      const relay = await launch(provider);
      let focusCalls = 0;
      process.env.ELECTRON_SWEET_DASHBOARD_BRIDGE_URL = 'http://127.0.0.1:32123';
      process.env.ELECTRON_SWEET_DASHBOARD_BRIDGE_TOKEN = 'fixture-bridge-token';
      globalThis.fetch = async (url, init) => {
        if (String(url) === 'http://127.0.0.1:32123/open') {
          focusCalls++;
          assert.equal(status().signedIn, true, 'Focus only after verified session persistence');
          assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-bridge-token');
          assert.equal(init?.body, undefined, 'Never send provider credentials through the focus bridge');
          if (bridgeFails) throw new Error('fixture bridge unavailable');
          return Response.json({ ok: true, open: true });
        }
        return Response.json({ data: { me: { id: 'test-user' } } });
      };
      const response = await callback(provider, relay, { relay: envelope(relay) });
      assert.equal(response.status, 200);
      assert.equal(focusCalls, 1);
      assert.equal(status().signedIn, true);
      const count = focusCalls;
      assert.equal((await callback(provider, relay, { error: 'access_denied' })).status, 400);
      assert.equal(focusCalls, count, 'Failed or replayed callbacks must not raise the app');
      delete process.env.ELECTRON_SWEET_DASHBOARD_BRIDGE_URL;
      delete process.env.ELECTRON_SWEET_DASHBOARD_BRIDGE_TOKEN;
      checks++;
    }
  }

  auth.signOutSweetWalletDashboard();
  assert.equal(fs.existsSync(authPath), false);
  assert.equal(fs.existsSync(sessionPath), false);
  console.log(`Sweet dashboard auth verified: ${checks} Google/Apple route, state, and security scenarios.`);
} finally {
  globalThis.fetch = originalFetch;
  fs.rmSync(temp, { recursive: true, force: true });
}
