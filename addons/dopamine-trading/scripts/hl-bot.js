#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  skillRootFrom,
  loadSkillEnv,
  loadServiceConfig,
} = require('../lib/hl-core/client');

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      out._.push(arg);
      continue;
    }
    const key = arg.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) out[key] = true;
    else {
      out[key] = next;
      i += 1;
    }
  }
  return out;
}

function boolEnv(name, fallback = null) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(raw).toLowerCase());
}

function resolveFrom(base, value) {
  if (!value) return null;
  return path.isAbsolute(value) ? value : path.resolve(base, value);
}

function fileExists(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function dirExists(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function mkdirp(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function json(value) {
  console.log(JSON.stringify(value, null, 2));
}

function makeContext() {
  const skillDir = skillRootFrom(path.resolve(__dirname, '..'));
  loadSkillEnv(skillDir);
  const config = loadServiceConfig(skillDir);
  const hlBot = config.hlBot || {};
  const strategyRoot = resolveFrom(skillDir, process.env.DOPAMINE_HL_BOT_ROOT || hlBot.root || './strategies/hl_bot');
  const tvRootValue = process.env.TRADINGVIEW_MCP_ROOT
    || process.env.HL_BOT_TRADINGVIEW_MCP_ROOT
    || hlBot.tradingViewMcpRoot
    || './tradingview-mcp';
  const tvRoot = resolveFrom(skillDir, tvRootValue);
  const mcpCli = process.env.TRADINGVIEW_MCP_CLI || hlBot.mcpCli || 'src/cli/index.js';
  return {
    skillDir,
    config,
    hlBot,
    strategyRoot,
    tvRoot,
    tvCli: resolveFrom(tvRoot, mcpCli),
  };
}

function integrationEnabled(ctx) {
  return boolEnv('DOPAMINE_HL_BOT_ENABLED', !!ctx.hlBot.enabled);
}

function liveAllowed(ctx) {
  return boolEnv('DOPAMINE_HL_BOT_LIVE', false) && ctx.hlBot.allowLive === true;
}

function ensureStrategyRuntimeDirs(root) {
  ['logs', 'run', 'state', 'reports'].forEach((name) => mkdirp(path.join(root, name)));
}

function readMcpHealthFile(ctx) {
  const file = path.join(ctx.strategyRoot, 'state', 'mcp_health.json');
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function readStrategyConfig(ctx) {
  const file = path.join(ctx.strategyRoot, 'config', 'default_config.json');
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function checkTradingViewMcp(ctx) {
  if (!dirExists(ctx.tvRoot)) {
    return { ok: false, reason: `TradingView MCP root missing: ${ctx.tvRoot}` };
  }
  if (!fileExists(ctx.tvCli)) {
    return { ok: false, reason: `TradingView MCP CLI missing: ${ctx.tvCli}` };
  }
  const timeoutMs = Number(ctx.hlBot.mcpHealthTimeoutMs || process.env.HL_BOT_MCP_HEALTH_TIMEOUT_MS || 8000);
  const res = spawnSync('node', [ctx.tvCli, 'state'], {
    cwd: ctx.tvRoot,
    encoding: 'utf8',
    timeout: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 8000,
    env: process.env,
  });
  if (res.error) {
    return { ok: false, reason: `TradingView MCP state failed: ${res.error.message}` };
  }
  if (res.status !== 0) {
    const msg = (res.stderr || res.stdout || '').trim();
    return { ok: false, reason: `TradingView MCP state exited ${res.status}${msg ? `: ${msg}` : ''}` };
  }
  let parsed = null;
  try {
    parsed = JSON.parse(res.stdout || '{}');
  } catch {}
  if (parsed && parsed.success === false) {
    return { ok: false, reason: parsed.error || 'TradingView MCP state returned success=false', state: parsed };
  }
  return { ok: true, reason: 'TradingView MCP state OK', state: parsed || null };
}

function status(ctx) {
  const mcp = checkTradingViewMcp(ctx);
  const strategyConfig = readStrategyConfig(ctx);
  const wrapperLiveAllowed = liveAllowed(ctx);
  const strategyLiveEnabled = !!strategyConfig?.live_trading_enabled && strategyConfig?.dry_run === false;
  return {
    enabled: integrationEnabled(ctx),
    liveAllowed: wrapperLiveAllowed,
    liveExecutionEnabled: wrapperLiveAllowed && strategyLiveEnabled,
    requireTradingViewMcp: ctx.hlBot.requireTradingViewMcp !== false,
    strategyRoot: ctx.strategyRoot,
    strategyInstalled: fileExists(path.join(ctx.strategyRoot, 'scripts', 'hl_bot_once.py')),
    strategyConfig: strategyConfig ? {
      dryRun: strategyConfig.dry_run,
      liveTradingEnabled: strategyConfig.live_trading_enabled,
      liveSigningBackend: strategyConfig.live_signing_backend,
    } : null,
    tradingViewMcp: {
      root: ctx.tvRoot,
      cli: ctx.tvCli,
      ...mcp,
    },
    lastMcpHealth: readMcpHealthFile(ctx),
  };
}

function runStep(ctx, label, command, args, options = {}) {
  const res = spawnSync(command, args, {
    cwd: ctx.strategyRoot,
    stdio: options.stdio || 'inherit',
    encoding: 'utf8',
    timeout: options.timeoutMs,
    env: {
      ...process.env,
      DOPAMINE_TRADING_SKILL_ROOT: ctx.skillDir,
      TRADINGVIEW_MCP_ROOT: ctx.tvRoot,
      HL_BOT_LIVE_TRADING_ENABLED: liveAllowed(ctx) ? '1' : '0',
    },
  });
  if (res.error) throw new Error(`${label} failed: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`${label} exited ${res.status}`);
  return res;
}

function pythonFor(root) {
  const venvPython = path.join(root, '.venv', 'bin', 'python');
  return fileExists(venvPython) ? venvPython : (process.env.PYTHON || 'python3');
}

function runScan(ctx, args) {
  const strategyInstalled = fileExists(path.join(ctx.strategyRoot, 'scripts', 'hl_bot_once.py'));
  if (!strategyInstalled) {
    return { ok: false, skipped: true, reason: `hl_bot strategy missing: ${ctx.strategyRoot}` };
  }
  if (fileExists(path.join(ctx.strategyRoot, 'STOP'))) {
    return { ok: true, skipped: true, reason: 'STOP file present in hl_bot strategy root.' };
  }
  if (!integrationEnabled(ctx) && !args.force) {
    return { ok: true, skipped: true, reason: 'hl_bot integration disabled. Set hlBot.enabled=true or DOPAMINE_HL_BOT_ENABLED=1.' };
  }
  const requiresMcp = ctx.hlBot.requireTradingViewMcp !== false;
  const mcp = requiresMcp ? checkTradingViewMcp(ctx) : { ok: true, reason: 'TradingView MCP not required by config.' };
  if (requiresMcp && !mcp.ok) {
    return { ok: true, skipped: true, reason: mcp.reason, tradingViewMcp: mcp };
  }

  ensureStrategyRuntimeDirs(ctx.strategyRoot);
  const py = pythonFor(ctx.strategyRoot);
  runStep(ctx, 'mcp snapshot capture', 'node', [path.join(ctx.strategyRoot, 'scripts', 'mcp_snapshot_capture.mjs')], { timeoutMs: Number(ctx.hlBot.snapshotTimeoutMs || 900000) });
  runStep(ctx, 'hl_bot scan', py, [path.join(ctx.strategyRoot, 'scripts', 'hl_bot_once.py')], { timeoutMs: Number(ctx.hlBot.scanTimeoutMs || 300000) });
  if (ctx.hlBot.runFibScanner !== false && args.withoutFib !== true) {
    runStep(ctx, 'hl_bot fib scanner', py, [path.join(ctx.strategyRoot, 'scripts', 'fib_hl_scanner.py')], { timeoutMs: Number(ctx.hlBot.fibTimeoutMs || 300000) });
  }
  const strategyConfig = readStrategyConfig(ctx);
  const strategyLiveEnabled = !!strategyConfig?.live_trading_enabled && strategyConfig?.dry_run === false;
  return {
    ok: true,
    skipped: false,
    liveAllowed: liveAllowed(ctx),
    liveExecutionEnabled: liveAllowed(ctx) && strategyLiveEnabled,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0] || 'status';
  const ctx = makeContext();

  if (command === 'status' || command === 'health') {
    const st = status(ctx);
    if (args.json) json(st);
    else {
      console.log(`hl_bot enabled=${st.enabled} liveAllowed=${st.liveAllowed} liveExecutionEnabled=${st.liveExecutionEnabled}`);
      console.log(`strategy=${st.strategyRoot} installed=${st.strategyInstalled}`);
      console.log(`tradingview_mcp=${st.tradingViewMcp.ok ? 'ok' : 'unavailable'} ${st.tradingViewMcp.reason}`);
    }
    return;
  }

  if (command === 'scan' || command === 'once') {
    const result = runScan(ctx, args);
    if (args.json) json(result);
    else console.log(result.skipped ? `HL bot scan skipped: ${result.reason}` : `HL bot scan completed. liveExecutionEnabled=${result.liveExecutionEnabled}`);
    return;
  }

  if (command === 'loop') {
    while (true) {
      const result = runScan(ctx, args);
      console.log(new Date().toISOString(), result.skipped ? `HL bot loop skipped: ${result.reason}` : `HL bot loop completed. liveExecutionEnabled=${result.liveExecutionEnabled}`);
      const hasState = fs.existsSync(path.join(ctx.strategyRoot, 'state'))
        && fs.readdirSync(path.join(ctx.strategyRoot, 'state')).some((x) => /^state_.*\.json$/.test(x));
      const sleepSeconds = hasState ? Number(ctx.hlBot.loopSecondsWithState || 300) : Number(ctx.hlBot.loopSecondsIdle || 900);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(1, sleepSeconds) * 1000);
    }
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((e) => {
  console.error(e.message || String(e));
  process.exit(1);
});
