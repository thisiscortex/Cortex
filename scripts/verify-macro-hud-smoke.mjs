#!/usr/bin/env node
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { execFile, spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { removeVerifierTempDir } from './lib/verification-platform.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const require = createRequire(import.meta.url);
const { createComputerControlBridge } = require(path.join(ROOT, 'electron', 'computer-control-main.js'));

const EXTERNAL_APP_URL = (process.env.CORTEX_APP_URL || '').trim().replace(/\/+$/, '');
let APP_URL = EXTERNAL_APP_URL;
// A caller who supplies CORTEX_APP_URL intentionally owns the running app and
// its recording directory. The default verifier mode instead creates both
// underneath a temporary state root so it never reads or mutates developer
// runtime state.
let RECORDINGS_DIR = EXTERNAL_APP_URL
  ? path.resolve(process.env.CC_RECORDINGS_DIR || path.join(ROOT, 'recordings'))
  : '';
let LIVE_STATE_OWNER_PID = null;
const OUT_DIR = path.resolve(process.env.MACRO_HUD_SMOKE_DIR || path.join(os.tmpdir(), `cortex-macro-hud-${Date.now()}`));
const STATE_FILES = ['.recorder-state.json', '.macro-live.json', '.replay-state.json'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function availablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function routeReady(url) {
  try {
    const response = await fetch(`${url}/api/action-macro`, { signal: AbortSignal.timeout(2_000) });
    return response.ok;
  } catch { return false; }
}

function launchNextServer({ port, stateRoot, actionMacroUrl }) {
  const child = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '-H', '127.0.0.1', '-p', String(port)], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      CORTEX_PROJECT_DIR: stateRoot,
      CORTEX_DATA_DIR: path.join(stateRoot, 'data'),
      CC_RECORDINGS_DIR: RECORDINGS_DIR,
      // This is deliberately required by app/api/action-macro: the test must
      // fail rather than fall back to an unrelated development Electron bridge
      // at 127.0.0.1:3231.
      ELECTRON_ACTION_MACRO_URL: actionMacroUrl,
      NEXT_TELEMETRY_DISABLED: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true,
  });
  let diagnostics = '';
  child.stdout.on('data', (chunk) => { diagnostics = `${diagnostics}${chunk}`.slice(-8_000); });
  child.stderr.on('data', (chunk) => { diagnostics = `${diagnostics}${chunk}`.slice(-8_000); });
  return { child, diagnostics: () => diagnostics };
}

async function waitForRoute(nextServer, url) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const { child } = nextServer;
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Macro HUD server exited early (${child.exitCode ?? child.signalCode}): ${nextServer.diagnostics()}`);
    }
    if (await routeReady(url)) return;
    await sleep(250);
  }
  throw new Error(`Macro HUD server did not become ready: ${nextServer.diagnostics()}`);
}

async function ensureAppServer() {
  if (EXTERNAL_APP_URL) {
    if (await routeReady(APP_URL)) {
      return { external: true, stateRoot: null, bridge: null, nextServer: null };
    }
    throw new Error(`CORTEX_APP_URL did not provide a ready /api/action-macro route: ${APP_URL}`);
  }

  const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-macro-hud-state-'));
  RECORDINGS_DIR = path.join(stateRoot, 'recordings');
  fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
  const runtime = {
    external: false,
    stateRoot,
    bridge: createComputerControlBridge({ preferredPort: 0, recordingsDir: RECORDINGS_DIR }),
    nextServer: null,
  };

  const port = await availablePort();
  APP_URL = `http://127.0.0.1:${port}`;
  try {
    await runtime.bridge.start();
    const actionMacroUrl = runtime.bridge.actionMacroUrl();
    if (!actionMacroUrl) throw new Error('Self-hosted macro bridge did not publish an action-macro URL.');
    runtime.nextServer = launchNextServer({ port, stateRoot, actionMacroUrl });
    await waitForRoute(runtime.nextServer, APP_URL);
    return runtime;
  } catch (error) {
    try {
      await shutdownRuntime(runtime);
    } catch (cleanupError) {
      console.error(`Unable to completely clean up failed Macro HUD setup: ${cleanupError?.message || cleanupError}`);
    }
    throw error;
  }
}

