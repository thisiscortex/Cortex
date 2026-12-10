#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const dns = require('dns');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.resolve(process.env.CORTEX_DOPAMINE_DATA_DIR || path.join(ROOT, '..', 'data'));
const MANAGED_SERVICE_CONFIG = path.resolve(
  process.env.CORTEX_DOPAMINE_SERVICE_CONFIG_FILE || path.join(DATA_DIR, 'service.json'),
);
const MANAGED_RULES = path.resolve(
  process.env.CORTEX_DOPAMINE_RULES_FILE || path.join(DATA_DIR, 'rules.json'),
);
const SERVICE_CONFIG = fs.existsSync(MANAGED_SERVICE_CONFIG)
  ? MANAGED_SERVICE_CONFIG
  : path.join(ROOT, 'config', 'service.json');
const SERVICE_RULES = fs.existsSync(MANAGED_RULES)
  ? MANAGED_RULES
  : path.join(ROOT, 'config', 'rules.json');
const RUN_DIR = path.join(ROOT, 'run', 'monitor');
const CACHE_DIR = path.join(ROOT, '.runtime', 'monitor');
const VENV_DIR = path.join(ROOT, '.runtime', 'monitor-venv');
const TOKEN_FILE = path.join(RUN_DIR, 'token');
const EVENTS_FILE = path.join(RUN_DIR, 'events.jsonl');
const MONITOR_PID = path.join(RUN_DIR, 'monitor.pid');
const TUNNEL_PID = path.join(RUN_DIR, 'tunnel.pid');
const META_FILE = path.join(RUN_DIR, 'monitor.json');
const URL_FILE = path.join(RUN_DIR, 'tunnel-url');
const MONITOR_LOG = path.join(RUN_DIR, 'monitor.log');
const TUNNEL_LOG = path.join(RUN_DIR, 'tunnel.log');
const DEFAULT_HOST = '127.0.0.1';
const configuredPort = Number(process.env.DOPAMINE_MONITOR_PORT);
const DEFAULT_PORT = Number.isInteger(configuredPort) && configuredPort > 0 && configuredPort < 65536
  ? configuredPort
  : 8787;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const CLOUDFLARED_VERSION = '2026.7.2';
const CLOUDFLARED_RELEASE = `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}`;
const CLOUDFLARED_ASSETS = {
  'linux-x64': { name: 'cloudflared-linux-amd64', sha256: 'ec905ea7b7e327ff8abdde8cb64697a2152de74dbcdbf6aec9db8364eb3886cd', archive: false },
  'linux-arm64': { name: 'cloudflared-linux-arm64', sha256: '405df476437e027fc6d18729a5a77155c0a33a6082aeee60a799a688f3052e66', archive: false },
  // GitHub's asset digest is authoritative. The 2026.7.2 release-body text
  // contains stale macOS archive hashes, while the asset API and downloads agree.
  'darwin-x64': { name: 'cloudflared-darwin-amd64.tgz', sha256: '4ee0d3b48a990a2f9b5faec5838f73ec1f400aa8e0a4864be576adfafec406cb', archive: true },
  'darwin-arm64': { name: 'cloudflared-darwin-arm64.tgz', sha256: '2086e51c61d6565781d84117a5007d0c826d03ffdc74acb91c08c167f9f8cd7c', archive: true },
};

function ensureDirs() {
  fs.mkdirSync(RUN_DIR, { recursive: true, mode: 0o700 });
  fs.mkdirSync(CACHE_DIR, { recursive: true, mode: 0o700 });
  fs.chmodSync(RUN_DIR, 0o700);
  fs.chmodSync(CACHE_DIR, 0o700);
}

function writePrivate(file, value) {
  ensureDirs();
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, value, { mode: 0o600 });
  fs.chmodSync(temp, 0o600);
  fs.renameSync(temp, file);
}

