'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { writePrivateFile } = require('./private-state');

// Connects the user's OWN Alchemy account: the user signs in to Alchemy in an
// isolated window, then a fixed, reviewed scanner reads an existing API key or
// creates one. The key is stored owner-only on this machine and never reaches
// a renderer. If any step is not recognized the window is shown and the user
// can copy the key themselves (the dashboard also accepts a pasted key).

const START_URL = 'https://dashboard.alchemy.com/apps';
const DASHBOARD_ORIGIN = 'https://dashboard.alchemy.com';
const KEY_PATTERN = /^[A-Za-z0-9_-]{16,256}$/;
// Where the scanner may send the window: the app list, the create wizard, or one app.
const NAV_PATH = /^\/apps(?:\/new|\/[A-Za-z0-9_-]{4,64})?$/;
const SIGN_IN_PATH = /^\/(?:signin|sign-in|login|signup|sign-up|auth)(?:\/|$)/i;
// Alchemy's own hosts, plus the identity providers its sign-in offers. Only
// the exact origins below are reachable; a lookalike host is never loaded.
const ALCHEMY_HOST = /^(?:[a-z0-9-]+\.)*alchemy\.com$/;
const SSO_ORIGINS = new Set([
  // Google's sign-in hops through these (cookie sync, security checkup, recovery).
  'https://accounts.google.com',
  'https://accounts.youtube.com',
  'https://myaccount.google.com',
  'https://gds.google.com',
  'https://github.com',
  'https://appleid.apple.com',
  'https://idmsa.apple.com',
]);
const COUNTRY_GOOGLE = /^https:\/\/accounts\.google\.(?:com?\.[a-z]{2}|[a-z]{2,3})$/;
const DEADLINE = 5 * 60_000;
// Time spent typing a password or 2FA code is the user's, not a stall, so the
// deadline moves while they sign in, up to this overall cap.
const MAX_TOTAL = 20 * 60_000;
const SCAN_INTERVAL = 1_500;
// With no progress for this long the user is shown the page to copy the key
// themselves, instead of the flow guessing at a page it does not recognize.
const STALL_LIMIT = 40_000;
// The one Alchemy app this feature owns: found by this exact name, or created.
const APP_NAME = 'SW';
// Card titles in Alchemy's "Choose chains" step for the networks the managed RPC
// uses (Ethereum, OP, BNB, Polygon, Base, Arbitrum, Avalanche, Solana).
const CHAIN_CARDS = Object.freeze(['Solana', 'Ethereum', 'OP Mainnet', 'Polygon PoS', 'Arbitrum', 'Base', 'Avalanche', 'BNB Smart Chain']);
// The networks the dashboard's managed RPC uses. An existing Alchemy app only
// has the networks its owner enabled, so each is probed after the key is found.
const MANAGED_NETWORKS = Object.freeze([
  ['eth-mainnet', 'eth_blockNumber'], ['opt-mainnet', 'eth_blockNumber'], ['bnb-mainnet', 'eth_blockNumber'],
  ['polygon-mainnet', 'eth_blockNumber'], ['base-mainnet', 'eth_blockNumber'], ['arb-mainnet', 'eth_blockNumber'],
  ['avax-mainnet', 'eth_blockNumber'], ['solana-mainnet', 'getSlot'],
]);
const NETWORK_ID = /^[a-z0-9-]{3,40}$/;

const isAbortedLoad = (error) => error?.errno === -3 || /ERR_ABORTED/.test(String(error?.message || ''));

function originOf(raw) {
  try {
    const url = new URL(raw);
    return url.username || url.password ? '' : url.origin;
  } catch { return ''; }
}

function allowedOrigin(origin) {
  if (!origin.startsWith('https://')) return false;
  if (SSO_ORIGINS.has(origin) || COUNTRY_GOOGLE.test(origin)) return true;
  return ALCHEMY_HOST.test(origin.slice('https://'.length));
}

