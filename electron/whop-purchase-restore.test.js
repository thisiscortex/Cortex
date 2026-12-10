'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { createWhopPurchaseRestore, hasWhopSession, loginUrl } = require('./whop-purchase-restore');
const { capturePlan } = require('./whop-license-capture');

const time = Date.now();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cookie = (name, extra = {}) => ({ name, domain: '.whop.com', path: '/', secure: true, httpOnly: true, value: 'fixture-private-cookie', session: false, expirationDate: time / 1000 + 3600, ...extra });
const signedIn = () => [cookie('whop-core.access-token'), cookie('whop-core.uid-token')];

function fixture(t, options = {}) {
  const cookies = new EventEmitter();
  let jar = options.jar || [];
  cookies.get = async (query) => { assert.deepEqual(query, { url: 'https://whop.com' }); return jar; };
  const wc = new EventEmitter();
  let url = 'about:blank';
  let destroyed = false;
  wc.getURL = () => url;
  wc.isDestroyed = () => destroyed;
  const page = { id: 'owned-page', webContents: wc };
  const navigations = [];
  const phases = [];
  const controller = createWhopPurchaseRestore({
    getSession: () => ({ cookies }),
    navigatePage: async (target, destination) => {
      assert.equal(target, page);
      navigations.push(destination);
      const plan = ['cortex', 'w3i'].map(capturePlan).find((candidate) => candidate.openUrl === destination);
      url = plan ? plan.captureUrl : destination;
      wc.emit('did-finish-load');
    },
    onChange: () => phases.push(controller.state()?.phase),
    pollMs: options.pollMs || 10,
    timeoutMs: options.timeoutMs || 1000,
    now: () => time,
  });
  t.after(() => controller.cancel());
  return {
    controller, cookies, wc, page, navigations, phases,
    setJar(next, emit = true) { jar = next; if (emit) cookies.emit('changed', {}, next.at(-1) || cookie('whop-core.uid-token'), 'explicit', false); },
    navigateAway() { url = 'https://example.com/unrelated'; wc.emit('did-navigate'); },
    close() { destroyed = true; wc.emit('destroyed'); },
  };
}

async function until(predicate) {
  for (let i = 0; i < 100; i++) { if (predicate()) return; await delay(5); }
  assert.fail('The watcher did not reach the expected state');
}

test('auth requires both live root-scoped secure HttpOnly session cookies', () => {
  assert.equal(hasWhopSession(signedIn(), time), true);
  assert.equal(hasWhopSession([cookie('whop-core.refresh-token'), cookie('whop-core.user-id')], time), false);
  assert.equal(hasWhopSession([cookie('__Secure-whop-checkout.session-token'), cookie('_ga')], time), false);
  for (const extra of [{ domain: 'evilwhop.com' }, { domain: 'whop.com.evil.invalid' }, { path: '/checkout' }, { secure: false }, { httpOnly: false }, { value: '' }, { expirationDate: time / 1000 - 1 }]) {
    assert.equal(hasWhopSession([cookie('whop-core.access-token', extra), cookie('whop-core.uid-token')], time), false);
  }
  const expired = ['e30', Buffer.from(JSON.stringify({ exp: time / 1000 - 1 })).toString('base64url'), 'fixture'].join('.');
  assert.equal(hasWhopSession([cookie('whop-core.access-token', { value: expired }), cookie('whop-core.uid-token')], time), false);
});