function readText(file) {
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function argValue(args, name) {
  const index = args.indexOf(name);
  if (index < 0) return '';
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`);
  return value;
}

function parseEnvValue(file, key) {
  let content = '';
  try { content = fs.readFileSync(file, 'utf8'); } catch { return ''; }
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match || match[1] !== key) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    return value;
  }
  return '';
}

function resolveAddress(args, env = process.env) {
  const direct = argValue(args, '--address');
  let config = {};
  try { config = JSON.parse(fs.readFileSync(SERVICE_CONFIG, 'utf8')); } catch {}
  const configuredName = config?.hyperliquid?.walletAddressEnv || 'HYPERLIQUID_ADDRESS';
  const value = direct
    || env.HYPERLIQUID_ADDRESS
    || env[configuredName]
    || env.HL_ADDRESS
    || parseEnvValue(path.join(ROOT, '.env'), 'HYPERLIQUID_ADDRESS')
    || parseEnvValue(path.join(ROOT, '.env'), configuredName)
    || parseEnvValue(path.join(ROOT, 'strategies', 'hl_bot', '.env'), 'HYPERLIQUID_ADDRESS')
    || parseEnvValue(path.join(ROOT, 'strategies', 'hl_bot', '.env'), 'HL_ADDRESS');
  if (!ADDRESS_RE.test(String(value || ''))) {
    throw new Error('No valid Hyperliquid public address found. Pass --address 0x… (42 characters). Never provide a private key for monitoring.');
  }
  return value;
}

function maskAddress(address) {
  return `${address.slice(0, 8)}…${address.slice(-6)}`;
}

function readPid(file) {
  const pid = Number(readText(file));
  return Number.isSafeInteger(pid) && pid > 1 ? pid : 0;
}

function processAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function processCommand(pid) {
  if (!processAlive(pid)) return '';
  const result = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' });
  return result.status === 0 ? String(result.stdout || '').trim() : '';
}

function ownsProcess(pid, marker) {
  return processAlive(pid) && processCommand(pid).includes(marker);
}

async function waitForExit(pid, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (processAlive(pid) && Date.now() < deadline) await sleep(100);
  return !processAlive(pid);
}

async function stopManaged(pidFile, marker, label) {
  const pid = readPid(pidFile);
  if (!pid) {
    try { fs.unlinkSync(pidFile); } catch {}
    return false;
  }
  if (!processAlive(pid)) {
    try { fs.unlinkSync(pidFile); } catch {}
    return false;
  }
  if (!ownsProcess(pid, marker)) {
    try { fs.unlinkSync(pidFile); } catch {}
    throw new Error(`Refusing to stop PID ${pid}: it is not the managed ${label} process`);
  }
  try { process.kill(pid, 'SIGTERM'); } catch {}
  if (!await waitForExit(pid, 5000)) {
    try { process.kill(pid, 'SIGKILL'); } catch {}
    await waitForExit(pid, 2000);
  }
  try { fs.unlinkSync(pidFile); } catch {}
  return true;
}

function sanitizedEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => (
    !/(PRIVATE.*KEY|PRIVATE_KEY|SECRET|TOKEN|TELEGRAM|WEBHOOK)/i.test(key)
  )));
}

function runChecked(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT, encoding: 'utf8', stdio: options.stdio || 'pipe',
    env: options.env || sanitizedEnvironment(), maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    const detail = String(result.stderr || result.stdout || result.error?.message || '').trim();
    throw new Error(`${command} failed${detail ? `: ${detail}` : ''}`);
  }
  return result;
}

function findExecutable(name) {
  const pathValue = process.env.PATH || '';
  for (const directory of pathValue.split(path.delimiter)) {
    const candidate = path.join(directory, name);
    try { fs.accessSync(candidate, fs.constants.X_OK); return candidate; } catch {}
  }
  return '';
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function download(url, destination, redirects = 0) {
  if (redirects > 6) return Promise.reject(new Error('too many download redirects'));
  return new Promise((resolve, reject) => {
    const request = https.get(url, { headers: { 'User-Agent': 'dopamine-hyperliquid-monitor' } }, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume();
        resolve(download(new URL(response.headers.location, url).toString(), destination, redirects + 1));
        return;
      }
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`download returned HTTP ${response.statusCode}`));
        return;
      }
      const output = fs.createWriteStream(destination, { mode: 0o700 });
      response.pipe(output);
      output.on('finish', () => output.close(resolve));
      output.on('error', reject);
    });
    request.setTimeout(30000, () => request.destroy(new Error('download timed out')));
    request.on('error', reject);
  });
}

async function ensureCloudflared() {
  const onPath = findExecutable('cloudflared');
  if (onPath) return onPath;
  ensureDirs();
  const key = `${process.platform}-${process.arch}`;
  const asset = CLOUDFLARED_ASSETS[key];
  if (!asset) throw new Error(`cloudflared auto-install does not support ${key}`);
  const binary = path.join(CACHE_DIR, 'cloudflared');
  const installMetaFile = path.join(CACHE_DIR, 'cloudflared.install.json');
  if (fs.existsSync(binary)) {
    const installMeta = readJson(installMetaFile);
    const valid = installMeta?.version === CLOUDFLARED_VERSION
      && installMeta?.asset === asset.name
      && /^[0-9a-f]{64}$/.test(String(installMeta?.binarySha256 || ''))
      && sha256(binary) === installMeta.binarySha256;
    if (valid) {
      fs.chmodSync(binary, 0o700);
      return binary;
    }
    fs.unlinkSync(binary);
  }
  const downloaded = path.join(CACHE_DIR, `${asset.name}.download`);
  try {
    await download(`${CLOUDFLARED_RELEASE}/${asset.name}`, downloaded);
    const actual = sha256(downloaded);
    if (actual !== asset.sha256) throw new Error(`cloudflared checksum mismatch: expected ${asset.sha256}, got ${actual}`);
    if (asset.archive) {
      runChecked('tar', ['-xzf', downloaded, '-C', CACHE_DIR]);
      const extracted = path.join(CACHE_DIR, 'cloudflared');
      if (!fs.existsSync(extracted)) throw new Error('cloudflared archive did not contain the expected binary');
    } else {
      fs.renameSync(downloaded, binary);
    }
    fs.chmodSync(binary, 0o700);
    writePrivate(installMetaFile, `${JSON.stringify({
      version: CLOUDFLARED_VERSION,
      asset: asset.name,
      archiveSha256: asset.sha256,
      binarySha256: sha256(binary),
    }, null, 2)}\n`);
    return binary;
  } finally {
    try { fs.unlinkSync(downloaded); } catch {}
  }
}

function ensurePython() {
  const venvPython = path.join(VENV_DIR, 'bin', 'python');
  if (!fs.existsSync(venvPython)) {
    const python = process.env.PYTHON_BIN || findExecutable('python3');
    if (!python) throw new Error('python3 is required for the archive dashboard');
    fs.mkdirSync(path.dirname(VENV_DIR), { recursive: true, mode: 0o700 });
    try {
      runChecked(python, ['-m', 'venv', VENV_DIR]);
    } catch (error) {
      // Slim Debian/OpenClaw images may omit ensurepip while still providing
      // the system pip command. A pip-less venv plus `pip --python` remains
      // isolated and survives image recreation because it lives in workspace.
      fs.rmSync(VENV_DIR, { recursive: true, force: true });
      runChecked(python, ['-m', 'venv', '--without-pip', VENV_DIR]);
    }
  }
  const probe = spawnSync(venvPython, ['-c', 'import aiohttp'], { stdio: 'ignore' });
  if (probe.status !== 0) {
    const venvPip = spawnSync(venvPython, ['-m', 'pip', '--version'], { stdio: 'ignore' });
    if (venvPip.status === 0) {
      runChecked(venvPython, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', path.join(ROOT, 'monitor', 'requirements.txt')]);
    } else {
      const systemPip = findExecutable('pip3') || findExecutable('pip');
      if (!systemPip) throw new Error('Python venv has no pip and no system pip command is available');
      runChecked(systemPip, ['--python', venvPython, 'install', '--disable-pip-version-check', '-r', path.join(ROOT, 'monitor', 'requirements.txt')]);
    }
  }
  return venvPython;
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function requestLocal(port, token) {
  return new Promise((resolve, reject) => {
    const request = http.get({
      hostname: DEFAULT_HOST, port, path: '/api/health', timeout: 1500,
      headers: { Cookie: `hl_monitor_session=${token}` },
    }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body }));
    });
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', reject);
  });
}

async function waitForLocal(port, token, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = '';
  while (Date.now() < deadline) {
    try {
      const result = await requestLocal(port, token);
      if (result.status === 200) return result;
      lastError = `HTTP ${result.status}`;
    } catch (error) { lastError = error.message; }
    await sleep(250);
  }
  throw new Error(`monitor startup timed out${lastError ? ` (${lastError})` : ''}`);
}

function spawnDetached(command, args, logFile) {
  ensureDirs();
  const output = fs.openSync(logFile, 'a', 0o600);
  const child = spawn(command, args, {
    cwd: ROOT, detached: true, stdio: ['ignore', output, output],
    env: sanitizedEnvironment(),
  });
  child.unref();
  fs.closeSync(output);
  return child.pid;
}

async function startMonitor(address, { host = DEFAULT_HOST, port = DEFAULT_PORT } = {}) {
  ensureDirs();
  let token = readText(TOKEN_FILE);
  if (!/^[0-9a-f]{64}$/.test(token)) {
    token = crypto.randomBytes(32).toString('hex');
    writePrivate(TOKEN_FILE, `${token}\n`);
  }
  const pid = readPid(MONITOR_PID);
  const meta = readJson(META_FILE);
  if (ownsProcess(pid, path.join('monitor', 'server.py')) && meta?.address === address && meta?.host === host && Number(meta?.port) === port) {
    await waitForLocal(port, token, 5000);
    return { reused: true, token, pid, host, port };
  }
  if (ownsProcess(readPid(TUNNEL_PID), 'cloudflared')) {
    await stopManaged(TUNNEL_PID, 'cloudflared', 'Cloudflare tunnel');
    try { fs.unlinkSync(URL_FILE); } catch {}
  }
  if (processAlive(pid)) await stopManaged(MONITOR_PID, path.join('monitor', 'server.py'), 'monitor');
  else try { fs.unlinkSync(MONITOR_PID); } catch {}
  const python = ensurePython();
  const args = [
    path.join(ROOT, 'monitor', 'server.py'), '--address', address,
    '--host', host, '--port', String(port), '--token-file', TOKEN_FILE,
    '--events', EVENTS_FILE, '--config', SERVICE_CONFIG,
    '--rules', SERVICE_RULES,
  ];
  const newPid = spawnDetached(python, args, MONITOR_LOG);
  writePrivate(MONITOR_PID, `${newPid}\n`);
  writePrivate(META_FILE, `${JSON.stringify({ address, host, port, startedAt: new Date().toISOString() }, null, 2)}\n`);
  try {
    await waitForLocal(port, token);
  } catch (error) {
    try { await stopManaged(MONITOR_PID, path.join('monitor', 'server.py'), 'monitor'); } catch {}
    throw new Error(`${error.message}. ${tail(MONITOR_LOG, 12)}`);
  }
  return { reused: false, token, pid: newPid, host, port };
}

function tail(file, lines = 20) {
  try { return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).slice(-lines).join(' | '); }
  catch { return 'No log output was produced.'; }
}

async function waitForTunnelUrl(pid, timeoutMs = 40000) {
  const deadline = Date.now() + timeoutMs;
  const pattern = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/ig;
  while (Date.now() < deadline) {
    if (!processAlive(pid)) throw new Error(`cloudflared exited before publishing a URL: ${tail(TUNNEL_LOG, 20)}`);
    const matches = tail(TUNNEL_LOG, 200).match(pattern);
    if (matches?.length) return matches[matches.length - 1];
    await sleep(250);
  }
  throw new Error(`cloudflared startup timed out: ${tail(TUNNEL_LOG, 20)}`);
}

function requestTunnel(url, token) {
  return new Promise((resolve, reject) => {
    const target = new URL(`/m/${token}`, url);
    // getaddrinfo can negatively cache the first NXDOMAIN response while a
    // brand-new Quick Tunnel hostname is propagating. resolve4 performs a
    // fresh DNS query for each readiness attempt.
    const lookup = (hostname, options, callback) => {
      dns.resolve4(hostname, (error, addresses) => {
        if (error) callback(error);
        else if (options?.all) callback(null, addresses.map((address) => ({ address, family: 4 })));
        else callback(null, addresses[0], 4);
      });
    };
    const request = https.get(target, {
      timeout: 3000, lookup,
      headers: { 'User-Agent': 'dopamine-hyperliquid-monitor' },
    }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', reject);
  });
}

async function waitForTunnelReady(url, token, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = '';
  while (Date.now() < deadline) {
    try {
      const status = await requestTunnel(url, token);
      if (status === 302) return;
      lastError = `HTTP ${status}`;
    } catch (error) { lastError = error.message; }
    await sleep(500);
  }
  throw new Error(`TryCloudflare URL was published but did not become ready (${lastError || 'unknown error'})`);
}

async function startTunnel(address) {
  ensureDirs();
  const existingPid = readPid(TUNNEL_PID);
  const existingUrl = readText(URL_FILE);
  const existingToken = readText(TOKEN_FILE);
  const meta = readJson(META_FILE);
  if (ownsProcess(existingPid, 'cloudflared') && existingUrl && /^[0-9a-f]{64}$/.test(existingToken) && meta?.address === address) {
    await startMonitor(address);
    return { reused: true, url: existingUrl, token: existingToken };
  }
  if (processAlive(existingPid)) await stopManaged(TUNNEL_PID, 'cloudflared', 'Cloudflare tunnel');
  else try { fs.unlinkSync(TUNNEL_PID); } catch {}
  try { fs.unlinkSync(URL_FILE); } catch {}
  const token = crypto.randomBytes(32).toString('hex');
  writePrivate(TOKEN_FILE, `${token}\n`);
  await startMonitor(address);
  const cloudflared = await ensureCloudflared();
  const quickConfig = path.join(RUN_DIR, 'cloudflared-quick.yml');
  writePrivate(quickConfig, 'no-autoupdate: true\n');
  fs.writeFileSync(TUNNEL_LOG, '', { mode: 0o600 });
  const pid = spawnDetached(cloudflared, [
    '--no-autoupdate', '--config', quickConfig, 'tunnel',
    '--url', `http://${DEFAULT_HOST}:${DEFAULT_PORT}`,
  ], TUNNEL_LOG);
  writePrivate(TUNNEL_PID, `${pid}\n`);
  try {
    const url = await waitForTunnelUrl(pid);
    writePrivate(URL_FILE, `${url}\n`);
    await waitForTunnelReady(url, token);
    return { reused: false, url, token };
  } catch (error) {
    try { await stopManaged(TUNNEL_PID, 'cloudflared', 'Cloudflare tunnel'); } catch {}
    throw error;
  }
}

