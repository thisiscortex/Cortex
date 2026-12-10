#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const PORT = parsePort(process.env.TRADINGVIEW_CDP_PORT);
const DATA_DIR = process.env.CORTEX_DOPAMINE_DATA_DIR
  ? path.resolve(process.env.CORTEX_DOPAMINE_DATA_DIR)
  : path.join(path.dirname(ROOT), 'data');
const STATUS_FILE = path.join(DATA_DIR, 'tradingview-connection.json');
const LOCK_FILE = path.join(DATA_DIR, 'tradingview-recovery.lock');
const MCP_CLI = path.join(ROOT, 'tradingview-mcp', 'src', 'cli', 'index.js');
const LOCK_STALE_MS = 60_000;
const FIRST_LAUNCH_RETRY_WAIT_MS = 8_000;

function parsePort(value) {
  const parsed = Number.parseInt(value || '9222', 10);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : 9222;
}

function decideRecovery({ connected, running, installed }) {
  if (connected) return 'reuse';
  if (!installed) return 'unavailable';
  return running ? 'restart' : 'launch';
}

function ensurePrivateDirectory(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(directory, 0o700); } catch {}
}

function writePrivateJson(file, value) {
  ensurePrivateDirectory(path.dirname(file));
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  try { fs.chmodSync(temporary, 0o600); } catch {}
  fs.renameSync(temporary, file);
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error && error.code === 'EPERM';
  }
}

function readLock() {
  try {
    const parsed = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
    return {
      pid: Number(parsed.pid),
      startedAtMs: Date.parse(parsed.startedAt),
    };
  } catch {
    try {
      return { pid: 0, startedAtMs: fs.statSync(LOCK_FILE).mtimeMs };
    } catch {
      return { pid: 0, startedAtMs: 0 };
    }
  }
}

function acquireLock() {
  ensurePrivateDirectory(DATA_DIR);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const descriptor = fs.openSync(LOCK_FILE, 'wx', 0o600);
      fs.writeFileSync(descriptor, `${JSON.stringify({
        pid: process.pid,
        startedAt: new Date().toISOString(),
      })}\n`);
      fs.closeSync(descriptor);
      return true;
    } catch (error) {
      if (!error || error.code !== 'EEXIST') throw error;
      const current = readLock();
      const recent = Date.now() - current.startedAtMs < LOCK_STALE_MS;
      if (recent && processAlive(current.pid)) return false;
      try { fs.unlinkSync(LOCK_FILE); } catch {}
    }
  }
  return false;
}

function releaseLock() {
  try {
    const current = readLock();
    if (current.pid === process.pid) fs.unlinkSync(LOCK_FILE);
  } catch {}
}

function probeCdp(port = PORT, timeoutMs = 1_000) {
  return new Promise((resolve) => {
    const request = http.get({
      host: '127.0.0.1',
      port,
      path: '/json/version',
      timeout: timeoutMs,
    }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        if (body.length < 64 * 1024) body += chunk;
      });
      response.on('end', () => {
        if (response.statusCode !== 200) return resolve(false);
        try {
          const value = JSON.parse(body);
          resolve(Boolean(value && (value.Browser || value['User-Agent'])));
        } catch {
          resolve(false);
        }
      });
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(false));
  });
}

function commandOutput(command, args) {
  try {
    const result = spawnSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5_000,
      windowsHide: true,
    });
    return result.status === 0 ? result.stdout.trim() : '';
  } catch {
    return '';
  }
}

function tradingViewRunning(platform = process.platform) {
  if (platform === 'win32') {
    return /TradingView\.exe/i.test(commandOutput('tasklist', ['/FI', 'IMAGENAME eq TradingView.exe', '/NH']));
  }
  if (platform === 'darwin') return Boolean(commandOutput('pgrep', ['-x', 'TradingView']));
  return Boolean(commandOutput('pgrep', ['-x', 'tradingview']))
    || Boolean(commandOutput('pgrep', ['-x', 'TradingView']));
}

