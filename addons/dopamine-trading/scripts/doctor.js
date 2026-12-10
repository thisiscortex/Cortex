#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

function check(name, ok, detail, required = true) {
  return { name, ok: !!ok, required, detail };
}

function commandVersion(command, args = ['--version']) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 5000 });
  if (result.error || result.status !== 0) return null;
  return String(result.stdout || result.stderr || '').trim().split(/\r?\n/)[0] || 'available';
}

function readJson(relative) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, relative), 'utf8'));
  } catch {
    return null;
  }
}

function runDoctor() {
  const config = readJson('config/service.json') || {};
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  const pythonVersion = commandVersion(process.platform === 'win32' ? 'python.exe' : 'python3');
  const checks = [
    check('node', nodeMajor >= 18, `Node ${process.versions.node}; 18+ required`),
    check('python', !!pythonVersion, pythonVersion || 'Python 3 not found; required only for the monitor page', false),
    check('safe-defaults', config.dryRun === true && config.execution?.allowLive === false,
      'dryRun must be true and execution.allowLive must be false'),
    check('telegram-default', config.telegram?.enabled === false, 'Telegram must be opt-in'),
    check('monitor-loopback', config.signalSource?.tradingViewWebhook?.host === '127.0.0.1',
      'TradingView webhook must bind to 127.0.0.1'),
    check('mcp-server', fs.existsSync(path.join(ROOT, 'mcp/server.mjs')), 'Read-only MCP server'),
  ];
  return { ok: checks.every((item) => !item.required || item.ok), root: ROOT, checks };
}

if (require.main === module) {
  const result = runDoctor();
  if (process.argv.includes('--json')) console.log(JSON.stringify(result));
  else {
    for (const item of result.checks) {
      console.log(`${item.ok ? 'OK' : 'FAIL'} ${item.name}: ${item.detail}`);
    }
  }
  if (!result.ok) process.exitCode = 1;
}

module.exports = { runDoctor };