async function stopAll() {
  const tunnel = await stopManaged(TUNNEL_PID, 'cloudflared', 'Cloudflare tunnel');
  const monitor = await stopManaged(MONITOR_PID, path.join('monitor', 'server.py'), 'monitor');
  for (const file of [URL_FILE, TOKEN_FILE, META_FILE]) try { fs.unlinkSync(file); } catch {}
  return { tunnel, monitor };
}

function status() {
  const monitorPid = readPid(MONITOR_PID);
  const tunnelPid = readPid(TUNNEL_PID);
  const meta = readJson(META_FILE);
  const url = readText(URL_FILE);
  const token = readText(TOKEN_FILE);
  return {
    monitor: ownsProcess(monitorPid, path.join('monitor', 'server.py')),
    monitorPid, tunnel: ownsProcess(tunnelPid, 'cloudflared'), tunnelPid,
    address: meta?.address || '', host: meta?.host || DEFAULT_HOST,
    port: Number(meta?.port || DEFAULT_PORT), url,
    localUrl: /^[0-9a-f]{64}$/.test(token) ? `http://${meta?.host || DEFAULT_HOST}:${Number(meta?.port || DEFAULT_PORT)}/m/${token}` : '',
    tunnelUrl: url && /^[0-9a-f]{64}$/.test(token) ? `${url}/m/${token}` : '',
  };
}

