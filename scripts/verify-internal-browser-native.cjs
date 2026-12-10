// Real Electron browser controls in a scratch profile. No provider, account,
// external website or existing Cortex browser state is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, WebContentsView: ElectronWebContentsView, ipcMain, session } = require('electron');

const visualZoomCalls = [];
function TrackedWebContentsView(options) {
  const view = new ElectronWebContentsView(options);
  const setVisualZoomLevelLimits = view.webContents.setVisualZoomLevelLimits.bind(view.webContents);
  view.webContents.setVisualZoomLevelLimits = (minimumLevel, maximumLevel) => {
    visualZoomCalls.push({ id: String(view.webContents.id), minimumLevel, maximumLevel });
    return setVisualZoomLevelLimits(minimumLevel, maximumLevel);
  };
  return view;
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-browser-native-'));
app.setPath('userData', scratch);
process.env.APP_BROWSER_PARTITION = 'cortex-browser-native-fixture';
const { createInternalBrowserController } = require('../electron/internal-browser-main');
async function main() {
  console.log('Native browser fixture: Electron ready');
  const site = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><title>Browser fixture ${req.url}</title>
      <style>body { padding:20px } input,button { display:block;margin:20px }</style>
      <h1>Browser fixture ${req.url}</h1><input id="note" aria-label="Note">
      <input type="password" value="fixture-secret">
      <button id="apply" onclick="document.getElementById('result').textContent=document.getElementById('note').value">Apply</button>
      <output id="result">Waiting</output>`);
  });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${site.address().port}`;
  // Native input needs a visible view; a hidden Windows WebContentsView accepts
  // insertText but drops mouse dispatch. The window contains only this fixture.
  const window = new BrowserWindow({ show: true, width: 1000, height: 800, webPreferences: { sandbox: true } });
  const controller = createInternalBrowserController({
    BrowserWindow, WebContentsView: TrackedWebContentsView, ipcMain, session,
    getMainWindow: () => window, storageDir: scratch,
  });
  console.log('Native browser fixture: controller initialized');
  const bridge = await controller.startBridge();
  console.log('Native browser fixture: bridge listening');
  controller.setBounds({ x: 0, y: 0, width: 900, height: 700, visible: true });
  async function command(action, args = {}, trusted = false, workspaceOwner = '') {
    const response = await fetch(bridge, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(trusted ? { 'x-cortex-web-conversation-token': controller.webConversationToken() } : {}),
      },
      body: JSON.stringify({
        action,
        ...args,
        ...(workspaceOwner ? { __cortexWorkspaceOwner: workspaceOwner } : {}),
      }),
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status, code: data.code });
    return data;
  }
  async function scopedSnapshot(workspaceOwner) {
    const response = await fetch(`${bridge}?screenshot=0`, {
      headers: { 'x-cortex-workspace-owner': workspaceOwner },
    });
    return response.json();
  }
  const wait = args => command('wait-for', { ...args, timeoutMs: 5000 });
  try {
    console.log('Native browser fixture: navigate');
    let state = await command('navigate', { url: `${origin}/one` });
    console.log('Native browser fixture: navigation returned');
    assert.equal((await wait({ selector: '#note' })).matched, true);
    assert.deepEqual(
      visualZoomCalls.find(call => call.id === state.activePageId),
      { id: state.activePageId, minimumLevel: 1, maximumLevel: 3 },
      'native pages enable bounded pinch-to-zoom',
    );
    const activeView = window.contentView.children.find(view => String(view.webContents?.id) === state.activePageId);
    const debuggerWasAttached = activeView.webContents.debugger.isAttached();
    if (!debuggerWasAttached) activeView.webContents.debugger.attach('1.3');
    await activeView.webContents.debugger.sendCommand('Input.synthesizePinchGesture', {
      x: 80, y: 200, scaleFactor: 1.5, relativeSpeed: 800, gestureSourceType: 'touch',
    });
    const visualScale = await activeView.webContents.executeJavaScript('window.visualViewport?.scale || 1', true);
    assert.ok(visualScale > 1, `pinch gesture must change the visual viewport scale, got ${visualScale}`);
    if (!debuggerWasAttached) activeView.webContents.debugger.detach();
    const elements = await command('query-elements', { selector: '#note, #apply', limit: 10 });
    const note = elements.elements.find(element => element.selector === '#note' || element.name === 'Note');
    const apply = elements.elements.find(element => element.selector === '#apply' || element.name === 'Apply');
    assert.ok(note?.ref && apply?.ref, 'native DOM queries return actionable refs');
    const initialEpoch = (await (await fetch(`${bridge}?screenshot=0`)).json()).pages.find(page => page.id === state.activePageId)?.epoch;
    assert.equal(initialEpoch, Number(note.ref.match(/^e(\d+)-/)[1]), 'diagnostic snapshot epoch matches actionable refs');
    await command('start-recording');
    await command('type', { ref: note.ref, text: 'Native Windows input' });
    await command('click', { ref: apply.ref });
    const inputReadback = await command('inject-run', {
      source: 'return { value:document.getElementById("note").value, result:document.getElementById("result").textContent, focused:document.activeElement.id };',
      __cortexInjectionOwner: 'fixture-owner',
    }, true);
    assert.equal((await wait({ text: 'Native Windows input' })).matched, true, JSON.stringify(inputReadback));
    const pageText = await command('page-text');
    assert.ok(!JSON.stringify(pageText).includes('fixture-secret'), 'page text keeps password values redacted');
    state = await command('stop-recording');
    const draft = state.contextItems.find(item => item.kind === 'action-recording');
    assert.equal(state.recording.active, false);
    assert.ok(draft?.actions.some(action => action.type === 'click'), 'native clicks reach the stopped recording');
    assert.equal(state.savedActionRecordings.length, 0, 'Stop keeps a draft until Save');
    state = await command('save-action-recording', { id: draft.id });
    assert.equal(state.savedActionRecordings.length, 1);
    assert.equal(state.savedActionRecordings[0].id, draft.id);

    await assert.rejects(command('inject-run', { source: 'return 1;' }),
      error => error.status === 403 && error.code === 'CORTEX_BROWSER_INJECT_FORBIDDEN');
    const injection = await command('inject-run', {
      source: 'document.body.dataset.fixtureInjected="yes"; return { title:document.title, marker:document.body.dataset.fixtureInjected };',
      __cortexInjectionOwner: 'fixture-owner',
    }, true);
    assert.equal(injection.value.marker, 'yes');
    assert.equal(injection.value.title, 'Browser fixture /one');

    const registration = await command('inject-register', {
      source: 'document.body.dataset.fixturePersistent="yes";', urlPattern: `${origin}/*`,
      __cortexInjectionOwner: 'fixture-owner',
    }, true);
    assert.ok(registration.injectionId);
    const navigated = await command('navigate', { url: `${origin}/two` });
    assert.ok(navigated.pages.find(page => page.id === navigated.activePageId).epoch > initialEpoch, 'navigation advances diagnostic scope');
    await wait({ text: 'Browser fixture /two' });
    await assert.rejects(command('click', { ref: apply.ref }), error => error.status === 409);
    const persisted = await command('inject-run', {
      source: 'return document.body.dataset.fixturePersistent;', __cortexInjectionOwner: 'fixture-owner',
    }, true);
    assert.equal(persisted.value, 'yes', 'registered script reapplies on navigation');
    await command('back');
    assert.equal((await wait({ text: 'Browser fixture /one' })).matched, true);
    await command('forward');
    assert.equal((await wait({ text: 'Browser fixture /two' })).matched, true);
    state = await command('new-page', { url: `${origin}/three` });
    assert.equal(state.pages.length, 2);
    await wait({ text: 'Browser fixture /three' });
    state = await command('close-page', { id: state.activePageId });
    assert.equal(state.pages.length, 1);
    await command('inject-remove', { all: true, __cortexInjectionOwner: 'fixture-owner' }, true);
    await command('remove-context', { id: draft.id });
    state = await command('remove-saved-action-recording', { id: draft.id });
    assert.equal(state.savedActionRecordings.length, 0);
    assert.equal(state.contextItems.some(item => item.id === draft.id), false);

    // Workbench tabs share the signed-in Chromium partition but never share
    // page identity or lifecycle across provider sessions.
    await command('stop');
    const ownerA = 'session:fixture-a';
    const ownerB = 'session:fixture-b';
    const a1 = await command('navigate', { url: `${origin}/owner-a` }, false, ownerA);
    const a2 = await command('new-page', { url: `${origin}/owner-a-two` }, false, ownerA);
    assert.equal(a2.pages.length, 2);
    assert.ok(a2.pages.every(page => page.workspaceOwner === ownerA));
    const ownerAElements = await command('query-elements', { selector: '#note', limit: 2 }, false, ownerA);
    await command('inspect', { ref: ownerAElements.elements[0].ref }, false, ownerA);
    const ownerAContext = await command('context-summary', {}, false, ownerA);
    assert.match(ownerAContext.text, /owner-a/);
    const b1 = await command('navigate', { url: `${origin}/owner-b` }, false, ownerB);
    assert.equal(b1.pages.length, 1);
    assert.equal(b1.pages[0].workspaceOwner, ownerB);
    assert.equal(controller.sessionWorkspaceOwnerForWebContents(Number(b1.activePageId)), ownerB,
      'native shortcut focus must resolve the exact owning Workbench');
    assert.equal(controller.sessionWorkspaceOwnerForWebContents(-1), null);
    const ownerBSnapshot = await scopedSnapshot(ownerB);
    assert.equal(ownerBSnapshot.contextItems.length, 0);
    assert.equal(ownerBSnapshot.selected, null);
    const ownerBContext = await command('context-summary', {}, false, ownerB);
    assert.doesNotMatch(ownerBContext.text, /owner-a/);
    const ownerAReadback = await scopedSnapshot(ownerA);
    assert.deepEqual(ownerAReadback.pages.map(page => page.id).sort(), a2.pages.map(page => page.id).sort());
    assert.ok(ownerAReadback.contextItems.every(item => item.workspaceOwner === ownerA));
    const visibleDockUrls = () => window.contentView.children
      .filter(view => view.webContents && view.getBounds().x >= 0 && view.getBounds().width >= 20)
      .map(view => view.webContents.getURL());
    controller.setBounds({ x: 0, y: 0, width: 900, height: 700, visible: true }, ownerA);
    assert.ok(visibleDockUrls().some(url => url.includes('/owner-a')));
    assert.ok(visibleDockUrls().every(url => !url.includes('/owner-b')));
    controller.setBounds({ x: 0, y: 0, width: 900, height: 700, visible: true }, ownerB);
    assert.ok(visibleDockUrls().some(url => url.includes('/owner-b')));
    assert.ok(visibleDockUrls().every(url => !url.includes('/owner-a')));
    await assert.rejects(
      command('close-page', { id: a1.activePageId }, false, ownerB),
      error => error.status === 404,
    );
    await command('stop', {}, false, ownerA);
    assert.equal((await scopedSnapshot(ownerA)).pages.length, 0);
    assert.equal((await scopedSnapshot(ownerB)).pages.length, 1);
    await command('stop', {}, false, ownerB);

    const draftOwner = 'conversation:draft:codex:fixture';
    const durableOwner = 'session:codex:fixture-session';
    await command('navigate', { url: `${origin}/draft-owner` }, false, draftOwner);
    const draftElements = await command('query-elements', { selector: '#note', limit: 2 }, false, draftOwner);
    await command('inspect', { ref: draftElements.elements[0].ref }, false, draftOwner);
    await command('adopt-workspace-owner', { fromOwner: draftOwner, toOwner: durableOwner }, false, draftOwner);
    assert.equal((await scopedSnapshot(draftOwner)).pages.length, 0);
    const adoptedOwner = await scopedSnapshot(durableOwner);
    assert.equal(adoptedOwner.pages.length, 1);
    assert.ok(adoptedOwner.pages.every(page => page.workspaceOwner === durableOwner));
    assert.ok(adoptedOwner.contextItems.every(item => item.workspaceOwner === durableOwner));
    // The Next route forwards the workspace owner on every renderer call. Exact
    // key allowlists (Whop restore/cancel) must still accept the request, or
    // Restore purchase fails with a silent 400.
    assert.deepEqual(
      await command('cancel-whop-purchase-restore', { restoreId: '00000000-0000-4000-8000-000000000000' }, false, durableOwner),
      { ok: true },
    );
    // History: a failed main-frame load is not a visit, and a top-site tile
    // opens the page whose title it shows, not the site root.
    await command('navigate', { url: `${origin}/history-ok` }, false, durableOwner);
    const unreachable = 'http://127.0.0.1:1/unreachable';
    await command('navigate', { url: unreachable }, false, durableOwner).catch(() => undefined);
    await new Promise(resolve => setTimeout(resolve, 1500));
    const history = await command('history-list', { limit: 100 });
    assert.ok(!history.entries.some(entry => entry.url.startsWith('http://127.0.0.1:1/')),
      'a failed load must not be recorded in History');
    assert.ok(history.entries.some(entry => entry.url === `${origin}/history-ok`));
    const topSites = await command('history-top-sites', { limit: 8 });
    const fixtureSite = topSites.entries.find(entry => entry.origin === origin);
    assert.equal(fixtureSite.url, `${origin}/history-ok`, 'a top-site tile opens its latest page');
    await command('stop', {}, false, durableOwner);
    console.log(`Native browser (${process.platform}, Electron ${process.versions.electron}): pinch zoom with zoom-aware refs/clicks, navigation/tabs/history, typing, redaction, recording Stop/Save/remove, injection authority and persistent scripts passed.`);
  } finally {
    controller.stopBridge();
    window.destroy();
    await new Promise(resolve => site.close(resolve));
  }
}
const timeout = setTimeout(() => { console.error('Native browser fixture timed out'); app.exit(1); }, 45000);
app.whenReady().then(main).then(() => { clearTimeout(timeout); app.exit(0); })
  .catch(error => { console.error(error); clearTimeout(timeout); app.exit(1); });
