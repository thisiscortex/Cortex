'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createAlchemyAccountSetup, normalizeKey, scanExpression, allowedOrigin } = require('./alchemy-account-setup');

const KEY = 'AbCdEfGhIjKlMnOpQrStUvWx_12-34';

test('normalizeKey accepts a bare key or an Alchemy endpoint and rejects everything else', () => {
  assert.equal(normalizeKey(KEY), KEY);
  assert.equal(normalizeKey(`  https://eth-mainnet.g.alchemy.com/v2/${KEY}/ `), KEY);
  assert.equal(normalizeKey(`https://evil.example/v2/${KEY}`), '');
  assert.equal(normalizeKey('short'), '');
  assert.equal(normalizeKey(`${KEY}\n`.repeat(2)), '');
  assert.equal(normalizeKey(null), '');
});

test('only Alchemy and its sign-in providers are reachable', () => {
  for (const ok of ['https://dashboard.alchemy.com', 'https://auth.alchemy.com', 'https://accounts.google.com', 'https://accounts.google.co.uk', 'https://accounts.youtube.com', 'https://myaccount.google.com', 'https://github.com']) {
    assert.equal(allowedOrigin(ok), true, ok);
  }
  for (const bad of ['http://dashboard.alchemy.com', 'https://alchemy.com.evil.test', 'https://evilalchemy.com', 'https://accounts.google.com.evil.test', '']) {
    assert.equal(allowedOrigin(bad), false, bad);
  }
});

function runScan(dom, attempted = []) {
  const doc = {
    body: { innerText: dom.text || '' },
    querySelectorAll(selector) {
      if (selector === 'input, textarea') return dom.inputs || [];
      if (selector === 'a[href]') return dom.links || [];
      if (selector === 'tr') return dom.rows || [];
      if (selector === 'button') return dom.buttons || [];
      if (selector.startsWith('button, a[role')) return dom.buttons || [];
      if (selector === 'button[data-state]') return dom.cards || [];
      return [];
    },
    querySelector(selector) {
      if (selector === 'a[href="/apps/new"]') return dom.newLink === false ? null : {};
      if (selector === '[role="progressbar"]') return dom.loading ? {} : null;
      if (selector === 'input[name="name"]') return dom.nameInput || null;
      return null;
    },
  };
  const context = { document: doc, location: { pathname: dom.path || '/apps' }, HTMLInputElement: { prototype: {} }, Event: class {} };
  return JSON.parse(JSON.stringify(vm.runInNewContext(scanExpression(new Set(attempted)), context)));
}
const rect = () => ({ width: 10, height: 10 });
const button = (label, onClick = () => {}, { iconOnly = false } = {}) => ({
  innerText: iconOnly ? '' : label, disabled: false, getBoundingClientRect: rect, click: onClick,
  getAttribute: (name) => (name === 'aria-label' ? label : null),
});
const picker = (name) => button(`Select app: ${name}`, () => {}, { iconOnly: true });
const row = (name, href) => ({
  innerText: `${name}\t0\t0\t12/14/2026`,
  querySelector: () => ({ getAttribute: () => href }),
  querySelectorAll: () => [{ getAttribute: () => href }],
});
const card = (title, state, onClick = () => {}) => ({ innerText: `Full platform support\n${title}\nA chain`, getAttribute: (n) => (n === 'data-state' ? state : null), click: onClick });
const revealed = (value) => ({ value, parentElement: { innerText: 'API Key', parentElement: null } });