function usage() {
  console.log('Usage: npm run monitor -- <start|tunnel|status|stop> [--address 0xPUBLIC_ADDRESS]');
}

async function main(argv = process.argv.slice(2)) {
  ensureDirs();
  const command = argv[0] || 'status';
  if (command === 'start') {
    const address = resolveAddress(argv.slice(1));
    const result = await startMonitor(address);
    console.log(`Hyperliquid monitor ${result.reused ? 'reused' : 'started'} for ${maskAddress(address)}.`);
    console.log(`Local authenticated URL: http://${result.host}:${result.port}/m/${result.token}`);
    console.log('Read-only: no private key is loaded and no trading endpoint is exposed.');
    return;
  }
  if (command === 'tunnel') {
    const address = resolveAddress(argv.slice(1));
    const result = await startTunnel(address);
    console.log(`Hyperliquid monitor tunnel ${result.reused ? 'reused' : 'started'} for ${maskAddress(address)}.`);
    console.log(`Authenticated monitor URL: ${result.url}/m/${result.token}`);
    console.log('This read-only TryCloudflare URL is temporary and changes after restart.');
    console.log('Stop access with: npm run monitor -- stop');
    return;
  }
  if (command === 'status') {
    const current = status();
    if (argv.includes('--json')) {
      console.log(JSON.stringify(current));
      return;
    }
    console.log(`monitor=${current.monitor ? 'running' : 'stopped'}${current.monitorPid ? ` pid=${current.monitorPid}` : ''}`);
    console.log(`tunnel=${current.tunnel ? 'running' : 'stopped'}${current.tunnelPid ? ` pid=${current.tunnelPid}` : ''}`);
    if (current.address) console.log(`address=${maskAddress(current.address)}`);
    if (current.localUrl && current.monitor) console.log(`local=${current.localUrl}`);
    if (current.tunnelUrl && current.tunnel) console.log(`public=${current.tunnelUrl}`);
    return;
  }
  if (command === 'stop') {
    const result = await stopAll();
    console.log(`Hyperliquid monitor stopped (tunnel=${result.tunnel ? 'stopped' : 'not running'}, monitor=${result.monitor ? 'stopped' : 'not running'}).`);
    return;
  }
  if (command === 'test') {
    const python = ensurePython();
    runChecked(python, ['-m', 'unittest', 'monitor/test_server.py'], { stdio: 'inherit' });
    return;
  }
  usage();
  throw new Error(`Unknown monitor command: ${command}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Monitor error: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  ADDRESS_RE, CLOUDFLARED_ASSETS, argValue, maskAddress, parseEnvValue,
  resolveAddress, sanitizedEnvironment, status,
};
