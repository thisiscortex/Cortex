import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';
import { SessionCatalogStore } from '../lib/session-catalog/store';

const currentFile = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(currentFile), '..');
const matrix = process.argv.includes('--matrix');
const diagnose = process.argv.includes('--diagnose');
const validateMain = process.argv.includes('--validate-main');
const noAppCache = process.argv.includes('--no-app-cache');
const noAppCacheMatrix = process.argv.includes('--no-app-cache-matrix');
if (noAppCacheMatrix) {
  const samples = [];
  for (let run = 0; run < 20; run += 1) {
    const stdout = execFileSync(process.execPath, [currentFile, '--no-app-cache'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 30_000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const result = JSON.parse(stdout);
    assert.equal(result.mode, 'no-app-cache');
    assert.equal(result.samples?.length, 1);
    samples.push(result.samples[0]);
  }
  const values = samples.map((sample) => sample.mountToRowsMs).sort((left, right) => left - right);
  const processValues = samples.map((sample) => sample.processToRowsMs).sort((left, right) => left - right);
  const p95 = values[Math.ceil(values.length * 0.95) - 1];
  const processP95 = processValues[Math.ceil(processValues.length * 0.95) - 1];
  assert.ok(p95 <= 1_500, `No-app-cache Electron mount p95 ${p95.toFixed(2)} ms exceeded 1.5 s.`);
  assert.ok(processP95 <= 4_000, `No-app-cache Electron process-to-row p95 ${processP95.toFixed(2)} ms exceeded 4 s.`);
  console.log(JSON.stringify({ mode: 'no-app-cache-matrix', runs: samples.length, p95, processP95, first: samples[0], samples }, null, 2));
  process.exit(0);
}
if (matrix && !process.argv.includes('--confirmed-smoke')) {
  throw new Error('Run one smoke first; matrix mode requires --confirmed-smoke.');
}
if (matrix && diagnose) throw new Error('Diagnostic instrumentation is single-smoke only.');
const runs = matrix ? 20 : 1;
const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-catalog-mount-state-'));
const providerRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-catalog-provider-'));
const electronRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-catalog-electron-'));
const userData = path.join(electronRoot, 'userData');
const sessionData = path.join(electronRoot, 'sessionData');
fs.mkdirSync(userData, { recursive: true, mode: 0o700 });
fs.mkdirSync(sessionData, { recursive: true, mode: 0o700 });
const providerHome = path.join(fs.realpathSync(providerRoot), 'codex', 'sessions');
const homeIdentity = `sch1_${createHash('sha256').update(`codex\0${providerHome}`, 'utf8').digest('base64url')}`;
const rows = Array.from({ length: 1_000 }, (_, index) => ({
  provider: 'codex',
  homeIdentity,
  slug: `fixture-${Math.floor(index / 20)}`,
  projectLabel: `Fixture ${Math.floor(index / 20)}`,
  sessionId: `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`,
  title: `Mount session ${index}`,
  updatedAt: 1_000 - index,
}));
const rolloutDir = path.join(providerHome, '2026', '09');
fs.mkdirSync(rolloutDir, { recursive: true, mode: 0o700 });
for (const [index, row] of rows.entries()) {
  fs.writeFileSync(path.join(rolloutDir, `rollout-${row.sessionId}.jsonl`), [
    JSON.stringify({ type: 'turn_context', payload: { session_id: row.sessionId, cwd: `/fixture/mount/${index}`, model: 'fixture' } }),
    JSON.stringify({ type: 'response_item', payload: { role: 'user', content: row.title } }),
  ].join('\n') + '\n', { mode: 0o600 });
}
if (!noAppCache) {
  new SessionCatalogStore(stateRoot).write({
    provider: 'codex',
    homeIdentity,
    rows,
    coverage: { complete: true, scannedRows: rows.length, source: 'provider-metadata' },
  });
}
fs.writeFileSync(path.join(stateRoot, 'settings.json'), `${JSON.stringify({
  defaultProvider: 'codex',
  // K03's warm-snapshot matrix measures catalog→DOM. First-ever graph build
  // is separately attributed under S11 and must not leak across window runs.
  knowledgeGraphInitialBuildDone: true,
})}\n`, { mode: 0o600 });

const port = 3237;
const node22 = process.env.CORTEX_NODE22_BIN
  || execFileSync('node', ['-p', 'process.execPath'], { encoding: 'utf8' }).trim();
assert.equal(execFileSync(node22, ['-p', 'process.versions.node.split(".")[0]'], { encoding: 'utf8' }).trim(), '22',
  'Electron catalog verification requires Node 22; set CORTEX_NODE22_BIN when it is not first on PATH.');
const serverPath = path.join(root, '.next', 'standalone', 'server.js');
assert.equal(fs.existsSync(serverPath), true, 'Build standalone before the Electron mount smoke.');
let server;
let electron;
try {
  server = Bun.spawn([node22, serverPath], {
    cwd: root,
    env: {
      ...process.env,
      CORTEX_PROJECT_DIR: stateRoot,
      CORTEX_SESSION_CATALOG_TEST_MODE: '1',
      CORTEX_SESSION_CATALOG_TEST_ROOT: providerRoot,
      HOSTNAME: '127.0.0.1',
      PORT: String(port),
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const readyDeadline = Date.now() + 15_000;
  let ready = false;
  while (Date.now() < readyDeadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/status`, { cache: 'no-store' });
      if (response.ok) { ready = true; break; }
    } catch { /* server is starting */ }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(ready, true, 'Standalone server did not become ready.');
  const rootHtml = await (await fetch(`http://127.0.0.1:${port}/?mountProbe=ssr`, { cache: 'no-store' })).text();
  const ssrDefaultProvider = /defaultProvider.{0,80}codex/i.test(rootHtml) ? 'codex' : 'not-observed';

  const resultPath = path.join(electronRoot, 'result.json');
  const mainPath = path.join(electronRoot, 'main.cjs');
  fs.writeFileSync(mainPath, `
const fs = require('node:fs');
const { app, BrowserWindow } = require('electron');
const userData = process.env.CORTEX_MOUNT_USER_DATA;
const sessionData = process.env.CORTEX_MOUNT_SESSION_DATA;
const diagnose = process.env.CORTEX_MOUNT_DIAGNOSE === '1';
const runOffset = Number(process.env.CORTEX_MOUNT_RUN_OFFSET || 0);
const processStartedAt = Number(process.env.CORTEX_MOUNT_PROCESS_STARTED_AT || 0);
const resultPath = ${JSON.stringify(resultPath)};
app.setPath('userData', userData);
app.setPath('sessionData', sessionData);
const partitionPrefix = 'cortex-catalog-mount-' + process.pid;
const sanitize = (value) => String(value ?? '')
  .replaceAll(process.env.HOME || '', '<home>')
  .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '<email>')
  .replace(/(?:Bearer|token|api[_-]?key|secret)[=: ]+[A-Za-z0-9._~+\/-]{8,}/gi, '<credential>')
  .slice(0, 3000);
const diagnostics = {
  ssrDefaultProvider: process.env.CORTEX_MOUNT_SSR_DEFAULT_PROVIDER,
  phases: ['main_loaded'],
  consoleMessages: [], exceptions: [], failedLoads: [], renderGone: [], catalogRequests: [],
  apiRequests: [], networkObserverErrors: [], dom: null, catalogProbe: null, settingsProbe: null,
};
let terminalWritten = false;
const checkpoint = () => {
  if (!diagnose || terminalWritten) return;
  try { fs.writeFileSync(resultPath, JSON.stringify({ progress: true, diagnostics })); } catch {}
};
checkpoint();
process.on('uncaughtException', (error) => {
  diagnostics.phases.push('uncaught_exception');
  diagnostics.exceptions.push({ text: 'uncaughtException', description: sanitize(error?.stack || error), stack: [] });
  checkpoint();
  app.exit(70);
});
process.on('unhandledRejection', (error) => {
  diagnostics.phases.push('unhandled_rejection');
  diagnostics.exceptions.push({ text: 'unhandledRejection', description: sanitize(error?.stack || error), stack: [] });
  checkpoint();
  app.exit(71);
});
const readyWatchdog = setTimeout(() => {
  diagnostics.phases.push('ready_timeout');
  checkpoint();
  app.exit(72);
}, 10_000);
app.whenReady().then(async () => {
  clearTimeout(readyWatchdog);
  diagnostics.phases.push('ready');
  checkpoint();
  if (app.getPath('home') !== process.env.CORTEX_EXPECTED_REAL_HOME) throw new Error('Electron HOME changed.');
  const samples = [];
  const partitions = [];
  for (let index = 0; index < 1; index += 1) {
    const partition = partitionPrefix + '-' + index;
    partitions.push(partition);
    const window = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { contextIsolation: true, sandbox: true, partition } });
    diagnostics.phases.push('window_created');
    checkpoint();
    const catalogRequests = new Map();
    const apiRequests = new Map();
    window.webContents.on('console-message', (_event, levelOrDetails, message, lineNumber, sourceId) => {
      const details = levelOrDetails && typeof levelOrDetails === 'object' ? levelOrDetails : null;
      const level = details?.level ?? levelOrDetails ?? null;
      if (diagnose || Number(level) >= 2) diagnostics.consoleMessages.push({
        level,
        message: sanitize(details?.message ?? message),
        lineNumber: details?.lineNumber ?? lineNumber ?? null,
        source: sanitize(details?.sourceId ?? sourceId),
      });
      checkpoint();
    });
    window.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _url, isMainFrame) => diagnostics.failedLoads.push({ errorCode, errorDescription, isMainFrame }));
    window.webContents.on('render-process-gone', (_event, details) => diagnostics.renderGone.push({ reason: details.reason, exitCode: details.exitCode }));
    if (diagnose) {
      try {
        const filter = { urls: ['http://127.0.0.1:${port}/api/*'] };
        window.webContents.session.webRequest.onBeforeRequest(filter, (details, callback) => {
          const url = new URL(details.url);
          const apiEntry = {
            requestId: String(details.id),
            path: url.pathname,
            startedAtMs: performance.now(),
            status: null,
          };
          if (diagnostics.apiRequests.length < 200) diagnostics.apiRequests.push(apiEntry);
          apiRequests.set(details.id, apiEntry);
          if (url.pathname === '/api/session-catalog') {
          const entry = {
            requestId: String(details.id),
            provider: url.searchParams.get('provider'),
            limit: url.searchParams.get('limit'),
            refresh: url.searchParams.get('refresh'),
            hasCursor: url.searchParams.has('cursor'),
            cursorLength: url.searchParams.get('cursor')?.length || 0,
            startedAtMs: apiEntry.startedAtMs,
            status: null,
          };
          diagnostics.catalogRequests.push(entry);
          catalogRequests.set(details.id, entry);
          }
          checkpoint();
          callback({});
        });
        window.webContents.session.webRequest.onCompleted(filter, (details) => {
          const completedAtMs = performance.now();
          const apiEntry = apiRequests.get(details.id);
          if (apiEntry) Object.assign(apiEntry, { status: details.statusCode, completed: true, durationMs: completedAtMs - apiEntry.startedAtMs });
          const catalogEntry = catalogRequests.get(details.id);
          if (catalogEntry) Object.assign(catalogEntry, { status: details.statusCode, completed: true, durationMs: completedAtMs - catalogEntry.startedAtMs });
          checkpoint();
        });
        window.webContents.session.webRequest.onErrorOccurred(filter, (details) => {
          const failedAtMs = performance.now();
          const apiEntry = apiRequests.get(details.id);
          if (apiEntry) Object.assign(apiEntry, { failed: true, errorText: sanitize(details.error), durationMs: failedAtMs - apiEntry.startedAtMs });
          const catalogEntry = catalogRequests.get(details.id);
          if (catalogEntry) Object.assign(catalogEntry, { failed: true, errorText: sanitize(details.error), durationMs: failedAtMs - catalogEntry.startedAtMs });
          checkpoint();
        });
        diagnostics.phases.push('network_observer_ready');
        checkpoint();
      } catch (error) {
        diagnostics.networkObserverErrors.push(sanitize(error?.stack || error));
        checkpoint();
      }
    }
    let domReadyAt = 0;
    window.webContents.once('dom-ready', () => { domReadyAt = performance.now(); });
    await window.loadURL('http://127.0.0.1:${port}/?mountRun=' + (runOffset + index));
    diagnostics.phases.push('load_resolved');
    checkpoint();
    const deadline = Date.now() + 15_000;
    let mountedRows = 0;
    while (Date.now() < deadline) {
      mountedRows = await window.webContents.executeJavaScript("document.querySelectorAll('.session-item').length");
      if (mountedRows > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (!domReadyAt || mountedRows < 1 || mountedRows > 100) {
      await new Promise((resolve) => setTimeout(resolve, diagnose ? 250 : 0));
      diagnostics.dom = await window.webContents.executeJavaScript("({ readyState: document.readyState, scriptCount: document.scripts.length, sidebarCount: document.querySelectorAll('#sidebar').length, activeProvider: document.querySelector('.provider-selector button.active')?.getAttribute('aria-label') || null, providerButtons: Array.from(document.querySelectorAll('.provider-selector button')).map(node => ({ label: node.getAttribute('aria-label'), active: node.classList.contains('active'), disabled: node.disabled })), loadingTexts: Array.from(document.querySelectorAll('.loading')).map(node => (node.textContent || '').trim()).filter(Boolean).slice(0, 10), projectGroupCount: document.querySelectorAll('.project-group').length, alertTexts: Array.from(document.querySelectorAll('[role=alert]')).map(node => (node.textContent || '').trim()).filter(Boolean).slice(0, 10), alertClasses: Array.from(document.querySelectorAll('[role=alert]')).map(node => node.className || null), selectedTabClass: document.querySelector('[role=tab][aria-selected=true]')?.className || null, newSessionButtonCount: document.querySelectorAll('.new-session-btn').length, sessionRowCount: document.querySelectorAll('.session-item').length })");
      diagnostics.catalogProbe = await window.webContents.executeJavaScript("fetch('/api/session-catalog?provider=codex&limit=100', { cache: 'no-store' }).then(async response => { const value = await response.json().catch(() => null); return { status: response.status, generation: value?.generation ?? null, rows: Array.isArray(value?.rows) ? value.rows.length : -1, totalRows: value?.totalRows ?? null, nextCursorLength: typeof value?.nextCursor === 'string' ? value.nextCursor.length : 0, coverageComplete: value?.coverage?.complete ?? null, error: value?.error ?? null, code: value?.code ?? null }; }).catch(error => ({ status: 0, rows: -1, totalRows: null, error: String(error) }))");
      diagnostics.settingsProbe = await window.webContents.executeJavaScript("fetch('/api/settings', { cache: 'no-store' }).then(async response => { const value = await response.json().catch(() => null); return { status: response.status, defaultProvider: value?.defaultProvider ?? null }; }).catch(() => ({ status: 0, defaultProvider: null }))");
      checkpoint();
      throw new Error('Renderer rows unavailable or unbounded: ' + mountedRows + '; diagnostics=' + JSON.stringify(diagnostics));
    }
    samples.push({ mountToRowsMs: performance.now() - domReadyAt, processToRowsMs: Date.now() - processStartedAt, mountedRows });
    window.destroy();
  }
  terminalWritten = true;
  fs.writeFileSync(resultPath, JSON.stringify({
    samples,
    isolation: { userData: app.getPath('userData'), sessionData: app.getPath('sessionData'), home: app.getPath('home'), partitions },
    ...(diagnose ? { diagnostics } : {}),
  }));
  app.quit();
}).catch((error) => {
  terminalWritten = true;
  fs.writeFileSync(resultPath, JSON.stringify({ error: error && error.stack || String(error), diagnostics }));
  app.quit();
});
`, { mode: 0o600 });
  execFileSync(node22, ['--check', mainPath], { stdio: 'pipe' });
  electronRun: {
  if (validateMain) {
    console.log('Generated K03 Electron main syntax verification passed.');
    break electronRun;
  }
  const samples = [];
  const observedPartitions = [];
  for (let runIndex = 0; runIndex < runs; runIndex += 1) {
    fs.rmSync(resultPath, { force: true });
    const processStartedAt = Date.now();
    electron = Bun.spawn([electronPath, mainPath], {
      cwd: root,
      env: {
        ...process.env,
        CORTEX_EXPECTED_REAL_HOME: os.homedir(),
        CORTEX_MOUNT_USER_DATA: userData,
        CORTEX_MOUNT_SESSION_DATA: sessionData,
        CORTEX_MOUNT_DIAGNOSE: diagnose ? '1' : '0',
        CORTEX_MOUNT_PROCESS_STARTED_AT: String(processStartedAt),
        CORTEX_MOUNT_RUN_OFFSET: String(runIndex),
        CORTEX_MOUNT_SSR_DEFAULT_PROVIDER: ssrDefaultProvider,
      },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const exitCode = await Promise.race([
      electron.exited,
      new Promise((resolve) => setTimeout(
        () => resolve('timeout'),
        diagnose ? 45_000 : 20_000,
      )),
    ]);
    if (exitCode === 'timeout') {
      electron.kill();
      await Promise.race([electron.exited, new Promise((resolve) => setTimeout(resolve, 5_000))]);
      const partial = fs.existsSync(resultPath) ? fs.readFileSync(resultPath, 'utf8') : 'no diagnostic checkpoint';
      throw new Error(`Electron mount smoke timed out on run ${runIndex}; partial=${partial}`);
    }
    const stdout = await new Response(electron.stdout).text();
    const stderr = await new Response(electron.stderr).text();
    assert.equal(exitCode, 0, `run ${runIndex}: ${stdout}\n${stderr}`);
    assert.equal(fs.existsSync(resultPath), true, `Electron mount smoke run ${runIndex} returned no result.`);
    const result = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
    assert.equal(result.error, undefined, `run ${runIndex}: ${result.error}`);
    assert.deepEqual(result.isolation, { userData, sessionData, home: os.homedir(), partitions: result.isolation.partitions });
    assert.equal(result.isolation.partitions.length, 1);
    for (const partition of result.isolation.partitions) {
      assert.match(partition, /^cortex-catalog-mount-\d+-0$/);
      observedPartitions.push(partition);
    }
    samples.push(...result.samples);
    electron = undefined;
  }
  assert.equal(samples.length, runs);
  assert.equal(new Set(observedPartitions).size, runs);
  const values = samples.map((sample) => sample.mountToRowsMs).sort((left, right) => left - right);
  const processValues = samples.map((sample) => sample.processToRowsMs).sort((left, right) => left - right);
  const p95 = values[Math.ceil(values.length * 0.95) - 1];
  const processP95 = processValues[Math.ceil(processValues.length * 0.95) - 1];
  if (matrix) {
    assert.ok(p95 <= 500, `Warm Electron mount p95 ${p95.toFixed(2)} ms exceeded 500 ms.`);
    assert.ok(processP95 <= 2_000, `Warm Electron process-to-row p95 ${processP95.toFixed(2)} ms exceeded 2 s.`);
  }
  console.log(JSON.stringify({ mode: diagnose ? 'diagnose' : noAppCache ? 'no-app-cache' : matrix ? 'matrix' : 'smoke', runs, p95, processP95, samples }, null, 2));
  }
} finally {
  electron?.kill();
  server?.kill();
  await Promise.allSettled([electron?.exited, server?.exited].filter(Boolean));
  fs.rmSync(stateRoot, { recursive: true, force: true });
  fs.rmSync(providerRoot, { recursive: true, force: true });
  fs.rmSync(electronRoot, { recursive: true, force: true });
}