/** A key from a bare value or a pasted `…g.alchemy.com/v2/<key>` endpoint, else ''. */
function normalizeKey(raw) {
  if (typeof raw !== 'string') return '';
  const text = raw.trim();
  const fromUrl = text.match(/^https:\/\/[a-z0-9-]+\.g\.alchemy\.com\/v2\/([A-Za-z0-9_-]{16,256})\/?$/i)?.[1];
  const candidate = fromUrl ?? text;
  return KEY_PATTERN.test(candidate) ? candidate : '';
}

/**
 * Runs inside the Alchemy page. Pure DOM reads plus at most one click or one
 * form fill per call, reported back as `action` so the host never repeats it.
 * The flow uses ONE app of its own (named `appName`): it finds that app, or
 * creates it through Alchemy's "Create new app" wizard with the networks the
 * dashboard needs, and only ever reads the key of that app.
 * Returns plain JSON: { status, key?, href?, action? }.
 */
function pageScan(attempted, appName, chains) {
  const did = (name) => attempted.indexOf(name) !== -1;
  const cells = (el) => ((el.innerText || '') + '').split(/[\t\n]+/).map((part) => part.trim()).filter(Boolean);
  const visible = (el) => {
    const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 1, height: 1 };
    return rect.width > 0 && rect.height > 0 && !el.disabled;
  };
  // Icon-only buttons carry their name in aria-label/title, not as visible text.
  const labelOf = (el) => ((el.innerText || el.textContent || (el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('title'))) || '') + '').trim();
  const byLabel = (pattern) => Array.from(document.querySelectorAll('button, a[role="button"], [role="tab"]'))
    .find((el) => visible(el) && pattern.test(labelOf(el)));
  const path = location.pathname;
  const appPage = /^\/apps\/([A-Za-z0-9_-]{4,64})(?:\/|$)/.exec(path);

  // ---- On an app page: only the flow's own app is read.
  if (appPage) {
    const picker = Array.from(document.querySelectorAll('button'))
      .map((el) => (el.getAttribute('aria-label') || ''))
      .find((label) => label.indexOf('Select app: ') === 0);
    if (!picker) return { status: 'loading-app' };
    if (picker !== 'Select app: ' + appName) return { status: 'other-app', href: '/apps', action: 'leave-app:' + appPage[1] };
    const bareKey = /^[A-Za-z0-9_-]{20,64}$/;
    const sources = [];
    for (const node of Array.from(document.querySelectorAll('input, textarea'))) {
      if (typeof node.value !== 'string' || !node.value) continue;
      // The revealed key sits alone in a field whose label ("API Key") is on a
      // nearby ancestor, so a bare value only counts with that label close by.
      const value = node.value.trim();
      if (bareKey.test(value)) {
        let box = node;
        for (let depth = 0; depth < 3 && box; depth += 1) {
          box = box.parentElement;
          const near = (box && box.innerText) || '';
          if (near.length < 200 && /api[\s_-]*key/i.test(near)) return { status: 'key', key: value };
        }
      }
      sources.push(node.value);
    }
    for (const node of Array.from(document.querySelectorAll('a[href]'))) {
      if (typeof node.href === 'string' && node.href.indexOf('.g.alchemy.com/v2/') !== -1) sources.push(node.href);
    }
    sources.push((document.body && document.body.innerText) || '');
    for (const source of sources) {
      const match = source.match(/\.g\.alchemy\.com\/v2\/([A-Za-z0-9_-]{20,64})/i) || source.match(/api[\s_-]*key\W{0,12}([A-Za-z0-9_-]{20,64})\b/i);
      if (match && match[1]) return { status: 'key', key: match[1] };
    }
    // A click that lands while the page is still hydrating is ignored, so the
    // reveal is retried a few times; once shown the button reads "Hide API key".
    const reveal = byLabel(/^(?:show|view)\s+api\s*key$/i);
    if (reveal) {
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        if (!did('reveal-key:' + attempt)) { reveal.click(); return { status: 'revealing-key', action: 'reveal-key:' + attempt }; }
      }
    }
    return { status: 'unrecognized' };
  }

  // ---- The app list: find the flow's app, or head to the create wizard.
  if (path === '/apps' || path === '/apps/') {
    const row = Array.from(document.querySelectorAll('tr')).find((tr) => cells(tr)[0] === appName && tr.querySelector('a[href^="/apps/"]'));
    if (row) {
      const href = Array.from(row.querySelectorAll('a[href^="/apps/"]')).map((a) => a.getAttribute('href')).find((h) => /^\/apps\/[A-Za-z0-9_-]{4,64}$/.test(h || ''));
      if (href) return { status: 'open-app', href, action: 'open-app:' + href };
    }
    if (!document.querySelector('a[href="/apps/new"]')) return { status: 'loading-list' };
    // The list may still be filling in, and creating an app has a real effect on
    // the user's account: only conclude "no such app" after three looks.
    if (!did('no-app-seen:1')) return { status: 'no-app-yet', action: 'no-app-seen:1' };
    if (!did('no-app-seen:2')) return { status: 'no-app-yet', action: 'no-app-seen:2' };
    return { status: 'opening-create', href: '/apps/new', action: 'open-create' };
  }

  // ---- The create wizard: 1 name -> 2 chains -> 3 services (Create app).
  if (path === '/apps/new') {
    const createButton = byLabel(/^create\s+app$/i);
    if (createButton) {
      if (!did('submit-create')) { createButton.click(); return { status: 'creating-app', action: 'submit-create' }; }
      return { status: 'waiting-for-app' };
    }
    const nextButton = byLabel(/^next$/i);
    const cards = Array.from(document.querySelectorAll('button[data-state]'))
      .filter((el) => el.getAttribute('data-state') === 'on' || el.getAttribute('data-state') === 'off');
    if (cards.length >= 10) {
      for (let index = 0; index < chains.length; index += 1) {
        const card = cards.find((el) => cells(el).filter((line) => line !== 'Full platform support')[0] === chains[index]);
        if (card && card.getAttribute('data-state') === 'off' && !did('chain:' + index)) {
          card.click();
          return { status: 'selecting-chains', action: 'chain:' + index };
        }
      }
      if (nextButton && !did('next-chains')) { nextButton.click(); return { status: 'chains-done', action: 'next-chains' }; }
      return { status: 'waiting-chains' };
    }
    const nameInput = document.querySelector('input[name="name"]');
    if (nameInput && visible(nameInput)) {
      if (nameInput.value !== appName) {
        if (did('fill-name')) return { status: 'waiting-name' };
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        if (setter && setter.set) setter.set.call(nameInput, appName); else nameInput.value = appName;
        nameInput.dispatchEvent(new Event('input', { bubbles: true }));
        return { status: 'filled-name', action: 'fill-name' };
      }
      if (nextButton && !did('next-name')) { nextButton.click(); return { status: 'name-done', action: 'next-name' }; }
    }
    return { status: 'unrecognized' };
  }

  // Anywhere else (dashboard home, a product page): go to the app list.
  return { status: 'to-app-list', href: '/apps', action: 'go-apps:' + (attempted.length < 8 ? attempted.length : 8) };
}

