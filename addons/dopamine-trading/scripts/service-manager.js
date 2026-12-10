#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.resolve(process.env.CORTEX_DOPAMINE_DATA_DIR || path.join(ROOT, '..', 'data'));
const CONFIG_FILE = path.resolve(process.env.CORTEX_DOPAMINE_SERVICE_CONFIG_FILE || path.join(DATA_DIR, 'service.json'));
const RULES_FILE = path.resolve(process.env.CORTEX_DOPAMINE_RULES_FILE || path.join(DATA_DIR, 'rules.json'));
const EXECUTION_ENV_FILE = path.resolve(process.env.CORTEX_DOPAMINE_EXECUTION_ENV_FILE || path.join(DATA_DIR, 'execution.env'));
const RUN_DIR = path.join(DATA_DIR, 'service-run');
const ENABLED_FILE = path.join(RUN_DIR, 'enabled');
const SUPERVISOR_PID_FILE = path.join(RUN_DIR, 'supervisor.pid');
const WORKER_PID_FILE = path.join(RUN_DIR, 'worker.pid');
const STATUS_FILE = path.join(RUN_DIR, 'status.json');
const OUTPUT_FILE = path.join(DATA_DIR, 'service-supervisor.log');
const SUPERVISOR = path.join(ROOT, 'scripts', 'service-supervisor.js');
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  fs.mkdirSync(RUN_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(DATA_DIR, 0o700); } catch {}
  try { fs.chmodSync(RUN_DIR, 0o700); } catch {}
}

function writePrivate(file, value) {
  ensureDataDir();
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, value, { mode: 0o600 });
  try { fs.chmodSync(temporary, 0o600); } catch {}
  fs.renameSync(temporary, file);
}

function readText(file) {
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function readPid(file) {
  const value = Number(readText(file));
  return Number.isSafeInteger(value) && value > 1 ? value : 0;
}

function remove(file) {
  try { fs.unlinkSync(file); } catch {}
}

function processAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function processCommand(pid) {
  if (!processAlive(pid)) return '';
  if (process.platform === 'win32') {
    const script = `(Get-CimInstance Win32_Process -Filter \"ProcessId=${pid}\").CommandLine`;
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8', windowsHide: true, timeout: 5_000,
    });
    return result.status === 0 ? String(result.stdout || '').trim() : '';
  }
  const result = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', timeout: 5_000 });
  return result.status === 0 ? String(result.stdout || '').trim() : '';
}

function ownsProcess(pid, marker) {
  return processAlive(pid) && processCommand(pid).includes(marker);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForExit(pid, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  while (processAlive(pid) && Date.now() < deadline) await sleep(100);
  return !processAlive(pid);
}

function parseExecutionEnvironment() {
  const values = {};
  try {
    for (const line of fs.readFileSync(EXECUTION_ENV_FILE, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (match) values[match[1]] = match[2].trim();
    }
  } catch {}
  return values;
}

function safeRuntimeConfig(source) {
  const config = JSON.parse(fs.readFileSync(source, 'utf8'));
  if (config.dryRun !== true || config.execution?.allowLive !== false) {
    throw new Error('Bundled service defaults are unsafe. Repair the add-on before initializing the service.');
  }
  config.runtime = config.runtime || {};
  config.runtime.stateFile = './positions-state.json';
  config.runtime.logFile = './service.log';
  config.signalSource = config.signalSource || {};
  config.signalSource.jsonlPath = './mcp-signals.jsonl';
  config.hlBot = config.hlBot || {};
  config.hlBot.root = path.join(ROOT, 'strategies', 'hl_bot');
  config.hlBot.tradingViewMcpRoot = path.join(ROOT, 'tradingview-mcp');
  return config;
}

function ensurePersistentConfig() {
  ensureDataDir();
  if (!fs.existsSync(CONFIG_FILE)) {
    const value = safeRuntimeConfig(path.join(ROOT, 'config', 'service.json'));
    writePrivate(CONFIG_FILE, `${JSON.stringify(value, null, 2)}\n`);
  }
  if (!fs.existsSync(RULES_FILE)) {
    const value = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'rules.json'), 'utf8'));
    if (!value || !Array.isArray(value.rules)) throw new Error('Bundled rules.json is invalid.');
    writePrivate(RULES_FILE, `${JSON.stringify(value, null, 2)}\n`);
  }
  return { configFile: CONFIG_FILE, rulesFile: RULES_FILE };
}

function configSummary() {
  const config = readJson(CONFIG_FILE);
  const filters = config?.signalSource?.filters || {};
  return {
    mode: config?.dryRun === true ? 'dry-run' : config?.dryRun === false ? 'live' : 'unknown',
    liveAllowed: config?.execution?.allowLive === true,
    signalSource: String(config?.signalSource?.type || 'unknown'),
    webhookEnabled: config?.signalSource?.tradingViewWebhook?.enabled === true,
    direction: String(filters.direction || 'long'),
    allowedPairs: Array.isArray(filters.allowedPairs) ? filters.allowedPairs.map(String) : [],
    allowedResolutions: Array.isArray(filters.allowedResolutions) ? filters.allowedResolutions.map(String) : [],
    allowedStrategies: Array.isArray(filters.allowedIndicatorTypes) ? filters.allowedIndicatorTypes.map(String) : [],
  };
}

