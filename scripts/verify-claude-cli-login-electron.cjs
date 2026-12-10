const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

// Own the fixture process tree so live provider documents cannot leave an
// Electron instance behind when Windows native shutdown stalls.
if (!process.versions.electron) {
  const child = spawn(require('electron'), [__filename, ...process.argv.slice(2)], {
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    detached: process.platform !== 'win32',
  });
  let assertionsPassed = false;
  let output = '';
  let cleanup;
  let completed = false;
  const killFixture = () => {
    try {
      if (process.platform === 'win32') {
        execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      } else {
        process.kill(-child.pid, 'SIGKILL');
      }
      return true;
    } catch {
      try { process.kill(child.pid, 0); } catch (error) { if (error.code === 'ESRCH') return true; }
      console.error('Could not terminate the owned native fixture');
      return false;
    }
  };
  const finish = code => {
    if (completed) return;
    completed = true;
    clearTimeout(timeout);
    clearTimeout(cleanup);
    process.exitCode = code;
  };
  child.stdout.on('data', chunk => {
    process.stdout.write(chunk);
    output = (output + chunk.toString()).slice(-2000);
    if (!assertionsPassed && output.includes('Native login fixture assertions passed.')) {
      assertionsPassed = true;
      cleanup = setTimeout(() => {
        console.log('Closing owned fixture after native shutdown grace period.');
        finish(killFixture() ? 0 : 1);
      }, 1500);
    }
  });
  child.stderr.on('data', chunk => process.stderr.write(chunk));
  child.once('error', error => { console.error(error); finish(1); });
  child.once('exit', code => finish(assertionsPassed && code === 0 ? 0 : 1));
  const timeout = setTimeout(() => {
    console.error('Native login fixture timed out before completing assertions');
    killFixture();
    finish(1);
  }, 45000);
} else {
const { app, BrowserWindow, WebContentsView, ipcMain, session, webContents } = require('electron');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-login-electron-'));
app.setPath('userData', scratch);
process.env.APP_BROWSER_PARTITION = 'claude-login-electron-fixture';
const { createInternalBrowserController, __browserTestUtils } = require('../electron/internal-browser-main');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
// Exercise real native windows without displaying fixture popups to the user.
class HiddenWindow extends BrowserWindow {
  constructor(options) { super({ ...options, show: false }); }
  show() {}
  focus() {}
}

async function main() {
  const elevenLabsVoiceFlow = { provider: 'elevenlabs', pageId: 'elevenlabs' };
  const elevenLabsPage = { id: 'elevenlabs', url: 'https://elevenlabs.io/app/sign-in' };
  assert.equal(__browserTestUtils.shouldKeepElevenLabsLoginHandlerInTab(
    null,
    elevenLabsPage,
    'https://elevenlabs.io/__/auth/handler?providerId=google.com',
  ), true);
  assert.equal(__browserTestUtils.shouldKeepElevenLabsLoginHandlerInTab(
    null,
    { id: 'elevenlabs', url: 'https://elevenlabs.io/app/sign-in' },
    'https://auth.elevenlabs.io/__/auth/handler',
  ), false, 'the sessionStorage exception never crosses origins');
  assert.equal(__browserTestUtils.shouldKeepElevenLabsLoginHandlerInTab(
    null,
    { id: 'elevenlabs', url: 'http://elevenlabs.io/app/sign-in' },
    'http://elevenlabs.io/__/auth/handler',
  ), false, 'the sessionStorage exception requires HTTPS');
  assert.equal(__browserTestUtils.shouldKeepElevenLabsLoginHandlerInTab(
    elevenLabsVoiceFlow,
    elevenLabsPage,
    'https://elevenlabs.io/__/auth/handler?providerId=google.com',
  ), false, 'the fixed Voice flow never uses the ordinary in-tab handler exception');
  assert.equal(__browserTestUtils.shouldOpenElevenLabsVoiceKeyLoginInPopup(
    elevenLabsVoiceFlow,
    elevenLabsPage,
    'https://elevenlabs.io/__/auth/handler?providerId=google.com',
  ), true, 'the fixed Voice flow keeps its managed handler popup');
  assert.equal(__browserTestUtils.shouldOpenElevenLabsVoiceKeyLoginInPopup(
    elevenLabsVoiceFlow,
    elevenLabsPage,
    'https://accounts.google.com/signin/oauth?client_id=fixture',
  ), true, 'the fixed Voice flow keeps its managed provider popup');
  const mainWindow = new HiddenWindow({ webPreferences: { sandbox: true } });
  const controller = createInternalBrowserController({ BrowserWindow: HiddenWindow, WebContentsView, ipcMain, session, getMainWindow: () => mainWindow, storageDir: scratch });
  const browserSession = session.fromPartition(process.env.APP_BROWSER_PARTITION);
  const rawUA = browserSession.getUserAgent();
  const fallbackUA = app.userAgentFallback;
  let site;
  try {
    if (process.argv.includes('--google') || process.argv.includes('--google-lookup')) {
      site = http.createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<button>Google fixture</button>'); });
      await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
      const google = 'https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fmyaccount.google.com%2F&flowName=GlifWebSignIn&flowEntry=ServiceLogin';
      const snapshot = await controller.navigate(`http://127.0.0.1:${site.address().port}`);
      const opener = webContents.fromId(Number(snapshot.activePageId || snapshot.pages?.[0]?.id));
      await opener.executeJavaScript(`void window.open(${JSON.stringify(google)})`, true);
      const inspect = `({ title: document.title, location: location.origin + location.pathname, rejected: /doesn.t support JavaScript|JavaScript turned off|Couldn.t sign you in|This browser or app may not be secure/i.test(document.body.innerText), accountMissing: /Couldn.t find (?:this|your(?: Google)?) account/i.test(document.body.innerText), identifier: !!document.querySelector('#identifierId'), userAgent: navigator.userAgent })`;
      let popup;
      let result;
      for (let i = 0; i < 200; i++) {
        popup = webContents.getAllWebContents().find(wc => wc.getURL().startsWith('https://accounts.google.com/'));
        result = popup && await popup.executeJavaScript(inspect).catch(() => null);
        if (result?.identifier || result?.rejected) break;
        await delay(50);
      }
      console.log('Google native popup:', result);
      assert(popup && result, 'Google native popup becomes readable');
      assert.equal(result?.userAgent, rawUA, 'Google popup retains the native identity');
      assert.equal(popup.debugger.isAttached(), false);
      assert(result.identifier && !result.rejected, 'public Google sign-in form must load without the JavaScript rejection');
      if (process.argv.includes('--google-lookup')) {
        // Reserved invalid domain: never use a real account, password or code.
        await popup.executeJavaScript(`const input = document.querySelector('#identifierId'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'cortex-auth-check@example.invalid'); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#identifierNext button').click();`, true);
        for (let i = 0; i < 200; i++) {
          result = await popup.executeJavaScript(inspect).catch(() => null);
          if (result?.rejected || result?.accountMissing) break;
          await delay(50);
        }
        console.log('Google reserved identifier lookup:', result);
        assert(result?.accountMissing && !result.rejected, 'native identity reaches account lookup without the insecure-browser rejection');
      }
      // Release the live provider document before tearing down its opener.
      // Closing both together can block Electron's Windows window teardown.
      await popup.loadURL('about:blank');
      return;
    }
    const requests = [];
    await browserSession.cookies.set({ url: 'https://accounts.google.com', name: 'fixtureAuth', value: 'approved', secure: true, sameSite: 'no_restriction' });
    await browserSession.protocol.handle('https', request => {
      requests.push({ url: request.url, ua: request.headers.get('user-agent') });
      const url = new URL(request.url);
      let html;
      if (url.hostname === 'claude.ai') {
        html = `<script>window.addEventListener('message', e => { if (e.origin === 'https://accounts.google.com' && e.data === 'fixture-approved') document.body.dataset.approved = 'yes'; });</script><button onclick="window.open('https://accounts.google.com/signin/oauth?client_id=fixture&response_type=code')">Google</button>`;
      } else if (url.hostname === 'elevenlabs.io' && url.pathname === '/app/sign-in') {
        html = `<button onclick="sessionStorage.setItem('firebase-auth-event', 'fixture-state'); window.open('https://elevenlabs.io/__/auth/handler?providerId=google.com')">Google</button>`;
      } else if (url.hostname === 'elevenlabs.io') {
        html = `<body><script>document.body.dataset.initialState = sessionStorage.getItem('firebase-auth-event') || 'missing';</script></body>`;
      } else {
        html = `<button onclick="window.opener.postMessage('fixture-approved', 'https://claude.ai'); window.close()">Approve</button>`;
      }
      return new Response(html, { headers: { 'content-type': 'text/html' } });
    });
    const snapshot = await controller.navigate('https://claude.ai/fixture');
    const page = webContents.fromId(Number(snapshot.activePageId || snapshot.pages?.[0]?.id));
    const expectedUA = rawUA;
    assert(expectedUA.includes(`Electron/${process.versions.electron}`));
    assert.equal(browserSession.getUserAgent(), rawUA, 'partition identity stays native');
    assert.equal(app.userAgentFallback, fallbackUA, 'browser does not rewrite the application fallback');
    assert.equal(await page.executeJavaScript('navigator.userAgent'), expectedUA);
    await page.executeJavaScript(`document.querySelector('button').click()`, true);
    let popup;
    for (let i = 0; i < 100; i++) {
      popup = webContents.getAllWebContents().find(wc => wc.getURL().startsWith('https://accounts.google.com/'));
      if (popup && await popup.executeJavaScript(`!!document.querySelector('button')`).catch(() => false)) break;
      await delay(50);
    }
    assert(popup, 'native federated popup created');
    assert.equal(popup.debugger.isAttached(), false, 'manual authentication popup has no automatic diagnostic debugger');
    const preferences = popup.getLastWebPreferences();
    assert.equal(preferences.sandbox, page.getLastWebPreferences().sandbox, 'authentication popup matches the opener sandbox, or Electron severs window.opener');
    assert(!preferences.preload, 'authentication popup does not inherit the instrumented browser preload');
    assert.equal(popup.session, page.session, 'popup retains the browser partition');
    assert.equal(await popup.executeJavaScript('navigator.userAgent'), expectedUA);
    assert.equal(await popup.executeJavaScript('!!window.opener'), true);
    await popup.executeJavaScript(`window.opener.postMessage('fixture-approved', 'https://claude.ai')`, true);
    for (let i = 0; i < 100; i++) {
      if (await page.executeJavaScript(`document.body.dataset.approved === 'yes'`)) break;
      await delay(50);
    }
    assert.equal(await page.executeJavaScript(`document.body.dataset.approved`), 'yes');
    await popup.executeJavaScript('window.close()', true).catch(() => {});
    const cookies = await browserSession.cookies.get({ url: 'https://accounts.google.com' });
    assert(cookies.some(cookie => cookie.name === 'fixtureAuth'));
    assert(requests.filter(request => request.url.includes('claude.ai') || request.url.includes('accounts.google.com')).every(request => request.ua === expectedUA));
    const elevenSnapshot = await controller.navigate('https://elevenlabs.io/app/sign-in');
    const elevenPage = webContents.fromId(Number(elevenSnapshot.activePageId));
    const beforeElevenContents = new Set(webContents.getAllWebContents().map(item => item.id));
    await elevenPage.executeJavaScript(`document.querySelector('button').click()`, true);
    for (let i = 0; i < 100; i++) {
      if (elevenPage.getURL().startsWith('https://elevenlabs.io/__/auth/handler')
        && await elevenPage.executeJavaScript(`document.body.dataset.initialState`).catch(() => '') === 'fixture-state') break;
      await delay(50);
    }
    assert(elevenPage.getURL().startsWith('https://elevenlabs.io/__/auth/handler'), 'ElevenLabs Firebase handler stays in its initiating tab');
    assert.equal(await elevenPage.executeJavaScript(`document.body.dataset.initialState`), 'fixture-state', 'ElevenLabs handler retains the initiating sessionStorage state');
    assert.equal(webContents.getAllWebContents().some(item => !beforeElevenContents.has(item.id) && item.getURL().startsWith('https://elevenlabs.io/__/auth/handler')), false,
      'ordinary ElevenLabs login does not move its stateful handler into a new popup');
    const beforeElevenProvider = new Set(webContents.getAllWebContents().map(item => item.id));
    await elevenPage.executeJavaScript(`void window.open('https://accounts.google.com/signin/oauth?client_id=elevenlabs-fixture&response_type=code')`, true);
    let elevenProviderPopup;
    for (let i = 0; i < 100; i++) {
      elevenProviderPopup = webContents.getAllWebContents().find(item => !beforeElevenProvider.has(item.id)
        && item.getURL().startsWith('https://accounts.google.com/'));
      if (elevenProviderPopup) break;
      await delay(50);
    }
    assert(elevenProviderPopup, 'ordinary ElevenLabs login still opens its later Google provider window as a popup');
    assert.equal(elevenProviderPopup.session, elevenPage.session, 'ElevenLabs provider popup keeps the initiating browser partition');
    await elevenProviderPopup.executeJavaScript('window.close()', true).catch(() => {});
    for (let i = 0; i < 100 && !elevenProviderPopup.isDestroyed(); i++) await delay(20);
    assert.equal(elevenProviderPopup.isDestroyed(), true, 'ElevenLabs provider popup closes before fixture teardown');
    console.log('Native in-app login: original Electron identity on requests and DOM, JavaScript, shared popup session/cookie, opener postMessage and popup close passed.');
  } finally {
    controller.stopBridge();
    mainWindow.destroy();
    if (site) await new Promise(resolve => site.close(resolve));
  }
}

const timeout = setTimeout(() => { console.error('Native login fixture timed out'); app.exit(1); }, 45000);
app.whenReady().then(main).then(() => {
  clearTimeout(timeout);
  console.log('Native login fixture assertions passed.');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
}