function isExited(child) {
  return !child || child.exitCode !== null || child.signalCode !== null;
}

function waitForProcessExit(child, timeoutMs) {
  if (isExited(child)) return Promise.resolve({ code: child?.exitCode, signal: child?.signalCode });
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      child.removeListener('exit', onExit);
      child.removeListener('error', onError);
    };
    const onExit = (code, signal) => {
      cleanup();
      resolve({ code, signal });
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Macro HUD Next server did not exit within ${timeoutMs}ms.`));
    }, timeoutMs);
    child.once('exit', onExit);
    child.once('error', onError);
    if (isExited(child)) onExit(child.exitCode, child.signalCode);
  });
}

function taskkillTree(pid) {
  return new Promise((resolve) => {
    try {
      execFile('taskkill.exe', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10_000 }, () => resolve());
    } catch {
      resolve();
    }
  });
}

async function terminateProcess(child, signal) {
  if (isExited(child) || !child.pid) return;
  if (process.platform === 'win32') {
    await taskkillTree(child.pid);
  } else {
    try {
      process.kill(-child.pid, signal);
    } catch {
      try { child.kill(signal); } catch {}
    }
  }
}

async function stopLocalServer(nextServer) {
  const child = nextServer?.child || nextServer;
  if (isExited(child)) return;
  const gracefulExit = waitForProcessExit(child, 15_000);
  await terminateProcess(child, 'SIGTERM');
  try {
    await gracefulExit;
  } catch {
    await terminateProcess(child, 'SIGKILL');
    await waitForProcessExit(child, 5_000);
  }
}

async function startLiveStateOwner() {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], {
    stdio: 'ignore',
    windowsHide: true,
  });
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  if (!child.pid) throw new Error('Could not start the Macro HUD live-state owner.');
  return child;
}

async function stopLiveStateOwner(child) {
  if (isExited(child)) return;
  const exit = waitForProcessExit(child, 5_000);
  await terminateProcess(child, 'SIGTERM');
  try {
    await exit;
  } catch {
    await terminateProcess(child, 'SIGKILL');
    await waitForProcessExit(child, 5_000);
  }
}

async function shutdownRuntime(runtime) {
  if (!runtime) return;
  const failures = [];
  if (runtime.nextServer) {
    try { await stopLocalServer(runtime.nextServer); } catch (error) { failures.push(error); }
  }
  if (runtime.bridge) {
    try { await runtime.bridge.stop(); } catch (error) { failures.push(error); }
  }
  if (runtime.stateRoot) {
    try { await removeVerifierTempDir(runtime.stateRoot); } catch (error) { failures.push(error); }
  }
  if (failures.length) {
    throw new AggregateError(failures, 'Macro HUD self-hosted runtime cleanup failed.');
  }
}

function atomicWrite(file, payload) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2));
  fs.renameSync(tmp, file);
}

function removeFile(file) {
  try {
    fs.unlinkSync(file);
  } catch {}
}

function file(name) {
  return path.join(RECORDINGS_DIR, name);
}

async function readActionMacro() {
  const res = await fetch(`${APP_URL}/api/action-macro`);
  const body = await res.text();
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    throw new Error(`Expected JSON from ${APP_URL}/api/action-macro, got: ${body.slice(0, 200)}`);
  }
  if (!res.ok) throw new Error(`GET /api/action-macro failed (${res.status}): ${JSON.stringify(data)}`);
  return data;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function run(fileName, args) {
  return new Promise((resolve, reject) => {
    execFile(fileName, args, { timeout: 6000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(`${fileName} ${args.join(' ')} failed: ${stderr || err.message}`));
      resolve({ stdout, stderr });
    });
  });
}

async function captureTop(name) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const out = path.join(OUT_DIR, `${name}.png`);
  if (process.platform === 'darwin') {
    await run('screencapture', ['-x', '-R0,0,1800,140', out]);
    return out;
  }
  if (process.platform === 'win32') {
    const escaped = out.replace(/'/g, "''");
    const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
$width = [Math]::Min(1800, $bounds.Width)
$height = [Math]::Min(140, $bounds.Height)
$bitmap = New-Object System.Drawing.Bitmap $width, $height
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $bitmap.Size)
$bitmap.Save('${escaped}', [System.Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose()
$bitmap.Dispose()
`;
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
    return out;
  }
  return null;
}