function status() {
  const supervisorPid = readPid(SUPERVISOR_PID_FILE);
  const workerPid = readPid(WORKER_PID_FILE);
  const supervisorRunning = ownsProcess(supervisorPid, 'service-supervisor.js');
  const workerRunning = supervisorRunning && ownsProcess(workerPid, path.join('scripts', 'service.js'));
  const last = readJson(STATUS_FILE);
  return {
    desired: fs.existsSync(ENABLED_FILE) ? 'running' : 'stopped',
    running: supervisorRunning && workerRunning,
    supervisorRunning,
    workerRunning,
    supervisorPid: supervisorRunning ? supervisorPid : null,
    workerPid: workerRunning ? workerPid : null,
    restartCount: Number(last?.restartCount || 0),
    lastExitCode: last?.lastExitCode ?? null,
    lastExitSignal: last?.lastExitSignal ?? null,
    updatedAt: typeof last?.updatedAt === 'string' ? last.updatedAt : null,
    ...configSummary(),
    configFile: CONFIG_FILE,
    rulesFile: RULES_FILE,
    logFile: OUTPUT_FILE,
  };
}

function sanitizedEnvironment() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/(private.?key|seed|mnemonic|password|secret|token|credential|auth)/i.test(key)) delete env[key];
  }
  env.CORTEX_DOPAMINE_DATA_DIR = DATA_DIR;
  env.CORTEX_DOPAMINE_EXECUTION_ENV_FILE = EXECUTION_ENV_FILE;
  env.CORTEX_DOPAMINE_SERVICE_CONFIG_FILE = CONFIG_FILE;
  env.CORTEX_DOPAMINE_RULES_FILE = RULES_FILE;
  env.ELECTRON_RUN_AS_NODE = '1';
  return env;
}

function nodeBinary(args) {
  const index = args.indexOf('--node-bin');
  const value = index >= 0 ? args[index + 1] : '';
  return value && !value.startsWith('--') ? value : process.execPath;
}

async function start(args = []) {
  ensurePersistentConfig();
  const execution = parseExecutionEnvironment();
  if (!ADDRESS_RE.test(execution.HYPERLIQUID_ADDRESS || '')) {
    throw new Error('Save a valid public Hyperliquid address in Cortex before starting the service.');
  }
  const current = status();
  if (current.supervisorRunning) {
    if (!fs.existsSync(ENABLED_FILE)) writePrivate(ENABLED_FILE, `${new Date().toISOString()}\n`);
    return { reused: true, service: status() };
  }
  if (current.supervisorPid) remove(SUPERVISOR_PID_FILE);
  if (current.workerPid) remove(WORKER_PID_FILE);
  writePrivate(ENABLED_FILE, `${new Date().toISOString()}\n`);

  const output = fs.openSync(OUTPUT_FILE, 'a', 0o600);
  const child = spawn(nodeBinary(args), [
    SUPERVISOR,
    '--root', ROOT,
    '--config', CONFIG_FILE,
    '--rules', RULES_FILE,
    '--execution-env', EXECUTION_ENV_FILE,
    '--enabled-file', ENABLED_FILE,
    '--supervisor-pid-file', SUPERVISOR_PID_FILE,
    '--worker-pid-file', WORKER_PID_FILE,
    '--status-file', STATUS_FILE,
    '--output-file', OUTPUT_FILE,
  ], {
    cwd: ROOT,
    detached: true,
    stdio: ['ignore', output, output],
    env: sanitizedEnvironment(),
    windowsHide: true,
  });
  child.unref();
  fs.closeSync(output);

  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const currentStatus = status();
    if (currentStatus.running) return { reused: false, service: currentStatus };
    if (!processAlive(child.pid)) break;
    await sleep(200);
  }
  const detail = tail(20);
  await stop().catch(() => {});
  throw new Error(`Trading service did not become ready.${detail ? ` ${detail}` : ''}`);
}

async function stop() {
  remove(ENABLED_FILE);
  const supervisorPid = readPid(SUPERVISOR_PID_FILE);
  if (!supervisorPid || !processAlive(supervisorPid)) {
    remove(SUPERVISOR_PID_FILE);
    remove(WORKER_PID_FILE);
    remove(STATUS_FILE);
    return { stopped: false, service: status() };
  }
  if (!ownsProcess(supervisorPid, 'service-supervisor.js')) {
    remove(SUPERVISOR_PID_FILE);
    throw new Error(`Refusing to stop PID ${supervisorPid}: it is not the managed Dopamine supervisor.`);
  }
  try { process.kill(supervisorPid, 'SIGTERM'); } catch {}
  if (!await waitForExit(supervisorPid)) {
    try { process.kill(supervisorPid, 'SIGKILL'); } catch {}
    await waitForExit(supervisorPid, 2_000);
  }
  remove(SUPERVISOR_PID_FILE);
  remove(WORKER_PID_FILE);
  remove(STATUS_FILE);
  return { stopped: true, service: status() };
}