function tradingViewExecutable(platform = process.platform, env = process.env) {
  const home = os.homedir();
  const paths = {
    darwin: [
      '/Applications/TradingView.app/Contents/MacOS/TradingView',
      path.join(home, 'Applications', 'TradingView.app', 'Contents', 'MacOS', 'TradingView'),
    ],
    win32: [
      env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'TradingView', 'TradingView.exe'),
      env.PROGRAMFILES && path.join(env.PROGRAMFILES, 'TradingView', 'TradingView.exe'),
      env['PROGRAMFILES(X86)'] && path.join(env['PROGRAMFILES(X86)'], 'TradingView', 'TradingView.exe'),
    ],
    linux: [
      '/opt/TradingView/tradingview',
      '/opt/TradingView/TradingView',
      path.join(home, '.local', 'share', 'TradingView', 'TradingView'),
      '/usr/bin/tradingview',
      '/snap/tradingview/current/tradingview',
    ],
  };
  const installed = (paths[platform] || paths.linux).filter(Boolean).find((candidate) => fs.existsSync(candidate));
  if (installed) return installed;
  return platform === 'win32'
    ? commandOutput('where', ['TradingView.exe']).split(/\r?\n/)[0]
    : commandOutput('which', ['tradingview']).split(/\r?\n/)[0];
}

function tradingViewInstalled(platform = process.platform, env = process.env) {
  return Boolean(tradingViewExecutable(platform, env));
}

function runBestEffort(command, args, timeout = 5_000) {
  try {
    spawnSync(command, args, {
      stdio: 'ignore',
      timeout,
      windowsHide: true,
    });
  } catch {}
}

function waitForTradingViewToStop(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  const signal = new Int32Array(new SharedArrayBuffer(4));
  while (Date.now() < deadline) {
    if (!tradingViewRunning()) return true;
    Atomics.wait(signal, 0, 0, 250);
  }
  return !tradingViewRunning();
}

function stopTradingViewForRestart(platform = process.platform) {
  if (!tradingViewRunning(platform)) return;
  if (platform === 'darwin') {
    runBestEffort('osascript', ['-e', 'tell application "TradingView" to quit']);
  } else if (platform === 'win32') {
    runBestEffort('taskkill', ['/IM', 'TradingView.exe', '/T']);
  } else {
    runBestEffort('pkill', ['-TERM', '-x', 'tradingview']);
    runBestEffort('pkill', ['-TERM', '-x', 'TradingView']);
  }
  if (waitForTradingViewToStop(8_000)) return;

  // Use an exact main-process termination as a bounded fallback. Avoid the
  // upstream CLI's broad `pkill -f TradingView`, which also matches helpers.
  if (platform === 'win32') {
    runBestEffort('taskkill', ['/F', '/IM', 'TradingView.exe', '/T']);
  } else {
    runBestEffort('pkill', ['-TERM', '-x', 'TradingView']);
    runBestEffort('pkill', ['-TERM', '-x', 'tradingview']);
  }
  if (!waitForTradingViewToStop(4_000)) {
    throw new Error('TradingView is still running and could not be restarted safely. Close it manually and retry.');
  }
}

function sanitizedEnvironment() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/(private.?key|seed|mnemonic|password|secret|token|credential|auth)/i.test(key)) delete env[key];
  }
  env.DOPAMINE_HYPERLIQUID_ROOT = ROOT;
  env.TRADINGVIEW_MCP_ROOT = path.join(ROOT, 'tradingview-mcp');
  return env;
}