test('on its own app page the scanner reads the revealed key, and nothing from any other app', () => {
  const page = { path: '/apps/rk9pdh1qkqowkhtv/metrics', buttons: [picker('SW')] };
  assert.deepEqual(runScan({ ...page, inputs: [revealed(KEY)] }), { status: 'key', key: KEY });
  assert.deepEqual(runScan({ ...page, inputs: [{ value: KEY, parentElement: { innerText: 'Project name', parentElement: null } }] }).status, 'unrecognized');
  assert.equal(runScan({ ...page, inputs: [{ value: `https://eth-mainnet.g.alchemy.com/v2/${KEY}` }] }).key, KEY);
  // Someone else's app (or a page still loading) is never read.
  const other = runScan({ path: '/apps/zzzzzzzzzz/metrics', buttons: [picker("Safa's first app")], inputs: [revealed(KEY)] });
  assert.deepEqual(other, { status: 'other-app', href: '/apps', action: 'leave-app:zzzzzzzzzz' });
  assert.equal(runScan({ path: '/apps/zzzzzzzzzz/metrics', buttons: [], inputs: [revealed(KEY)] }).status, 'loading-app');
});

test('revealing the key: icon-only "Show API key" is clicked up to three times, never "Hide API key"', () => {
  let clicks = 0;
  const page = { path: '/apps/rk9pdh1qkqowkhtv/metrics', buttons: [picker('SW'), button('Show API key', () => { clicks += 1; }, { iconOnly: true })] };
  assert.equal(runScan(page).action, 'reveal-key:1');
  assert.equal(runScan(page, ['reveal-key:1']).action, 'reveal-key:2');
  assert.equal(runScan(page, ['reveal-key:1', 'reveal-key:2']).action, 'reveal-key:3');
  assert.equal(runScan(page, ['reveal-key:1', 'reveal-key:2', 'reveal-key:3']).status, 'unrecognized');
  assert.equal(clicks, 3);
  const hide = { path: '/apps/rk9pdh1qkqowkhtv/metrics', buttons: [picker('SW'), button('Hide API key', () => { clicks += 1; }, { iconOnly: true })] };
  assert.equal(runScan(hide).status, 'unrecognized');
  assert.equal(clicks, 3);
});

test('on the app list: open the SW app if it exists, otherwise create it only after a second look', () => {
  assert.deepEqual(
    runScan({ path: '/apps', rows: [row("Safa's first app", '/apps/aaaaaaaa'), row('SW', '/apps/rk9pdh1qkqowkhtv')] }),
    { status: 'open-app', href: '/apps/rk9pdh1qkqowkhtv', action: 'open-app:/apps/rk9pdh1qkqowkhtv' },
  );
  const others = { path: '/apps', rows: [row("Safa's first app", '/apps/aaaaaaaa')] };
  assert.deepEqual(runScan(others), { status: 'no-app-yet', action: 'no-app-seen:1' });
  assert.deepEqual(runScan(others, ['no-app-seen:1']), { status: 'no-app-yet', action: 'no-app-seen:2' });
  assert.deepEqual(runScan(others, ['no-app-seen:1', 'no-app-seen:2']), { status: 'opening-create', href: '/apps/new', action: 'open-create' });
  // The SW app appearing late (a slow list) is still found and used, never duplicated.
  assert.equal(runScan({ path: '/apps', rows: [row('SW', '/apps/rk9pdh1qkqowkhtv')] }, ['no-app-seen:1', 'no-app-seen:2']).status, 'open-app');
  assert.equal(runScan({ ...others, newLink: false }).status, 'loading-list');
  assert.equal(runScan({ path: '/', rows: [] }).status, 'to-app-list');
});