function scanExpression(attempted) {
  return `(${pageScan.toString()})(${JSON.stringify([...attempted])}, ${JSON.stringify(APP_NAME)}, ${JSON.stringify(CHAIN_CARDS)})`;
}

function createAlchemyAccountSetup({
  BrowserWindow,
  session,
  partition = 'persist:alchemy-account-setup',
  keyFile,
  verifyKey = defaultVerifyKey,
  probeNetworks = defaultProbeNetworks,
  logFile,
}) {
  if (typeof BrowserWindow !== 'function' || !session?.fromPartition || !keyFile) {
    throw new Error('Alchemy connection requires Electron window, session and key-file owners.');
  }
  let flow;

  function note(event, detail = '') {
    try {
      if (!logFile) return;
      const safe = /^[A-Za-z0-9:._ =/,-]{0,120}$/.test(String(detail)) ? ` ${detail}` : '';
      fs.mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
      fs.appendFileSync(logFile, `${new Date().toISOString()} ${event}${safe}\n`, { mode: 0o600 });
    } catch { /* logging must never affect the flow */ }
  }

  function readStored() {
    try {
      const stat = fs.lstatSync(keyFile);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) return null;
      const parsed = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
      return normalizeKey(parsed?.apiKey) ? {
        source: parsed.source,
        missingNetworks: Array.isArray(parsed.missingNetworks) ? parsed.missingNetworks.filter((id) => NETWORK_ID.test(String(id))).slice(0, 16) : [],
      } : null;
    } catch { return null; }
  }

  function status() {
    const stored = readStored();
    const phase = flow?.phase ?? 'idle';
    return {
      connected: !!stored,
      ...(stored?.source ? { source: stored.source } : {}),
      ...(stored?.missingNetworks?.length ? { missingNetworks: stored.missingNetworks } : {}),
      phase,
      // Which stage the automatic flow is at (a fixed label, never page content).
      ...((phase === 'preparing' || phase === 'fallback') && flow.lastStep ? { step: flow.lastStep } : {}),
      ...(phase === 'error' && flow.reason ? { reason: flow.reason } : {}),
    };
  }

  function clear(current) {
    if (!current) return;
    clearInterval(current.timer);
    const window = current.window;
    current.window = null;
    if (window && !window.isDestroyed()) window.destroy();
  }

  function finish(current, phase, reason) {
    if (current !== flow) return;
    note('finish', `${phase}${reason ? ' reason=' + reason : ''} from=${current.phase}`);
    current.phase = phase;
    if (phase === 'error' && /^[a-z0-9:-]{1,60}$/.test(reason || '')) current.reason = reason;
    clear(current);
  }

  // The window is never hide()-den while the flow works: Chromium stops rendering
  // a hidden window, and Alchemy's lazy lists (the chain cards) then never load,
  // which stalled the flow for 40s. Instead it stays "shown" but invisible, and
  // click-through, so it cannot be seen, focused or interacted with.
  function show(current) {
    const window = current?.window;
    if (!window || window.isDestroyed()) return;
    window.setOpacity(1);
    window.setIgnoreMouseEvents(false);
    window.setFocusable(true);
    window.show();
    window.focus();
  }

  function conceal(current) {
    const window = current?.window;
    if (!window || window.isDestroyed()) return;
    window.setOpacity(0);
    window.setIgnoreMouseEvents(true);
    window.setFocusable(false);
    window.showInactive();
  }

  /** Hand the page to the user: the scanner stops guessing, they copy the key. */
  function fallback(current, reason) {
    if (current !== flow || current.phase === 'fallback') return;
    note('fallback', reason);
    current.phase = 'fallback';
    current.reason = reason;
    show(current);
  }

  async function accept(current, rawKey, source) {
    const key = normalizeKey(rawKey);
    if (!key) return false;
    const verdict = await verifyKey(key);
    if (current !== flow || !current.window) return false;
    if (verdict === 'invalid') { note('key-rejected'); return false; }
    const missingNetworks = await probeNetworks(key).catch(() => []);
    if (current !== flow || !current.window) return false;
    writePrivateFile(keyFile, `${JSON.stringify({ apiKey: key, source, missingNetworks, savedAt: new Date().toISOString() })}\n`, { encoding: 'utf8' });
    note('key-saved', `source=${source} missing=${missingNetworks.length}`);
    finish(current, 'ready');
    return true;
  }

  async function scan(current) {
    if (current !== flow || current.scanning || !current.window || current.window.isDestroyed()) return;
    if (Date.now() > current.deadline) return finish(current, 'error', 'deadline');
    const contents = current.window.webContents;
    const url = contents.getURL();
    const origin = originOf(url);
    if (!origin || contents.isLoadingMainFrame?.()) return;
    let pathname = '';
    try { pathname = new URL(url).pathname; } catch { return; }
    // Signing in (Alchemy's form, or an identity provider) is the user's step.
    if (origin !== DASHBOARD_ORIGIN || SIGN_IN_PATH.test(pathname)) {
      if (current.phase !== 'sign-in') { current.phase = 'sign-in'; note('phase', 'sign-in'); show(current); }
      current.stallSince = Date.now();
      current.deadline = Math.min(Date.now() + DEADLINE, current.startedAt + MAX_TOTAL);
      return;
    }
    if (current.phase === 'fallback') {
      // The user may copy the key by hand; still pick it up if it appears.
    } else if (current.phase !== 'preparing') {
      current.phase = 'preparing';
      note('phase', 'preparing');
      conceal(current);
      current.stallSince = Date.now();
    }
    current.scanning = true;
    try {
      const raw = await contents.executeJavaScript(scanExpression(current.attempts), true);
      if (current !== flow || !current.window) return;
      const step = typeof raw?.status === 'string' && /^[a-z-]{1,40}$/.test(raw.status) ? raw.status : 'unknown';
      if (step !== current.lastStep) { current.lastStep = step; note('step', step); }
      if (step === 'key') {
        const source = current.createdByUs ? 'auto' : 'existing';
        if (await accept(current, raw.key, source)) return;
      }
      // An action already taken is not progress (and is never replayed), so a
      // page that keeps asking for the same step ends in the fallback below.
      if (typeof raw?.action === 'string' && /^[A-Za-z0-9:/_-]{1,100}$/.test(raw.action)
        && !current.attempts.has(raw.action) && current.attempts.size < 64) {
        current.attempts.add(raw.action);
        current.stallSince = Date.now();
        if (raw.action === 'submit-create') current.createdByUs = true;
        if (typeof raw.href === 'string' && NAV_PATH.test(raw.href)) {
          void current.window.loadURL(DASHBOARD_ORIGIN + raw.href).catch((error) => { if (!isAbortedLoad(error)) fallback(current, 'load-failed'); });
        }
      } else if (Date.now() - current.stallSince > STALL_LIMIT) {
        fallback(current, 'stalled:' + step);
      }
    } catch {
      if (current === flow && current.window && !current.window.webContents.isLoadingMainFrame?.()) {
        current.scanFailures += 1;
        if (current.scanFailures >= 4) fallback(current, 'scanner-failed');
      }
    } finally {
      current.scanning = false;
    }
  }

  async function start() {
    if (flow?.window && !flow.window.isDestroyed()) { show(flow); return status(); }
    const current = {
      phase: 'preparing', attempts: new Set(), scanning: false, scanFailures: 0,
      deadline: Date.now() + DEADLINE, startedAt: Date.now(), stallSince: Date.now(), createdByUs: false,
    };
    flow = current;
    // Every connect starts signed out, so the user picks the Alchemy account
    // (and the key) on purpose instead of silently reusing an earlier login.
    await clearSignIn();
    if (flow !== current) return status();
    const window = new BrowserWindow({
      width: 1180, height: 820, minWidth: 640, minHeight: 560,
      title: 'Cortex · Alchemy', show: false, autoHideMenuBar: true,
      webPreferences: { partition, contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false, webSecurity: true },
    });
    current.window = window;
    const contents = window.webContents;
    window.setMenu?.(null);
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.setWindowOpenHandler(({ url }) => {
      if (allowedOrigin(originOf(url))) void window.loadURL(url).catch((error) => { if (!isAbortedLoad(error)) fallback(current, 'load-failed'); });
      return { action: 'deny' };
    });
    const guard = (event, url) => { if (!allowedOrigin(originOf(url))) { note('rejected-origin', originOf(url).replace(/^https?:\/\//, '') || 'invalid'); event.preventDefault(); } };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
    window.on('closed', () => {
      if (current.window === window) { current.window = null; finish(current, current.phase === 'ready' ? 'ready' : 'error', 'window-closed'); }
    });
    note('start', `platform=${process.platform}`);
    current.timer = setInterval(() => { void scan(current); }, SCAN_INTERVAL);
    current.timer.unref?.();
    // The dashboard is a single-page app that redirects itself to sign-in while
    // loading, which Electron reports as an aborted load (-3). That is a normal
    // redirect, not a failure; the scan loop carries on from wherever it lands.
    void window.loadURL(START_URL).catch((error) => {
      if (isAbortedLoad(error)) { note('load-aborted'); return; }
      note('load-error', String(error?.code ?? error?.errno ?? 'unknown'));
      finish(current, 'error', 'load-failed');
    });
    contents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) note('load-failed', `code=${code}`);
    });
    contents.on('did-navigate', (_event, url) => { note('navigate', originOf(url).replace(/^https:\/\//, '') || 'invalid'); });
    return status();
  }

  function cancel() {
    if (flow) { clear(flow); flow = undefined; }
    return status();
  }

  /** Probe the saved key's networks again, e.g. after the user enabled more of them. */
  async function recheck() {
    let stored;
    try { stored = JSON.parse(fs.readFileSync(keyFile, 'utf8')); } catch { return status(); }
    const key = normalizeKey(stored?.apiKey);
    if (!key) return status();
    const missingNetworks = await probeNetworks(key).catch(() => stored.missingNetworks ?? []);
    writePrivateFile(keyFile, `${JSON.stringify({ ...stored, apiKey: key, missingNetworks, checkedAt: new Date().toISOString() })}\n`, { encoding: 'utf8' });
    note('rechecked', `missing=${missingNetworks.length}`);
    return status();
  }

  /** Forget the Alchemy sign-in (cookies, storage) kept in this flow's own partition. */
  async function clearSignIn() {
    try {
      const store = session.fromPartition(partition);
      await store.clearStorageData?.();
      await store.clearCache?.();
      note('session-cleared');
    } catch { /* signing in again is best effort */ }
  }

  /** Forget the key and the Alchemy sign-in, so the next connect asks for an account. */
  async function disconnect() {
    cancel();
    fs.rmSync(keyFile, { force: true });
    await clearSignIn();
    note('disconnected');
    return status();
  }

  return { start, status, cancel, disconnect, recheck, dispose() { cancel(); } };
}

/** `invalid` only on an explicit auth rejection; a network error never blocks saving. */
async function defaultVerifyKey(key) {
  try {
    const response = await fetch(`https://eth-mainnet.g.alchemy.com/v2/${key}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    });
    return response.status === 401 || response.status === 403 ? 'invalid' : 'ok';
  } catch {
    return 'unknown';
  }
}

/**
 * Networks the key cannot use. Alchemy answers 403 "… is not enabled for this
 * app" for a disabled network; any other outcome (including a network error)
 * is not reported as missing, so a flaky connection never raises a false alarm.
 */
async function defaultProbeNetworks(key) {
  const results = await Promise.all(MANAGED_NETWORKS.map(async ([network, method]) => {
    try {
      const response = await fetch(`https://${network}.g.alchemy.com/v2/${key}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }),
        redirect: 'error',
        signal: AbortSignal.timeout(8_000),
      });
      if (response.status !== 403) return null;
      const text = (await response.text()).slice(0, 400);
      return /not enabled/i.test(text) ? network : null;
    } catch { return null; }
  }));
  return results.filter(Boolean);
}

module.exports = { createAlchemyAccountSetup, MANAGED_NETWORKS, normalizeKey, pageScan, scanExpression, allowedOrigin };