function launchOrRestart(decision) {
  if (decision === 'restart') stopTradingViewForRestart();
  const args = [MCP_CLI, 'launch', '--no-kill'];
  if (PORT !== 9222) args.push('--port', String(PORT));
  const result = spawnSync(process.execPath, args, {
    cwd: ROOT,
    env: sanitizedEnvironment(),
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim();
    throw new Error(detail || `TradingView MCP launch exited with status ${result.status}`);
  }
  return (result.stdout || '').trim();
}

function launchTradingViewDirectly(platform = process.platform, env = process.env) {
  const executable = tradingViewExecutable(platform, env);
  if (!executable) throw new Error('TradingView Desktop executable could not be found for launch retry.');
  const child = spawn(executable, [`--remote-debugging-port=${PORT}`], {
    detached: true,
    env: sanitizedEnvironment(),
    stdio: 'ignore',
    windowsHide: true,
  });
  child.on('error', () => {});
  child.unref();
  return child.pid;
}

async function waitForCdp(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await probeCdp(port, 1_000)) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return probeCdp(port, 1_000);
}

function decideFirstLaunchRetry({ decision, connected, running }) {
  if (decision !== 'launch' || connected) return null;
  return running ? 'restart' : 'launch';
}

function publicError(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, ' ').trim().slice(0, 500);
}

async function ensureTradingView() {
  if (!acquireLock()) {
    return {
      success: true,
      connected: await probeCdp(),
      decision: 'wait',
      recoveryInProgress: true,
      port: PORT,
      checkedAt: new Date().toISOString(),
    };
  }

  try {
    const connectedBefore = await probeCdp();
    const runningBefore = tradingViewRunning();
    const installed = fs.existsSync(MCP_CLI) && tradingViewInstalled();
    const decision = decideRecovery({ connected: connectedBefore, running: runningBefore, installed });
    let error = null;
    let retryDecision = null;

    if (decision === 'launch' || decision === 'restart') {
      try {
        launchOrRestart(decision);
      } catch (cause) {
        error = publicError(cause);
      }
    } else if (decision === 'unavailable') {
      error = fs.existsSync(MCP_CLI)
        ? 'TradingView Desktop is not installed in a supported location.'
        : 'The installed TradingView MCP CLI is missing; repair Dopamine Trading in the Cortex App Store.';
    }

    let connected = decision === 'reuse' ? true : await probeCdp(PORT, 1_500);
    retryDecision = decideFirstLaunchRetry({
      decision,
      connected,
      running: tradingViewRunning(),
    });
    if (retryDecision && !error) {
      try {
        if (retryDecision === 'restart') stopTradingViewForRestart();
        launchTradingViewDirectly();
        connected = await waitForCdp(PORT, FIRST_LAUNCH_RETRY_WAIT_MS);
      } catch (cause) {
        error = publicError(cause);
      }
    }
    if (!connected && !error && (decision === 'launch' || decision === 'restart')) {
      error = tradingViewRunning()
        ? 'TradingView is running, but its debugging connection did not become ready.'
        : 'TradingView exited during startup before its debugging connection became ready.';
    }
    const result = {
      success: connected,
      connected,
      decision,
      launchAttempted: decision === 'launch',
      restartAttempted: decision === 'restart' || retryDecision === 'restart',
      retryDecision,
      launched: decision === 'launch' && connected,
      restarted: (decision === 'restart' || retryDecision === 'restart') && connected,
      runningBefore,
      installed,
      port: PORT,
      checkedAt: new Date().toISOString(),
      ...(error ? { error } : {}),
    };
    writePrivateJson(STATUS_FILE, result);
    return result;
  } finally {
    releaseLock();
  }
}

async function main() {
  const quiet = process.argv.includes('--quiet');
  try {
    const result = await ensureTradingView();
    if (!quiet) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exitCode = result.success || result.recoveryInProgress ? 0 : 1;
  } catch (error) {
    const result = {
      success: false,
      connected: false,
      decision: 'error',
      port: PORT,
      checkedAt: new Date().toISOString(),
      error: publicError(error),
    };
    try { writePrivateJson(STATUS_FILE, result); } catch {}
    if (!quiet) process.stderr.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exitCode = 1;
  }
}

module.exports = {
  decideRecovery,
  decideFirstLaunchRetry,
  ensureTradingView,
  parsePort,
};

if (require.main === module) void main();
