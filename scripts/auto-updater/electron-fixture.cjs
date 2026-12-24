'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');
const origin = process.env.CORTEX_AUTO_UPDATER_FIXTURE_ORIGIN;
app.setPath('userData', path.join(__dirname, 'electron-profile'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const state = async (change) => (await fetch(`${origin}/fixture-state`, change ? {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change),
} : undefined)).json();
const waitForCompletedInstallationCount = async (expected) => {
  for (let i = 0; i < 100; i++) {
    const fixture = await state();
    if (fixture.installations === expected && fixture.completedResponses === expected) return;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${expected} completed updater installation response(s)`);
};

app.whenReady().then(async () => {
  const options = { show: false, webPreferences: { contextIsolation: true, sandbox: true } };
  const workspace = new BrowserWindow(options);
  const about = new BrowserWindow({ ...options, webPreferences: {
    ...options.webPreferences, preload: process.env.CORTEX_ABOUT_FIXTURE_PRELOAD,
  } });
  const revealedLogs = [];
  ipcMain.handle('show-item-in-folder', (event, filePath) => {
    assert.equal(event.sender, about.webContents, 'log reveal comes from the native About renderer');
    revealedLogs.push(filePath);
    return true;
  });
  for (const window of [workspace, about]) {
    window.webContents.on('console-message', (event) => {
      if (event.level === 'error') console.error('Fixture renderer:', event.message);
    });
  }
  const evaluate = (window, code) => window.webContents.executeJavaScript(code);
  const waitFor = async (window, code, label) => {
    for (let i = 0; i < 100; i++) {
      if (await evaluate(window, code)) return;
      await sleep(50);
    }
    throw new Error(`Timed out: ${label}`);
  };
  const hasBanner = "!!document.querySelector('[aria-label=\"Update available\"]')";
  const updatePopupAvoidsNativeView = `(() => {
    const popup = document.querySelector('.update-popup');
    const nativeHost = document.querySelector('[data-native-view-host]');
    if (!popup || !nativeHost) return false;
    const popupRect = popup.getBoundingClientRect();
    const nativeRect = nativeHost.getBoundingClientRect();
    return popupRect.right <= nativeRect.left
      || popupRect.left >= nativeRect.right
      || popupRect.bottom <= nativeRect.top
      || popupRect.top >= nativeRect.bottom;
  })()`;
  const updatePopupKeepsNativeViewVisible = "document.querySelector('[data-native-view-occlusion-count]')?.dataset.nativeViewOcclusionCount === '0'";
  const updatePopupVisible = `(() => {
    const popup = document.querySelector('.update-popup');
    if (!popup || getComputedStyle(popup).display === 'none') return false;
    const rect = popup.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  })()`;
  const updatePopupDeferred = "getComputedStyle(document.querySelector('.update-popup')).display === 'none'";
  const nativeHostLeavesLessThanPopupMinimum = "document.querySelector('[data-native-view-host]').getBoundingClientRect().left < 220";
  const intervalCount = '[...window.updaterClock.values()].filter(timer => timer.delay === 60000).length';
  const tick = async () => {
    await evaluate(workspace, 'Promise.all([...window.updaterClock.values()].filter(timer => timer.delay === 60000).map(timer => timer.callback()))');
    await sleep(50);
  };
  await workspace.loadURL(`${origin}/workspace`);
  await about.loadURL(`${origin}/about`);
  await waitFor(workspace, `${hasBanner} && (${updatePopupKeepsNativeViewVisible}) && (${updatePopupVisible}) && (${updatePopupAvoidsNativeView})`, 'automatic startup banner avoids the native browser');
  workspace.setContentSize(540, 600);
  await waitFor(workspace, `${hasBanner} && (${nativeHostLeavesLessThanPopupMinimum}) && (${updatePopupKeepsNativeViewVisible}) && (${updatePopupDeferred})`, 'narrow workspace defers the update banner without hiding the native browser');
  workspace.setContentSize(800, 600);
  await waitFor(workspace, `${hasBanner} && (${updatePopupKeepsNativeViewVisible}) && (${updatePopupVisible}) && (${updatePopupAvoidsNativeView})`, 'restored workspace shows the update banner outside the native browser');
  await waitFor(about, "document.querySelector('.about-update-auto input')?.checked === true", 'About preference loaded');
  assert.equal(await evaluate(workspace, intervalCount), 1, 'enabled checks poll every minute');
  assert.equal((await state()).installations, 0, 'detecting must not install');

  await evaluate(workspace, "[...document.querySelectorAll('button')].find(button => button.textContent === 'Later').click()");
  await waitFor(workspace, `!(${hasBanner})`, 'dismissal');
  await tick();
  assert.equal(await evaluate(workspace, hasBanner), false, 'the same dismissed version stays hidden');
  await state({ latest: 'cortex-v1.0.162' });
  await tick();
  await waitFor(workspace, hasBanner, 'new release banner');
  assert.match(await evaluate(workspace, "document.querySelector('.update-popup-note').textContent"), /1\.0\.162/);

  // Click the production About checkbox in a separate native window. No focus
  // event or restart is used, so this proves the cross-window notification.
  await evaluate(about, "document.querySelector('.about-update-auto input').click()");
  await waitFor(workspace, `!(${hasBanner}) && (${intervalCount}) === 0`, 'About disables banner and polling');
  const disabledChecks = (await state()).checks;
  await tick();
  assert.equal((await state()).checks, disabledChecks, 'disabled preference stops scheduled checks');
  await evaluate(about, "document.querySelector('.about-update-auto input').click()");
  await waitFor(workspace, hasBanner, 'About immediately enables banner');
  assert.equal(await evaluate(workspace, intervalCount), 1);

  await state({ failSave: true });
  await evaluate(about, "document.querySelector('.about-update-auto input').click()");
  await waitFor(about, "document.querySelector('.about-update-auto input').checked && !!document.querySelector('.about-update-err')", 'failed save rolls back');
  assert.equal(await evaluate(workspace, hasBanner), true, 'an unsuccessful save does not change banner preference');
  await state({ failSave: false, enabled: false });
  await evaluate(workspace, "window.dispatchEvent(new Event('focus'))");
  await waitFor(workspace, `!(${hasBanner})`, 'focus rereads authoritative settings');
  await state({ enabled: true });
  await evaluate(workspace, "window.dispatchEvent(new Event('focus'))");
  await waitFor(workspace, hasBanner, 'focus restores enabled checks');

  await evaluate(workspace, "[...document.querySelectorAll('button')].find(button => button.textContent === 'Later').click()");
  await state({ latest: 'cortex-v1.0.163', failCheck: true });
  await tick();
  assert.equal(await evaluate(workspace, hasBanner), false, 'failed lookup does not invent a release');
  await state({ failCheck: false });
  await tick();
  await waitFor(workspace, hasBanner, 'automatic retry recovers after a transient lookup failure');
  await evaluate(workspace, "[...document.querySelectorAll('button')].find(button => button.textContent === 'Later').click()");
  await state({ latest: 'cortex-v1.0.164', failCheck: 'null' });
  await tick();
  assert.equal(await evaluate(workspace, hasBanner), false, 'a null release lookup does not invent an offer');
  await state({ failCheck: false });
  await tick();
  await waitFor(workspace, hasBanner, 'automatic retry recovers after a null release lookup');
  assert.equal((await state()).installations, 0, 'startup, polling, focus and About changes never install automatically');

  // Start from a completed prior job: a quick install must reset the old 100%.
  const prior = (await state()).status;
  await state({ status: { ...prior, state: 'success', progress: 100, phase: 'Complete' } });
  await tick();
  await evaluate(workspace, "[...document.querySelectorAll('button')].find(button => button.textContent === 'Download & Install').click()");
  const installing = "!!document.querySelector('[aria-label=\"Installing update\"]')";
  await waitFor(workspace, `${installing} && (${updatePopupKeepsNativeViewVisible}) && (${updatePopupVisible}) && (${updatePopupAvoidsNativeView})`, 'installing popup avoids the native browser');
  await waitFor(workspace, "document.querySelector('.appstore-progress-pct') && parseInt(document.querySelector('.appstore-progress-pct').textContent) < 15", 'fresh job resets old completion');
  assert.equal(await evaluate(workspace, "[...document.querySelectorAll('button')].some(button => button.textContent === 'Download & Install')"), false, 'running popup cannot start a duplicate job');
  await waitForCompletedInstallationCount(1);
  await waitFor(workspace, "document.querySelector('.appstore-progress-head span')?.textContent === 'Starting…'", 'completed install response reaches the popup');
  assert.equal((await state()).installations, 1);
  await state({ status: { ...prior, state: 'error', progress: 100, phase: 'Failed', error: 'Fixture download failed' } });
  await evaluate(workspace, 'Promise.all([...window.updaterClock.values()].filter(timer => timer.delay === 1500).map(timer => timer.callback()))');
  await waitFor(workspace, `${hasBanner} && document.body.textContent.includes('Fixture download failed')`, 'Windows error stays actionable');
  await state({ status: { ...prior, platform: undefined, state: 'error', progress: 100, phase: 'Failed', error: 'Fixture macOS swap failed' } });
  await workspace.reload();
  await waitFor(workspace, `${hasBanner} && document.body.textContent.includes('Fixture macOS swap failed')`, 'macOS error is shown after relaunch');
  await evaluate(workspace, "[...document.querySelectorAll('button')].find(button => button.textContent === 'Download & Install').click()");
  await waitFor(workspace, installing, 'single-click retry');
  await waitForCompletedInstallationCount(2);
  await waitFor(workspace, "document.querySelector('.appstore-progress-head span')?.textContent === 'Starting…'", 'completed retry response reaches the popup');
  assert.equal((await state()).installations, 2);

  await evaluate(workspace, 'window.unmountUpdater()');
  assert.equal(await evaluate(workspace, 'window.updaterClock.size'), 0, 'unmount removes timers');
  const preferenceReads = (await state()).workspacePreferenceReads;
  await evaluate(workspace, "window.dispatchEvent(new Event('focus'))");
  await sleep(100);
  assert.equal((await state()).workspacePreferenceReads, preferenceReads, 'unmount removes focus listener');
  await state({ current: 'v1.0.167', latest: 'cortex-v1.0.167', updateAvailable: false, status: { ...prior, state: 'idle', progress: 0, phase: 'Idle', error: null } });
  await about.reload();
  await waitFor(about, "document.body.textContent.includes(\"You're on the latest version.\")", 'historical update shows current version');
  assert.equal(await evaluate(about, "document.body.textContent.includes('stopped responding') || document.body.textContent.includes(\"t('latestVersion')\")"), false, 'old interruption and literal translation calls are not shown');
  await state({ status: { ...prior, state: 'success', progress: 100, phase: 'Up to date', error: null } });
  await about.reload();
  await waitFor(about, "document.body.textContent.includes('Updated to the latest version.')", 'standalone completion shows installed result');
  await state({ status: { ...prior, state: 'error', progress: 100, phase: 'Failed', error: 'Fixture setup failed' } });
  await about.reload();
  await waitFor(about, "document.body.textContent.includes('Fixture setup failed')", 'genuine latest-version setup failure remains actionable');
  assert.deepEqual(await evaluate(about, 'Object.keys(window.claudeSessions).sort()'), ['copyText', 'showItemInFolder'], 'sandboxed About exposes only the log-reveal and copy capabilities');
  assert.equal(await evaluate(about, 'typeof window.require'), 'undefined', 'Node remains unavailable in About');
  await evaluate(about, "[...document.querySelectorAll('button')].find(button => button.textContent === 'See logs').click()");
  for (let i = 0; i < 100 && revealedLogs.length === 0; i++) await sleep(50);
  assert.deepEqual(revealedLogs, [prior.logPath], 'See logs forwards the persisted path through the production preload and Electron IPC');
  await about.reload();
  await waitFor(about, "document.body.textContent.includes('Fixture setup failed')", 'reopened error panel');
  await evaluate(about, "[...document.querySelectorAll('button')].find(button => button.textContent === 'See logs').click()");
  for (let i = 0; i < 100 && revealedLogs.length < 2; i++) await sleep(50);
  assert.deepEqual(revealedLogs, [prior.logPath, prior.logPath], 'log reveal still works after reloading About');
  await state({ failCheck: 'null', status: { ...prior, state: 'idle', progress: 0, phase: 'Idle', error: null } });
  await about.reload();
  await waitFor(about, "document.body.textContent.includes(\"Couldn't check for updates.\")", 'lookup failure renders translated copy');
  workspace.destroy();
  about.destroy();
  console.log('Automatic updater Electron verification passed: discovery, preferences, one-click install, fresh progress, Windows error/retry, native About log reveal, no duplicate install and cleanup.');
  app.quit();
}).catch((error) => { console.error(error); app.exit(1); });