test('create wizard: name, then the eight networks one at a time, then Create app exactly once', () => {
  const clicks = [];
  const name = { value: '', getBoundingClientRect: rect, dispatchEvent() {} };
  const next = button('Next', () => clicks.push('next'));
  assert.equal(runScan({ path: '/apps/new', nameInput: name, buttons: [next] }).action, 'fill-name');
  assert.equal(name.value, 'SW');
  assert.equal(runScan({ path: '/apps/new', nameInput: name, buttons: [next] }, ['fill-name']).action, 'next-name');

  const titles = ['Solana', 'Ethereum', 'OP Mainnet', 'Polygon PoS', 'Arbitrum', 'Base', 'Avalanche', 'BNB Smart Chain'];
  const filler = Array.from({ length: 12 }, (_, i) => card(`Other chain ${i}`, 'off'));
  const states = Object.fromEntries(titles.map((t) => [t, 'off']));
  const cards = () => [...titles.map((t) => card(t, states[t], () => { states[t] = 'on'; clicks.push(t); })), ...filler];
  const done = [];
  for (let i = 0; i < titles.length; i += 1) {
    const result = runScan({ path: '/apps/new', cards: cards(), buttons: [next] }, done);
    assert.equal(result.action, `chain:${i}`, `chain ${titles[i]}`);
    done.push(result.action);
  }
  assert.deepEqual(clicks.filter((c) => c !== 'next'), titles);
  assert.equal(filler.every((c) => c.getAttribute('data-state') === 'off'), true, 'no other chain is touched');
  assert.equal(runScan({ path: '/apps/new', cards: cards(), buttons: [next] }, done).action, 'next-chains');

  let created = 0;
  const create = button('Create app', () => { created += 1; });
  assert.equal(runScan({ path: '/apps/new', buttons: [create, next] }).action, 'submit-create');
  assert.equal(runScan({ path: '/apps/new', buttons: [create] }, ['submit-create']).status, 'waiting-for-app');
  assert.equal(created, 1);
});

class FakeContents extends EventEmitter {
  constructor(window) { super(); this.window = window; }
  getURL() { return this.window.url; }
  isLoadingMainFrame() { return false; }
  setWindowOpenHandler() {}
  async executeJavaScript() { return this.window.scanResults.shift() || { status: 'unrecognized' }; }
}
class FakeWindow extends EventEmitter {
  static created = [];
  constructor() { super(); this.url = ''; this.shown = false; this.scanResults = []; this.webContents = new FakeContents(this); this.destroyed = false; FakeWindow.created.push(this); }
  isDestroyed() { return this.destroyed; }
  setMenu() {}
  show() { this.shown = true; this.concealed = false; }
  showInactive() { this.shown = true; }
  hide() { this.shown = false; this.hidden = true; }
  setOpacity(value) { this.opacity = value; }
  setIgnoreMouseEvents(value) { this.clickThrough = value; }
  setFocusable(value) { this.focusable = value; }
  focus() {}
  async loadURL(url) { this.url = url; }
  destroy() { this.destroyed = true; this.emit('closed'); }
}

function setup(verifyKey = async () => 'ok', probeNetworks = async () => []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alchemy-setup-'));
  const keyFile = path.join(dir, 'alchemy-key.json');
  const cleared = [];
  const flow = createAlchemyAccountSetup({
    BrowserWindow: FakeWindow,
    session: { fromPartition: () => ({ clearStorageData: async () => { cleared.push(1); } }) },
    keyFile, verifyKey, probeNetworks,
  });
  return { dir, keyFile, flow, cleared };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 1700));

test('a signed-in account with an existing key is saved owner-only and the window closes', async () => {
  const { dir, keyFile, flow } = setup();
  await flow.start();
  const window = FakeWindow.created.at(-1);
  window.url = 'https://dashboard.alchemy.com/signin';
  await tick();
  assert.equal(flow.status().phase, 'sign-in');
  assert.equal(window.shown, true);
  window.url = 'https://dashboard.alchemy.com/apps';
  window.scanResults.push({ status: 'unrecognized' });
  await tick();
  // Working in the background: invisible and click-through, but never hide()-den
  // (a hidden window stops rendering and Alchemy's chain list never loads).
  assert.equal(flow.status().phase, 'preparing');
  assert.equal(window.hidden, undefined);
  assert.equal(window.opacity, 0);
  assert.equal(window.clickThrough, true);
  assert.equal(window.focusable, false);
  assert.equal(window.shown, true);
  window.scanResults.push({ status: 'key', key: KEY });
  await tick();
  assert.equal(flow.status().phase, 'ready');
  assert.deepEqual(JSON.parse(fs.readFileSync(keyFile, 'utf8')).apiKey, KEY);
  assert.equal(JSON.parse(fs.readFileSync(keyFile, 'utf8')).source, 'existing');
  if (process.platform !== 'win32') assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600);
  assert.equal(window.destroyed, true);
  assert.equal(JSON.stringify(flow.status()).includes(KEY), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a rejected key is never saved, and disconnect erases the key and the Alchemy session', async () => {
  const rejected = setup(async () => 'invalid');
  await rejected.flow.start();
  const window = FakeWindow.created.at(-1);
  window.url = 'https://dashboard.alchemy.com/apps';
  window.scanResults.push({ status: 'key', key: KEY });
  await tick();
  assert.equal(fs.existsSync(rejected.keyFile), false);
  rejected.flow.dispose();

  const ok = setup();
  fs.writeFileSync(ok.keyFile, JSON.stringify({ apiKey: KEY, source: 'manual' }));
  assert.equal(ok.flow.status().connected, true);
  await ok.flow.disconnect();
  assert.equal(fs.existsSync(ok.keyFile), false);
  assert.equal(ok.cleared.length, 1);
  assert.equal(ok.flow.status().connected, false);
});