function backupRuntimeFiles() {
  const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-macro-hud-state-'));
  for (const name of STATE_FILES) {
    const source = file(name);
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(backupDir, name));
    else fs.writeFileSync(path.join(backupDir, `${name}.absent`), '');
  }
  return backupDir;
}

function restoreRuntimeFiles(backupDir) {
  for (const name of STATE_FILES) {
    const target = file(name);
    const backup = path.join(backupDir, name);
    const absent = path.join(backupDir, `${name}.absent`);
    if (fs.existsSync(absent)) removeFile(target);
    else if (fs.existsSync(backup)) fs.copyFileSync(backup, target);
  }
}

function writeRecordingState(status, extra = {}) {
  atomicWrite(file('.recorder-state.json'), {
    pid: LIVE_STATE_OWNER_PID,
    name: 'hud-smoke-test',
    startedAt: new Date(Date.now() - 1200).toISOString(),
    status,
    ...extra,
  });
}

function writeReplayState(status, extra = {}) {
  atomicWrite(file('.replay-state.json'), {
    pid: LIVE_STATE_OWNER_PID,
    recordingName: 'hud-smoke-test',
    startedAt: new Date(Date.now() - 1200).toISOString(),
    updatedAt: Date.now(),
    status,
    stepIndex: 2,
    stepCount: 4,
    ...extra,
  });
}

function writeLive(payload) {
  atomicWrite(file('.macro-live.json'), { updatedAt: Date.now(), ...payload });
}

