'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const MANAGER = path.join(ROOT, 'scripts', 'service-manager.js');

function runManager(dataDir, args) {
  const result = spawnSync(process.execPath, [MANAGER, ...args], {
    cwd: ROOT,
    env: { ...process.env, CORTEX_DOPAMINE_DATA_DIR: dataDir },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

test('managed service config initializes safely outside the replaceable runtime', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-service-manager-'));
  try {
    const initialized = runManager(dataDir, ['init', '--json']);
    assert.equal(initialized.service.mode, 'dry-run');
    assert.equal(initialized.service.liveAllowed, false);
    assert.equal(initialized.service.desired, 'stopped');
    assert.equal(initialized.service.running, false);
    assert.equal(path.dirname(initialized.configFile), dataDir);

    const config = JSON.parse(fs.readFileSync(path.join(dataDir, 'service.json'), 'utf8'));
    assert.equal(config.dryRun, true);
    assert.equal(config.execution.allowLive, false);
    assert.equal(config.runtime.stateFile, './positions-state.json');
    assert.equal(config.runtime.logFile, './service.log');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('filter configuration changes only the persistent service policy', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-service-filter-'));
  try {
    runManager(dataDir, ['init', '--json']);
    const result = runManager(dataDir, [
      'configure', '--pairs', 'BTCUSDT,ethusd', '--timeframes', '5m,1H',
      '--strategies', 'ATF_Channel,fib_sniper', '--direction', 'both', '--json',
    ]);
    assert.deepEqual(result.config.allowedPairs, ['BTCUSDT', 'ETHUSD']);
    assert.deepEqual(result.config.allowedResolutions, ['5m', '1h']);
    assert.deepEqual(result.config.allowedStrategies, ['atf_channel', 'fib_sniper']);
    assert.equal(result.config.direction, 'both');

    const config = JSON.parse(fs.readFileSync(path.join(dataDir, 'service.json'), 'utf8'));
    assert.equal(config.dryRun, true);
    assert.equal(config.execution.allowLive, false);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