test('an aborted initial load (the SPA redirecting itself to sign-in) does not end the flow', async () => {
  const { flow } = setup();
  const originalLoad = FakeWindow.prototype.loadURL;
  FakeWindow.prototype.loadURL = async function abortOnce(url) {
    this.url = 'https://dashboard.alchemy.com/signin';
    const error = new Error('ERR_ABORTED (-3) loading ' + url);
    error.errno = -3;
    throw error;
  };
  try {
    await flow.start();
    await tick();
    const state = flow.status();
    assert.notEqual(state.phase, 'error');
    assert.equal(state.phase, 'sign-in');
  } finally {
    FakeWindow.prototype.loadURL = originalLoad;
    flow.dispose();
  }
});

test('the scanner opens the existing app (an id with digits) and then saves its key', async () => {
  const { dir, keyFile, flow } = setup();
  await flow.start();
  const window = FakeWindow.created.at(-1);
  const loads = [];
  const originalLoad = window.loadURL.bind(window);
  window.loadURL = async (url) => { loads.push(url); window.url = url; return originalLoad(url); };
  window.url = 'https://dashboard.alchemy.com/apps';
  window.scanResults.push({ status: 'open-app', href: '/apps/rk9pdh1qkqowkhtv', action: 'open-app:/apps/rk9pdh1qkqowkhtv' });
  await tick();
  assert.ok(loads.includes('https://dashboard.alchemy.com/apps/rk9pdh1qkqowkhtv'), 'navigated to the app page');
  window.scanResults.push({ status: 'key', key: KEY });
  await tick();
  assert.equal(flow.status().phase, 'ready');
  assert.equal(JSON.parse(fs.readFileSync(keyFile, 'utf8')).source, 'existing');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('networks the key cannot use are saved, reported without the key, and cleared by a re-check', async () => {
  let missing = ['solana-mainnet', 'base-mainnet'];
  const { dir, keyFile, flow } = setup(async () => 'ok', async () => missing);
  await flow.start();
  const window = FakeWindow.created.at(-1);
  window.url = 'https://dashboard.alchemy.com/apps';
  window.scanResults.push({ status: 'key', key: KEY });
  await tick();
  assert.deepEqual(flow.status().missingNetworks, ['solana-mainnet', 'base-mainnet']);
  assert.equal(JSON.stringify(flow.status()).includes(KEY), false);
  missing = [];
  const after = await flow.recheck();
  assert.equal(after.connected, true);
  assert.equal(after.missingNetworks, undefined);
  assert.equal(JSON.parse(fs.readFileSync(keyFile, 'utf8')).apiKey, KEY);
  fs.rmSync(dir, { recursive: true, force: true });
});


test('every connect starts from a signed-out Alchemy session, and an open flow is not reset', async () => {
  const { dir, flow, cleared } = setup();
  await flow.start();
  assert.equal(cleared.length, 1, 'the previous Alchemy login is cleared before the window opens');
  await flow.start();
  assert.equal(cleared.length, 1, 'a second click while the window is open does not clear it again');
  flow.cancel();
  await flow.start();
  assert.equal(cleared.length, 2, 'the next connect clears again');
  flow.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});
