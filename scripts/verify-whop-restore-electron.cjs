// Actual Electron session/cookie events and a mounted React restore hook in a
// disposable profile. Whop pages are local protocol fixtures, never accounts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

if (!process.versions.electron) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-whop-renderer-build-'));
  const repo = path.resolve(__dirname, '..');
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(scratch, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const entry = path.join(scratch, 'fixture.tsx');
  fs.writeFileSync(entry, `
    import React, { useEffect, useState } from ${JSON.stringify(require.resolve('react'))};
    import { createRoot } from ${JSON.stringify(require.resolve('react-dom/client'))};
    import { useWhopPurchaseRestore } from ${JSON.stringify(path.join(repo, 'components/appstore/useWhopPurchaseRestore.ts'))};
    import { apiClient } from ${JSON.stringify(path.join(repo, 'lib/api-client.ts'))};
    const calls = []; let resolveStart; let resolveCapture; let defer = false; let deferCapture = false; let restored = 0;
    let snapshot = { running: true, url: 'https://whop.com/login/', activePageId: 'fixture-page',
      whopPurchaseRestore: { id: '11111111-1111-1111-1111-111111111111', pageId: 'fixture-page', phase: 'waiting-for-login' },
      version: 1, title: 'Login', viewport: { width: 800, height: 600 }, contextItems: [] };
    apiClient.post = async (url, body) => {
      calls.push({ url, action: body.action, restoreId: body.restoreId });
      if (body.action === 'start-whop-purchase-restore') {
        if (defer) return new Promise(resolve => { resolveStart = () => resolve(snapshot); });
        return snapshot;
      }
      if (body.action === 'capture-whop-license') {
        if (deferCapture) return new Promise(resolve => { resolveCapture = () => resolve({ candidates: ['fixture-old-license-123'] }); });
        return { candidates: ['fixture-license-123'] };
      }
      return { subscribed: true };
    };
    const root = createRoot(document.getElementById('root'));
    function Harness() {
      const [visible, setVisible] = useState(true);
      const flow = useWhopPurchaseRestore({ browserVisible: visible, onOpened: () => setVisible(true), onRestored: () => { restored++; } });
      useEffect(() => { window.fixture = { begin: flow.begin, consume: flow.consumeSnapshot,
        close: () => setVisible(false), cancel: flow.cancel, calls, get restored() { return restored; },
        defer: () => { defer = true; }, release: () => resolveStart?.(), unmount: () => root.unmount(), snapshot }; });
      useEffect(() => { window.fixture.deferCapture = () => { deferCapture = true; }; window.fixture.resumeCapture = () => { deferCapture = false; resolveCapture?.(); }; });
      return <div>Private restore hook fixture</div>;
    }
    root.render(<Harness />);
  `);
  const bundle = path.join(scratch, 'fixture.js');
  execFileSync('bun', ['build', entry, '--target=browser', '--outfile', bundle,
    '--define', 'process.env.NODE_ENV="development"',
    '--define', 'process.env.NEXT_PUBLIC_API_URL=""',
    '--define', 'process.env.NEXT_PUBLIC_APP_PRODUCT_ID="cortex"', '--define', 'process.env.APP_PRODUCT_ID="cortex"'], { cwd: repo, stdio: 'pipe' });
  fs.writeFileSync(path.join(scratch, 'fixture.html'), [
    '<div id="root"></div>',
    '<script>globalThis.process={env:{},nextTick:(callback,...args)=>queueMicrotask(()=>callback(...args))}</script>',
    '<script src="fixture.js"></script>',
  ].join(''));
  const child = spawn(require('electron'), [__filename, scratch, ...process.argv.slice(2)], {
    stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true,
    env: { ...process.env, NODE_ENV: 'development' },
  });
  let passed = false;
  const kill = () => {
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(-child.pid, 'SIGKILL');
    } catch {}
  };
  const timeout = setTimeout(() => { kill(); process.exitCode = 1; }, 60000);
  child.stdout.on('data', (chunk) => { process.stdout.write(chunk); if (chunk.toString().includes('Whop restore native assertions passed.')) passed = true; });
  child.stderr.on('data', (chunk) => process.stderr.write(chunk));
  child.on('exit', (code) => {
    clearTimeout(timeout);
    if (passed && code === 0) fs.rmSync(scratch, { recursive: true, force: true });
    else console.error(`Whop renderer fixture retained: ${scratch}`);
    process.exitCode = passed && code === 0 ? 0 : 1;
  });
  child.on('error', (error) => { console.error(error); kill(); process.exitCode = 1; });
} else {
  const { app, BrowserWindow, WebContentsView, ipcMain, session } = require('electron');
  const build = process.argv[2];
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-whop-native-'));
  app.setPath('userData', scratch);
  process.env.APP_BROWSER_PARTITION = 'cortex-whop-private-fixture';
  const packagedAt = process.argv.indexOf('--packaged-app');
  const packagedApp = packagedAt >= 0 ? process.argv[packagedAt + 1] : null;
  const packagedResources = packagedApp ? (packagedApp.endsWith('.app')
    ? path.join(packagedApp, 'Contents', 'Resources') : path.join(packagedApp, 'resources')) : null;
  const controllerPath = packagedResources
    ? path.join(packagedResources, 'app.asar', 'electron', 'internal-browser-main.js')
    : path.join(__dirname, '..', 'electron', 'internal-browser-main.js');
  if (packagedResources) {
    assert(fs.readFileSync(path.join(packagedResources, 'app.asar', 'electron', 'whop-purchase-restore.js'))
      .equals(fs.readFileSync(path.join(__dirname, '..', 'electron', 'whop-purchase-restore.js'))), 'Packaged Whop controller must match the final source');
    console.log('Packaged Whop controller source verified.');
  }
  const { createInternalBrowserController } = require(controllerPath);
  const { capturePlan } = require('../electron/whop-license-capture');
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function until(predicate) { for (let i = 0; i < 150; i++) { if (await predicate()) return; await delay(20); } throw new Error('Native restore condition timed out'); }
  async function main() {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
    win.webContents.on('console-message', (event) => {
      if (event?.level === 'error') console.error('Fixture renderer:', event.message);
    });
    win.webContents.on('did-fail-load', (_event, code, description) => {
      console.error(`Fixture renderer load failed (${code}): ${description}`);
    });
    const controller = createInternalBrowserController({ BrowserWindow, WebContentsView, ipcMain, session, getMainWindow: () => win, storageDir: scratch });
    const ses = session.fromPartition(process.env.APP_BROWSER_PARTITION);
    const requests = [];
    const liveLogin = process.argv.includes('--live-login');
    if (!liveLogin) await ses.protocol.handle('https', (request) => {
      const url = new URL(request.url); requests.push(url.origin + url.pathname);
      if (url.pathname === '/core/app/launch/') return new Response('', { status: 307, headers: { Location: url.searchParams.get('redirect') } });
      return new Response(`<title>Whop native fixture</title><p>${url.pathname === '/login/' ? 'Whop sign-in fixture' : 'License fixture'}</p>`, { headers: { 'Content-Type': 'text/html' } });
    });
    const bridge = await controller.startBridge();
    async function command(action, args = {}) {
      const response = await fetch(bridge, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...args }) });
      const body = await response.json(); if (!response.ok) throw Object.assign(new Error(body.error), { status: response.status }); return body;
    }
    async function snapshot() { return (await fetch(bridge)).json(); }
    const setCookie = (name) => ses.cookies.set({ url: 'https://whop.com', domain: '.whop.com', name, value: 'native-fixture-cookie', path: '/', secure: true, httpOnly: true, expirationDate: Date.now() / 1000 + 3600 });
    try {
      const first = await command('start-whop-purchase-restore', { productId: 'cortex' });
      assert(first.whopPurchaseRestore.id, 'Start returns a cancellable scope before navigation settles');
      await until(async () => new URL((await snapshot()).url || 'about:blank').pathname === '/login/');
      assert.equal((await snapshot()).whopPurchaseRestore.phase, 'waiting-for-login');
      if (liveLogin) {
        const page = require('electron').webContents.fromId(Number(first.activePageId));
        await until(() => page.executeJavaScript(`Boolean(document.querySelector('input[type="email"], input[autocomplete="email"]')) || /sign in|log in|continue with/i.test(document.body?.innerText || '')`).catch(() => false));
        const proof = await page.executeJavaScript(`({ title: document.title, is404: /404|this page could not be found/i.test(document.body?.innerText || ''), emailField: Boolean(document.querySelector('input[type="email"], input[autocomplete="email"]')) })`);
        assert.equal(proof.is404, false);
        assert.equal((await snapshot()).whopPurchaseRestore.phase, 'waiting-for-login');
        console.log('Live anonymous Whop login form:', proof);
        console.log('Whop restore native assertions passed. Empty real Electron session opens the public Whop sign-in form; no account or credentials used.');
        return;
      }
      assert(!requests.some((url) => url.startsWith('https://software.apps.whop.com/')));
      await setCookie('whop-core.access-token'); await delay(50);
      assert.equal((await snapshot()).whopPurchaseRestore.phase, 'waiting-for-login');
      await setCookie('whop-core.uid-token');
      await until(async () => (await snapshot()).whopPurchaseRestore.phase === 'license-ready');
      const ready = await snapshot();
      assert.equal(ready.url, capturePlan('cortex').captureUrl);
      assert(!JSON.stringify(ready).includes('native-fixture-cookie'));
      const second = await command('start-whop-purchase-restore', { productId: 'w3i' });
      await until(async () => (await snapshot()).whopPurchaseRestore.id === second.whopPurchaseRestore.id && (await snapshot()).whopPurchaseRestore.phase === 'license-ready');
      assert.equal((await snapshot()).url, capturePlan('w3i').captureUrl);
      await assert.rejects(command('start-whop-purchase-restore', { productId: 'cortex', url: 'https://evil.invalid' }), (error) => error.status === 400);
      await ses.clearStorageData({ storages: ['cookies'] });
      const waiting = await command('start-whop-purchase-restore', { productId: 'cortex' });
      await command('stop');
      await setCookie('whop-core.access-token'); await setCookie('whop-core.uid-token'); await delay(80);
      assert.equal((await snapshot()).running, false);
      assert.equal((await snapshot()).whopPurchaseRestore.phase, 'cancelled');

      // Mounted effects and callbacks of the extracted renderer feature.
      await win.loadFile(path.join(build, 'fixture.html'));
      const evaluate = (source) => win.webContents.executeJavaScript(source, true);
      await until(() => evaluate('Boolean(window.fixture)'));
      await evaluate('window.fixture.begin()');
      assert.equal(await evaluate('window.fixture.consume(window.fixture.snapshot)'), true, 'Login is suppressed from chat context');
      await evaluate('window.fixture.close()');
      await until(() => evaluate('window.fixture.calls.some(call => call.action === "cancel-whop-purchase-restore")'));
      assert.equal(await evaluate('window.fixture.consume(window.fixture.snapshot)'), true, 'Cancelled sign-in remains private context');
      await evaluate('window.fixture.begin()');
      const before = await evaluate('window.fixture.calls.length');
      assert.equal(await evaluate('window.fixture.consume({ ...window.fixture.snapshot, url: "https://example.com", activePageId: "another-tab" })'), false);
      assert.equal(await evaluate('window.fixture.calls.length'), before, 'Other tabs do not trigger license capture');
      const requestsBeforeReady = await evaluate('window.fixture.calls.length');
      await evaluate('window.fixture.consume({ ...window.fixture.snapshot, url: "https://software.apps.whop.com/exp_UVtS1YqNEhUNTC/app" })');
      assert.equal(await evaluate('window.fixture.calls.length'), requestsBeforeReady, 'A stale license page is not scanned before cookie preflight succeeds');
      await evaluate('window.fixture.consume({ ...window.fixture.snapshot, url: "https://software.apps.whop.com/exp_UVtS1YqNEhUNTC/app", whopPurchaseRestore: { ...window.fixture.snapshot.whopPurchaseRestore, phase: "license-ready" } })');
      await until(() => evaluate('window.fixture.restored === 1'));
      await evaluate('window.fixture.begin()');
      await evaluate('window.fixture.deferCapture(); window.fixture.consume({ ...window.fixture.snapshot, url: "https://software.apps.whop.com/exp_UVtS1YqNEhUNTC/app", whopPurchaseRestore: { ...window.fixture.snapshot.whopPurchaseRestore, phase: "license-ready" } })');
      await evaluate('window.fixture.cancel(); window.fixture.begin()');
      await evaluate('window.fixture.resumeCapture(); window.fixture.consume({ ...window.fixture.snapshot, url: "https://software.apps.whop.com/exp_UVtS1YqNEhUNTC/app", whopPurchaseRestore: { ...window.fixture.snapshot.whopPurchaseRestore, phase: "license-ready" } })');
      await until(() => evaluate('window.fixture.restored === 2'));
      await evaluate('window.fixture.begin()');
      await evaluate('window.fixture.unmount()');
      assert(await evaluate('window.fixture.calls.filter(call => call.action === "cancel-whop-purchase-restore").length') >= 2);
      console.log('Whop restore native assertions passed. Real Electron cookies/bridge/redirect, isolation, Stop and mounted React lifecycle; local page fixtures only.');
    } finally {
      controller.stopBridge(); win.destroy(); if (!liveLogin) await ses.protocol.unhandle('https'); fs.rmSync(scratch, { recursive: true, force: true });
    }
  }
  const timeout = setTimeout(() => { console.error('Whop native fixture timed out'); app.exit(1); }, 45000);
  app.whenReady().then(main).then(() => { clearTimeout(timeout); app.exit(0); }).catch((error) => { console.error(error); clearTimeout(timeout); app.exit(1); });
}