for (const product of ['cortex', 'w3i']) {
  test(`${product}: an existing session opens only its exact license page`, async (t) => {
    const f = fixture(t, { jar: signedIn() });
    const result = await f.controller.start(product, f.page);
    assert.equal(result.phase, 'license-ready');
    assert.deepEqual(f.navigations, [capturePlan(product).openUrl]);
    assert.equal(f.cookies.listenerCount('changed'), 0);
    assert.equal(f.wc.listenerCount('did-finish-load'), 0);
    assert(!JSON.stringify(result).includes('fixture-private-cookie'));
  });

  test(`${product}: logged-out login, partial cookies, login event and one handoff`, async (t) => {
    const f = fixture(t);
    const initial = await f.controller.start(product, f.page);
    assert.equal(initial.phase, 'waiting-for-login');
    const login = new URL(f.navigations[0]);
    assert.equal(login.origin, 'https://whop.com');
    assert.equal(login.pathname, '/login/');
    const returnPath = new URL(capturePlan(product).openUrl);
    assert.equal(login.searchParams.get('next'), returnPath.pathname + returnPath.search);
    f.setJar([cookie('whop-core.access-token')]);
    await delay(25);
    assert.equal(f.navigations.length, 1, 'One cookie is not sign-in completion');
    f.setJar(signedIn());
    await until(() => f.controller.state().phase === 'license-ready');
    assert.deepEqual(f.navigations, [loginUrl(capturePlan(product)), capturePlan(product).openUrl]);
    f.setJar(signedIn()); await delay(25);
    assert.equal(f.navigations.length, 2, 'Ready pages are not reloaded by subsequent cookie events');
    assert.equal(f.cookies.listenerCount('changed'), 0);
  });
}

test('polling handles a refresh that does not emit a cookie event', async (t) => {
  const f = fixture(t);
  await f.controller.start('cortex', f.page);
  f.setJar(signedIn(), false);
  await until(() => f.controller.state().phase === 'license-ready');
  assert.equal(f.navigations.length, 2);
});

test('expired sessions go to login and never reach license first', async (t) => {
  const f = fixture(t, { jar: signedIn().map((entry) => ({ ...entry, expirationDate: time / 1000 - 1 })) });
  assert.equal((await f.controller.start('cortex', f.page)).phase, 'waiting-for-login');
  assert.deepEqual(f.navigations, [loginUrl(capturePlan('cortex'))]);
});

for (const action of ['cancel', 'close', 'navigateAway']) {
  test(`${action} stops polling/events and prevents later navigation`, async (t) => {
    const f = fixture(t);
    const initial = await f.controller.start('cortex', f.page);
    if (action === 'cancel') f.controller.cancel(initial.id); else f[action]();
    await until(() => f.controller.state().phase === 'cancelled');
    f.setJar(signedIn()); await delay(30);
    assert.equal(f.navigations.length, 1);
    assert.equal(f.cookies.listenerCount('changed'), 0);
    assert.equal(f.wc.listenerCount('did-navigate'), 0);
  });
}

test('a replaced flow rejects old cancellation and late cookie reads', async (t) => {
  const f = fixture(t);
  let release;
  f.cookies.get = () => new Promise((resolve) => { release = resolve; });
  const old = f.controller.start('cortex', f.page);
  const oldId = f.controller.state().id;
  const oldRead = release;
  f.cookies.get = async () => [];
  const current = await f.controller.start('w3i', f.page);
  f.controller.cancel(oldId);
  assert.equal(f.controller.state().id, current.id);
  assert.equal(f.controller.state().phase, 'waiting-for-login');
  oldRead(signedIn());
  assert.equal((await old).phase, 'cancelled');
  assert.deepEqual(f.navigations, [loginUrl(capturePlan('w3i'))]);
  assert.equal(f.cookies.listenerCount('changed'), 1);
});

test('cancellation during an initial cookie check cannot open the browser', async (t) => {
  const f = fixture(t);
  let release;
  f.cookies.get = () => new Promise((resolve) => { release = resolve; });
  const pending = f.controller.start('cortex', f.page);
  f.controller.cancel(); release(signedIn());
  assert.equal((await pending).phase, 'cancelled');
  assert.deepEqual(f.navigations, []);
});

test('cookie-store failure is bounded and never exposes a token in status', async (t) => {
  const f = fixture(t);
  f.cookies.get = async () => { throw new Error('fixture-private-cookie'); };
  const result = await f.controller.start('cortex', f.page);
  assert.equal(result.phase, 'failed');
  assert(!JSON.stringify(result).includes('fixture-private-cookie'));
  assert.equal(f.cookies.listenerCount('changed'), 0);
});

test('timeout releases listeners and a later login cannot redirect', async (t) => {
  const f = fixture(t, { timeoutMs: 35 });
  await f.controller.start('cortex', f.page);
  await until(() => f.controller.state().phase === 'failed');
  f.setJar(signedIn()); await delay(25);
  assert.equal(f.navigations.length, 1);
  assert.equal(f.cookies.listenerCount('changed'), 0);
});
