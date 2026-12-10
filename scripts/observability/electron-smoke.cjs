'use strict';
const { app, BrowserWindow, ipcMain, utilityProcess } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { createObservability } = require('../../electron/observability/main');

const scratch = process.env.CORTEX_OBSERVABILITY_SMOKE_DIR;
if (!scratch || !path.isAbsolute(scratch)) throw new Error('Disposable smoke directory required');
const stage = name => fs.writeFileSync(path.join(scratch, 'stage.txt'), name);
stage('bootstrap');
app.setPath('userData', path.join(scratch, 'profile'));
process.env.CORTEX_SENTRY_ENABLED = '1';
process.env.CORTEX_SENTRY_ENVIRONMENT = 'staging';
const live = process.argv.includes('--live');
const reports = [];
let url = 'http://127.0.0.1:1';
let window;
const observability = createObservability({ app, ipcMain, productId: 'cortex', getAppUrl: () => url,
  getMainWebContents: () => window?.webContents,
  ...(!live ? { send: async event => { reports.push(event); return 200; } } : {}),
});
const sdk = require('@sentry/electron/main');
stage('sdk-loaded');
// Suppress the modal only in this disposable harness; the product's SDK
// keeps Electron's normal uncaught-exception dialog/lifecycle.
process.on('uncaughtException', () => {});
const server = http.createServer((req, res) => {
  if (req.url === '/settings.js' || req.url === '/settings.css') {
    const file = path.join(scratch, req.url.slice(1));
    res.setHeader('Content-Type', req.url.endsWith('.css') ? 'text/css' : 'application/javascript');
    res.end(fs.existsSync(file) ? fs.readFileSync(file) : ''); return;
  }
  if (req.url === '/globals.css') {
    res.setHeader('Content-Type', 'text/css'); res.end(fs.readFileSync(path.resolve('app/globals.css'))); return;
  }
  if (req.url === '/settings') {
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><html><head><link rel="stylesheet" href="/globals.css"><link rel="stylesheet" href="/settings.css"></head><body><main style="padding:24px"><div id="settings"></div></main><script src="/settings.js"></script></body></html>'); return;
  }
  if (req.url === '/_next/static/chunks/123-12345678abcdef.js') {
    res.setHeader('Content-Type', 'application/javascript'); res.end(fs.readFileSync(path.join(scratch, 'renderer.js'))); return;
  }
  res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><html><body><h1>Cortex observability smoke</h1><script src="/_next/static/chunks/123-12345678abcdef.js"></script></body></html>');
});
app.whenReady().then(async () => {
  stage('ready');
  assert(sdk.getClient(), 'Electron SDK failed to initialize');
  const integrations = sdk.getClient().getOptions().integrations.map(item => item.name);
  fs.writeFileSync(path.join(scratch, 'sdk.json'), JSON.stringify({ integrations }));
  assert(integrations.every(name => ['OnUncaughtException', 'SpanStreaming'].includes(name)), `Unexpected integrations: ${integrations.join(', ')}`);
  await observability.start();
  stage('bridge');
  if (process.argv.includes('--crash-main')) { process.crash(); return; }
  const utility = utilityProcess.fork(process.env.CORTEX_OBSERVABILITY_UTILITY_FIXTURE, [], {
    env: { ...process.env }, stdio: 'ignore',
  });
  observability.observeServer(utility);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${server.address().port}`;
  window = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, 'smoke-preload.cjs'),
    contextIsolation: true, nodeIntegration: false, sandbox: false } });
  window.webContents.on('console-message', event => {
    fs.appendFileSync(path.join(scratch, 'console.log'), `${event.message || ''}\n`);
  });
  await window.loadURL(url);
  stage('renderer');
  setTimeout(() => { throw new RangeError('CORTEX_PRIVATE_CANARY_MAIN'); }, 100);
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    await observability.drain();
    if (!live && ['main', 'preload', 'renderer', 'next'].every(runtime => reports.some(event => event.tags.runtime === runtime))) break;
    if (live && Date.now() > deadline - 5000) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!live) {
    assert(['main', 'preload', 'renderer', 'next'].every(runtime => reports.some(event => event.tags.runtime === runtime)), 'Missing runtime capture');
    assert(!JSON.stringify(reports).includes('PRIVATE_CANARY'), 'Sensitive data reached transport');
    assert(reports.every(event => !event.user && !event.request && !event.extra && !event.breadcrumbs));
    window.webContents.forcefullyCrashRenderer();
    stage('renderer-crashed');
    const crashDeadline = Date.now() + 3000;
    while (Date.now() < crashDeadline && !reports.some(event => event.tags.operation === 'process_crash' && event.tags.surface === 'workspace')) {
      await new Promise(resolve => setTimeout(resolve, 50)); await observability.drain();
    }
    assert(reports.some(event => event.tags.operation === 'process_crash' && event.tags.surface === 'workspace'), 'Renderer crash was not detected');
    if (process.argv.includes('--after-crash')) assert(reports.some(event => event.tags.operation === 'previous_run_unclean'), 'Main unclean run was not detected on relaunch');
    const crashedWindow = window;
    window = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, 'smoke-preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: false } });
    crashedWindow.destroy();
    await window.loadURL(`${url}/settings`);
    stage('settings');
    for (const theme of ['dark', 'light']) for (const scale of [1, 1.08, 1.3]) for (const locale of ['en', 'vi', 'fr']) {
      await window.webContents.executeJavaScript(`window.renderReportingSettings(${JSON.stringify(locale)},${JSON.stringify(theme)},${scale})`);
      await new Promise(resolve => setTimeout(resolve, 30));
      assert(await window.webContents.executeJavaScript(`document.querySelector('[role="switch"]')?.getAttribute('aria-checked') === 'true'`));
    }
    window.setSize(400, 700);
    await window.webContents.executeJavaScript('document.querySelector("[role=switch]").click()');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(observability.status().enabled, false, 'Settings opt-out did not reach owner');
    assert(await window.webContents.executeJavaScript(`document.querySelector('[role="switch"]').getAttribute('aria-checked') === 'false'`));
    const image = await window.webContents.capturePage();
    fs.writeFileSync(path.join(scratch, 'settings.png'), image.toPNG());
  }
  const report = { ok: true, live, electron: process.versions.electron, node: process.versions.node,
    runtimes: [...new Set(reports.map(event => event.tags.runtime))], reports: live ? undefined : reports };
  fs.writeFileSync(path.join(scratch, 'result.json'), JSON.stringify(report, null, 2));
  server.close(); app.quit();
}).catch(error => {
  fs.writeFileSync(path.join(scratch, 'result.json'), JSON.stringify({ ok: false, error: String(error.message), reports }));
  server.close(); app.exit(1);
});