async function restart(args = []) {
  await stop();
  return start(args);
}

function parseList(value, kind) {
  if (String(value || '').trim().toLowerCase() === 'all') return [];
  const values = String(value || '').split(',').map((item) => item.trim()).filter(Boolean);
  const pattern = kind === 'pair'
    ? /^[A-Z0-9]{1,24}(?:USD|USDT)$/
    : kind === 'timeframe'
      ? /^[1-9]\d*[mhd]$/
      : /^[A-Za-z0-9_.:-]{1,64}$/;
  const normalized = values.map((item) => kind === 'pair' ? item.toUpperCase() : item.toLowerCase());
  if (normalized.some((item) => !pattern.test(item))) {
    throw new Error(kind === 'pair'
      ? 'Pairs must be comma-separated symbols ending in USD or USDT, or "all".'
      : kind === 'timeframe'
        ? 'Timeframes must be comma-separated values such as 5m,15m,1h, or "all".'
        : 'Strategies must be comma-separated indicatorType identifiers, or "all".');
  }
  return [...new Set(normalized)];
}

function optionValue(args, name) {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`);
  return value;
}

function configure(args) {
  ensurePersistentConfig();
  const pairs = optionValue(args, '--pairs');
  const timeframes = optionValue(args, '--timeframes');
  const strategies = optionValue(args, '--strategies');
  const direction = optionValue(args, '--direction');
  if (pairs === undefined && timeframes === undefined && strategies === undefined && direction === undefined) {
    throw new Error('configure requires --pairs, --timeframes, --strategies, or --direction.');
  }
  const config = readJson(CONFIG_FILE);
  config.signalSource = config.signalSource || {};
  config.signalSource.filters = config.signalSource.filters || {};
  if (pairs !== undefined) config.signalSource.filters.allowedPairs = parseList(pairs, 'pair');
  if (timeframes !== undefined) config.signalSource.filters.allowedResolutions = parseList(timeframes, 'timeframe');
  if (strategies !== undefined) config.signalSource.filters.allowedIndicatorTypes = parseList(strategies, 'strategy');
  if (direction !== undefined) {
    const value = direction.toLowerCase();
    if (!['long', 'short', 'both'].includes(value)) throw new Error('direction must be long, short, or both.');
    config.signalSource.filters.direction = value;
  }
  writePrivate(CONFIG_FILE, `${JSON.stringify(config, null, 2)}\n`);
  return { changed: true, restartRequired: status().supervisorRunning, config: configSummary() };
}

function tail(lines = 40) {
  try {
    const { size } = fs.statSync(OUTPUT_FILE);
    const start = Math.max(0, size - 256 * 1024);
    const file = fs.openSync(OUTPUT_FILE, 'r');
    try {
      const buffer = Buffer.alloc(size - start);
      fs.readSync(file, buffer, 0, buffer.length, start);
      return buffer.toString('utf8').split(/\r?\n/).filter(Boolean).slice(-lines).join(' | ');
    } finally {
      fs.closeSync(file);
    }
  } catch { return ''; }
}

function output(value, json) {
  if (json) console.log(JSON.stringify(value, null, 2));
  else if (typeof value === 'string') console.log(value);
  else console.log(JSON.stringify(value, null, 2));
}

function usage() {
  console.log('Usage: npm run service -- <init|start|stop|restart|status|configure|logs> [options]');
  console.log('  configure --pairs BTCUSD,ETHUSD|all --timeframes 5m,15m|all --strategies atf_channel|all --direction long|short|both');
}

async function main(args = process.argv.slice(2)) {
  const command = args[0] || 'status';
  const json = args.includes('--json');
  if (command === 'init') return output({ initialized: true, ...ensurePersistentConfig(), service: status() }, json);
  if (command === 'start') return output(await start(args.slice(1)), json);
  if (command === 'stop') return output(await stop(), json);
  if (command === 'restart') return output(await restart(args.slice(1)), json);
  if (command === 'status') return output(status(), json);
  if (command === 'configure') return output(configure(args.slice(1)), json);
  if (command === 'logs') return output(tail(Number(optionValue(args, '--lines') || 40)), false);
  usage();
  throw new Error(`Unknown service command: ${command}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Service manager error: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  CONFIG_FILE, RULES_FILE, ensurePersistentConfig, configSummary, configure,
  parseList, sanitizedEnvironment, status,
};
