import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { removeVerifierTempDir } from './lib/verification-platform.mjs';

if (process.platform !== 'win32') {
  console.log('Windows unpacked smoke: skipped (Windows-only runtime proof)');
  process.exit(0);
}

const root = process.cwd();
const unpacked = resolveUnpackedDirectory(process.argv[2]);
const { readBakedProfile } = createRequire(import.meta.url)('../electron/product-profile.js');
const profile = readBakedProfile(path.join(unpacked, 'resources'));
assert.ok(profile && path.basename(profile.productName) === profile.productName, 'Unpacked product profile is missing or unsafe');
const executable = path.join(unpacked, `${profile.productName}.exe`);
assert.ok(fs.existsSync(executable), `Unpacked Cortex executable not found: ${executable}`);

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex packaged smoke '));
const projectDir = path.join(temporary, 'project state');
const dataDir = path.join(temporary, 'private data');
const reportFile = path.join(temporary, 'windows-release-smoke.json');
const logFile = path.join(temporary, 'electron.log');
fs.mkdirSync(projectDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(temporary, '.cortex-release-smoke.json'), JSON.stringify({ pid: process.pid }));

let modelRequests = 0;
let completionRequests = 0;
const localServer = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url || '/', 'http://127.0.0.1');
  if (req.method === 'GET' && (requestUrl.pathname === '/v1/models' || requestUrl.pathname === '/api/tags')) {
    modelRequests += 1;
    return json(res, 200, requestUrl.pathname === '/api/tags'
      ? { models: [{ name: 'cortex-smoke:latest', model: 'cortex-smoke:latest' }] }
      : { object: 'list', data: [{ id: 'cortex-smoke:latest', object: 'model', owned_by: 'cortex-smoke' }] });
  }
  if (req.method === 'GET' && requestUrl.pathname === '/api/version') {
    return json(res, 200, { version: '0.0.0-cortex-smoke' });
  }
  if (req.method === 'POST' && requestUrl.pathname === '/v1/chat/completions') {
    completionRequests += 1;
    await readBody(req);
    return json(res, 200, {
      id: 'chatcmpl-cortex-smoke',
      object: 'chat.completion',
      model: 'cortex-smoke:latest',
      choices: [{ index: 0, message: { role: 'assistant', content: 'CORTEX_LOCAL_SMOKE_OK' }, finish_reason: 'stop' }],
    });
  }
  return json(res, 404, { error: 'not found' });
});

let child;
let stdout = '';
let stderr = '';
try {
  await listen(localServer);
  const address = localServer.address();
  assert.ok(address && typeof address !== 'string');
  fs.writeFileSync(path.join(projectDir, 'settings.json'), `${JSON.stringify({
    defaultProvider: 'local',
    agentModelByProvider: { local: 'cortex-smoke:latest' },
    localLlm: {
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      label: 'Ollama release smoke',
      cachedModels: ['cortex-smoke:latest'],
      supportsTools: false,
      runtimeId: 'ollama',
    },
  }, null, 2)}\n`);

  child = spawn(executable, [], {
    cwd: unpacked,
    env: {
      ...process.env,
      CORTEX_DATA_DIR: dataDir,
      CORTEX_PROJECT_DIR: projectDir,
      CORTEX_INTERNAL_BROWSER_DIR: path.join(temporary, 'browser state'),
      CORTEX_WINDOWS_RELEASE_SMOKE: '1',
      CORTEX_WINDOWS_RELEASE_SMOKE_DIR: temporary,
      CORTEX_WINDOWS_RELEASE_SMOKE_FILE: reportFile,
      CORTEX_CHAT_HUD: '0',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => { stdout = appendBounded(stdout, chunk); });
  child.stderr.on('data', (chunk) => { stderr = appendBounded(stderr, chunk); });

  const report = await waitForReportOrExit(child, reportFile, 120_000);
  const exit = await waitForExit(child, 30_000);
  fs.writeFileSync(logFile, `${stdout}\n--- stderr ---\n${stderr}`);

  assert.equal(exit.code, 0, `Unpacked Cortex exited ${exit.code}; log: ${logFile}\n${stderr.slice(-2_000)}`);
  assert.equal(report.ok, true, `Packaged smoke failed: ${report.error || JSON.stringify(report)}`);
  assert.ok(modelRequests > 0, 'Packaged Cortex did not query the deterministic local model endpoint');
  assert.equal(completionRequests, 1, 'Packaged Cortex did not make exactly one deterministic inference request');
  assert.deepEqual(Object.keys(report.checks).sort(), [
    'computerControl',
    'internalBrowserBridge',
    'localDiscovery',
    'localInference',
    'packagedAssets',
    'rootUi',
    'status',
    'terminal',
  ]);

  await assertNoPackagedProcesses(unpacked);
  console.log(`Windows unpacked smoke passed: ${executable}`);
  console.log(`Evidence: ${JSON.stringify(report.checks)}`);
} finally {
  if (child && child.exitCode === null) {
    spawnSync('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 10_000 });
  }
  await new Promise((resolve) => localServer.close(resolve));
  await removeVerifierTempDir(temporary);
}

function resolveUnpackedDirectory(input) {
  if (input) return path.resolve(input);
  const dist = path.join(root, 'dist-electron');
  const candidates = fs.existsSync(dist)
    ? fs.readdirSync(dist, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /win-unpacked$/i.test(entry.name))
      .map((entry) => path.join(dist, entry.name))
    : [];
  assert.equal(candidates.length, 1, `Expected one *win-unpacked directory under ${dist}, found ${candidates.length}`);
  return candidates[0];
}

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Connection: 'close' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
}

function appendBounded(current, chunk) {
  return `${current}${String(chunk)}`.slice(-200_000);
}

async function waitForReportOrExit(processHandle, file, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
    if (processHandle.exitCode !== null) {
      throw new Error(`Unpacked Cortex exited before writing its smoke report (code ${processHandle.exitCode})\n${stderr.slice(-2_000)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for the unpacked Cortex smoke report`);
}

function waitForExit(processHandle, timeoutMs) {
  if (processHandle.exitCode !== null) return Promise.resolve({ code: processHandle.exitCode, signal: processHandle.signalCode });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Unpacked Cortex did not exit within ${timeoutMs}ms after its smoke report`)), timeoutMs);
    processHandle.once('error', (error) => { clearTimeout(timer); reject(error); });
    processHandle.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
  });
}

async function assertNoPackagedProcesses(packageDir) {
  const escaped = packageDir.replace(/'/g, "''");
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const result = spawnSync('powershell.exe', [
      '-NoProfile',
      '-Command',
      `$root='${escaped}'; @(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -notin @($PID,${process.pid},${process.ppid}) -and (($_.ExecutablePath -and $_.ExecutablePath.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)) -or ($_.CommandLine -and $_.CommandLine.IndexOf($root,[StringComparison]::OrdinalIgnoreCase) -ge 0)) } | Select-Object ProcessId,Name,ExecutablePath,CommandLine) | ConvertTo-Json -Compress`,
    ], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
    if (result.status === 0) {
      const text = result.stdout.trim();
      const processes = text ? JSON.parse(text) : [];
      if ((Array.isArray(processes) ? processes : [processes]).length === 0) return;
      if (attempt === 9) throw new Error(`Packaged process remained after shutdown: ${text}`);
    } else if (attempt === 9) {
      throw new Error(`Could not inspect post-smoke processes: ${result.stderr || result.error?.message}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}