async function main() {
  let runtime = null;
  let backupDir = null;
  let liveStateOwner = null;
  let mainError = null;
  const screenshots = [];
  try {
    runtime = await ensureAppServer();
    fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
    if (runtime.external) backupDir = backupRuntimeFiles();
    liveStateOwner = await startLiveStateOwner();
    LIVE_STATE_OWNER_PID = liveStateOwner.pid;
    console.log(`Recordings dir: ${RECORDINGS_DIR}`);
    console.log(`Using ${runtime.external ? 'external' : 'self-hosted'} app ${APP_URL}`);
    const initial = await readActionMacro();
    console.log(`Initial state: recording=${initial.recording === true}, replaying=${initial.replaying === true}`);

    writeReplayState('done', {
      endedAt: new Date(Date.now() - 12_000).toISOString(),
      updatedAt: Date.now() - 12_000,
      stepIndex: 4,
      stepCount: 4,
    });
    removeFile(file('.recorder-state.json'));
    removeFile(file('.macro-live.json'));
    const staleTerminal = await readActionMacro();
    assert(!staleTerminal.replay, 'stale terminal replay state should be filtered from /api/action-macro');

    writeRecordingState('recording');
    writeLive({
      mode: 'recording',
      recordingName: 'hud-smoke-test',
      action: { kind: 'type_text', label: 'Typing "HUD smoke test"...' },
    });
    removeFile(file('.replay-state.json'));
    await sleep(850);
    const activeRecording = await readActionMacro();
    assert(activeRecording.recording === true, 'recording state should be active');
    assert(activeRecording.live?.mode === 'recording', 'recording live status should be exposed');
    screenshots.push(['recording', await captureTop('recording')]);

    writeRecordingState('recording');
    writeLive({
      mode: 'recording',
      updatedAt: Date.now() - 5000,
      recordingName: 'hud-smoke-test',
      action: { kind: 'type_text', label: 'STALE LABEL SHOULD NOT BE USED' },
    });
    await sleep(650);
    const staleLive = await readActionMacro();
    assert(staleLive.recording === true, 'stale-live recording state should remain active');
    assert(!staleLive.live, 'stale live status should be omitted from /api/action-macro');
    screenshots.push(['stale-recording-fallback', await captureTop('stale-recording-fallback')]);

    writeRecordingState('recording', { pid: 999_999_999 });
    removeFile(file('.macro-live.json'));
    await sleep(250);
    const deadRecorder = await readActionMacro();
    assert(deadRecorder.recording === false, 'dead recorder pid should not be treated as active');
    screenshots.push(['recording-stopped', await captureTop('recording-stopped')]);
    await sleep(1150);

    writeRecordingState('done', {
      stepCount: 3,
      durationMs: 2200,
      endedAt: new Date().toISOString(),
    });
    removeFile(file('.macro-live.json'));
    await sleep(250);
    screenshots.push(['recording-saved', await captureTop('recording-saved')]);
    await sleep(1150);

    removeFile(file('.recorder-state.json'));
    writeReplayState('replaying');
    writeLive({
      mode: 'replaying',
      recordingName: 'hud-smoke-test',
      stepIndex: 2,
      stepCount: 4,
      action: { kind: 'click', label: 'Replaying step 2/4: Click (320,240)', x: 320, y: 240 },
    });
    await sleep(850);
    const activeReplay = await readActionMacro();
    assert(activeReplay.replaying === true, 'replay state should be active');
    assert(activeReplay.live?.mode === 'replaying', 'replay live status should be exposed');
    screenshots.push(['replay', await captureTop('replay')]);

    writeReplayState('replaying', { pid: 999_999_999 });
    removeFile(file('.macro-live.json'));
    await sleep(250);
    const deadReplay = await readActionMacro();
    assert(deadReplay.replaying === false, 'dead replay pid should not be treated as active');
    screenshots.push(['replay-stopped', await captureTop('replay-stopped')]);
    await sleep(1400);

    writeReplayState('replaying', { stepIndex: 7, stepCount: 12 });
    writeLive({
      mode: 'replaying',
      recordingName: 'hud-smoke-test',
      stepIndex: 7,
      stepCount: 12,
      action: { kind: 'click', label: 'Replaying step 7/12: Click (200,120)', x: 200, y: 120 },
    });
    await sleep(500);
    writeReplayState('error', {
      endedAt: new Date().toISOString(),
      stepIndex: 7,
      stepCount: 12,
      error: 'simulated failure',
    });
    removeFile(file('.macro-live.json'));
    await sleep(250);
    screenshots.push(['replay-error', await captureTop('replay-error')]);
    await sleep(1400);

    writeReplayState('replaying', { stepIndex: 4, stepCount: 4 });
    writeLive({
      mode: 'replaying',
      recordingName: 'hud-smoke-test',
      stepIndex: 4,
      stepCount: 4,
      action: { kind: 'press_key', label: 'Replaying step 4/4: Press enter' },
    });
    await sleep(500);
    writeReplayState('done', {
      endedAt: new Date().toISOString(),
      stepIndex: 4,
      stepCount: 4,
    });
    await sleep(250);
    screenshots.push(['replay-complete', await captureTop('replay-complete')]);
    await sleep(1150);

    console.log('HUD smoke verification passed.');
    for (const [label, screenshot] of screenshots) {
      if (screenshot) console.log(`${label}: ${screenshot}`);
      else console.log(`${label}: screenshot skipped on ${process.platform}`);
    }
  } catch (error) {
    mainError = error;
    throw error;
  } finally {
    const cleanupFailures = [];
    if (liveStateOwner) {
      try {
        await stopLiveStateOwner(liveStateOwner);
        LIVE_STATE_OWNER_PID = null;
      } catch (error) {
        cleanupFailures.push(error);
      }
    }
    if (backupDir) {
      try {
        restoreRuntimeFiles(backupDir);
        await removeVerifierTempDir(backupDir);
        console.log(`Runtime state restored from ${backupDir}`);
      } catch (error) {
        cleanupFailures.push(error);
      }
    }
    if (runtime) {
      try {
        await shutdownRuntime(runtime);
        if (!runtime.external) console.log(`Temporary Macro HUD state removed from ${runtime.stateRoot}`);
      } catch (error) {
        cleanupFailures.push(error);
      }
    }
    if (cleanupFailures.length) {
      const cleanupError = new AggregateError(cleanupFailures, 'Macro HUD verifier cleanup failed.');
      if (mainError) {
        console.error(cleanupError.message);
      } else {
        throw cleanupError;
      }
    }
  }
}

main().catch((err) => {
  console.error(err?.stack || err?.message || String(err));
  process.exit(1);
});
