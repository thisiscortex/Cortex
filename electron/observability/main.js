'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createHost } = require('./host');
const { readConfig } = require('./config');
const { initMainSdk } = require('./sdk');
const { sanitizeEvent } = require('./policy');
const { installErrorObserver } = require('./error-observer');
const { installConsoleErrorBoundary, installIpcErrorBoundary } = require('./boundaries');

function createObservability({ app, ipcMain, productId, getAppUrl, getMainWebContents, send, sendApps = null }) {
  const config = readConfig({ productId, resourcesPath: app.isPackaged ? process.resourcesPath : undefined });
  const directory = path.join(app.getPath('userData'), 'observability');
  const port = /^http:\/\/127\.0\.0\.1:\d+\/?$/.test(process.env.ELECTRON_OBSERVABILITY_URL || '')
    ? Number(new URL(process.env.ELECTRON_OBSERVABILITY_URL).port) : 0;
  const token = /^[a-f0-9]{64}$/.test(process.env.ELECTRON_OBSERVABILITY_TOKEN || '') ? process.env.ELECTRON_OBSERVABILITY_TOKEN : undefined;
  const host = createHost({ directory, config, port, token, send, sendApps, defaultEnabled: config.configured
    && (app.isPackaged || process.env.CORTEX_SENTRY_ENABLED === '1') });
  let quitting = false;
  const markerPath = path.join(directory, 'launch.json');
  const launchId = randomUUID();
  const observed = new WeakSet();
  const report = (error, metadata) => {
    if (error && typeof error === 'object') {
      if (observed.has(error)) return;
      observed.add(error);
    }
    host.report(error, { runtime: 'main', ...metadata });
  };
  // Durable synchronous capture before SDK processing/flush can race a fatal exit.
  const monitor = error => {
    report(error, { operation: 'exception', handled: false });
  };
  const removeObserver = installErrorObserver(monitor);
  const removeConsoleObserver = installConsoleErrorBoundary(error => report(error, { operation: 'background', category: 'operational' }));
  const removeIpcObserver = installIpcErrorBoundary(ipcMain, report);
  try { initMainSdk({ ...host, observed }, config); } catch (error) { host.report(error, { runtime: 'main', operation: 'startup' }); }
  if (host.status().active) {
    try {
      let previous = null;
      try { previous = JSON.parse(fs.readFileSync(markerPath, 'utf8')); } catch { /* First launch. */ }
      let alive = false;
      if (Number.isSafeInteger(previous?.pid) && previous.pid > 0) {
        try { process.kill(previous.pid, 0); alive = true; } catch { /* No surviving owner. */ }
      }
      if (!alive) {
        if (previous?.schemaVersion === 1) host.capture({}, { runtime: 'main', operation: 'previous_run_unclean', category: 'operational' });
        fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
        fs.writeFileSync(markerPath, JSON.stringify({ schemaVersion: 1, pid: process.pid, launchId }), { mode: 0o600 });
      }
    } catch { /* Monitoring cannot prevent startup. */ }
  }
  function trusted(event) {
    if (event.senderFrame !== event.sender?.mainFrame) return false;
    try { return new URL(event.senderFrame.url).origin === new URL(getAppUrl()).origin; } catch { return false; }
  }
  const seenContents = new WeakSet();
  app.on('web-contents-created', (_event, contents) => {
    if (seenContents.has(contents)) return;
    seenContents.add(contents);
    let lastTrustedSurface = null;
    const surfaceFor = raw => {
      let surface = 'workspace';
      try {
        const location = new URL(raw);
        if (location.origin !== new URL(getAppUrl()).origin) return null;
        const marker = location.searchParams.get('cortexWindow');
        if (marker === 'pet' || marker === 'chat-hud') surface = marker;
        else if (location.pathname.startsWith('/chat-popup')) surface = 'chat-popup';
        return surface;
      } catch { return null; }
    };
    contents.on('did-navigate', (_event, url) => { lastTrustedSurface = surfaceFor(url); });
    const report = (metadata, attemptedUrl) => {
      const location = attemptedUrl || contents.getURL();
      // A crashed process can clear getURL before render-process-gone. Cache
      // only an enum, never the previous URL or a user's route parameters.
      const surface = surfaceFor(location) || (!location && metadata.operation === 'process_crash' ? lastTrustedSurface : null);
      if (surface && !quitting) host.capture({}, { runtime: 'main', surface, ...metadata });
    };
    contents.on('render-process-gone', (_event, details) => {
      if (details.reason === 'clean-exit' || contents.isDestroyed()) return;
      report({ operation: 'process_crash', reason: details.reason, exit_code: details.exitCode });
    });
    contents.on('unresponsive', () => report({ operation: 'unresponsive' }));
    contents.on('responsive', () => report({ operation: 'recovered', category: 'operational' }));
    contents.on('did-fail-load', (_event, code, _description, failedUrl, isMainFrame) => {
      if (isMainFrame && code !== -3) report({ operation: 'load', exit_code: code }, failedUrl);
    });
    contents.on('preload-error', (_event, preloadPath, error) => {
      const owned = ['preload.js', 'pet-preload.js', 'chat-hud-preload.js', 'chat-popup-preload.js']
        .some(name => path.resolve(preloadPath) === path.join(__dirname, '..', name));
      if (owned && !quitting) host.report(error, { runtime: 'preload', operation: 'startup' });
    });
  });
  app.on('child-process-gone', (_event, details) => {
    if (!quitting && !['clean-exit', 'killed'].includes(details.reason)) {
      // No URLs, service names, memory dumps, or web content from third parties.
      host.capture({}, { runtime: 'main', surface: details.type === 'GPU' ? 'gpu' : 'utility', operation: 'process_crash', reason: details.reason, exit_code: details.exitCode });
    }
  });
  ipcMain.handle('observability:status', event => trusted(event) ? host.status() : null);
  ipcMain.handle('observability:set-enabled', (event, value) => {
    if (!trusted(event) || event.sender !== getMainWebContents?.()) throw new Error('Reporting preferences require the Cortex workspace top frame');
    return host.setEnabled(value);
  });
  ipcMain.handle('observability:event', (event, value) => {
    if (!trusted(event) || !host.status().active) return false;
    if (!value || typeof value !== 'object' || JSON.stringify(value).length > 65536) return false;
    const runtime = value.tags?.runtime === 'preload' ? 'preload' : 'renderer';
    return host.capture(sanitizeEvent(value, { runtime }));
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('quit', () => {
    try {
      const saved = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
      if (saved.launchId === launchId) fs.rmSync(markerPath, { force: true });
    } catch { /* Another launch may own the marker. */ }
    host.dispose(); removeObserver(); removeConsoleObserver(); removeIpcObserver();
  });
  return { ...host, config, observed,
    // App windows and supervised services are reported against the app, never
    // as a Cortex surface. A deliberate quit closes them; that is not a failure.
    captureApp: (event, metadata) => (quitting ? false : host.captureApp(event, metadata)),
    get bridgeReady() { return !!host.url; },
    async start() {
      try {
        const bridge = await host.start();
        process.env.ELECTRON_OBSERVABILITY_URL = bridge.url;
        process.env.ELECTRON_OBSERVABILITY_TOKEN = bridge.token;
        return bridge;
      } catch (error) {
        host.report(error, { runtime: 'main', operation: 'startup', category: 'operational' });
        delete process.env.ELECTRON_OBSERVABILITY_URL;
        delete process.env.ELECTRON_OBSERVABILITY_TOKEN;
        return null;
      }
    },
    observeServer(child) {
      child.on('message', message => {
        if (message?.type === 'cortex-observability' && message.event) host.capture(message.event, { runtime: 'next' });
      });
      child.once('exit', code => {
        if (!quitting) host.capture({}, { runtime: 'next', surface: 'server', operation: 'process_exit', exit_code: code, category: 'operational' });
      });
    },
  };
}
module.exports = { createObservability };
