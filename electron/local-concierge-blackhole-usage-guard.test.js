'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  createMacosBlackHoleUsageGuard,
  parseProbe,
} = require('./local-concierge-blackhole-usage-guard');

const READY = JSON.stringify({ schemaVersion: 1, status: 'ready', blocker: null, clients: [] });
const BUSY = JSON.stringify({
  schemaVersion: 1,
  status: 'blocked',
  blocker: 'blackhole_in_use',
  clients: [{ pid: 49409, bundleId: 'com.hnc.Discord', blackHole2ch: false, blackHole16ch: true }],
});

test('strict parser reduces process diagnostics to one bounded readiness result', () => {
  assert.deepEqual(parseProbe(READY), { ready: true, blocker: null });
  assert.deepEqual(parseProbe(BUSY), { ready: false, blocker: 'blackhole_in_use' });
  assert.deepEqual(parseProbe(JSON.stringify({
    schemaVersion: 1, status: 'blocked', blocker: 'blackhole_in_use', clients: [], extra: 49409,
  })), { ready: false, blocker: 'probe_failed' });
  assert.deepEqual(parseProbe('{'), { ready: false, blocker: 'probe_failed' });
});

test('runner accepts only one fixed real executable and no arguments or secret environment', async () => {
  const calls = [];
  const guard = createMacosBlackHoleUsageGuard({
    executablePath: '/private/fixed/blackhole-usage-guard',
    fs: { lstatSync: () => ({ isFile: () => true, isSymbolicLink: () => false, mode: 0o100755, size: 4096 }) },
    sourceEnv: { HOME: '/Users/fixture', OPENAI_API_KEY: 'must-not-cross' },
    execFile(executable, args, options, callback) {
      calls.push({ executable, args, options });
      callback(null, BUSY);
    },
  });
  assert.deepEqual(await guard(), { ready: false, blocker: 'blackhole_in_use' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].executable, '/private/fixed/blackhole-usage-guard');
  assert.deepEqual(calls[0].args, []);
  assert.equal(calls[0].options.env.OPENAI_API_KEY, undefined);
});

test('missing, symlinked, malformed, or throwing helpers fail closed', async () => {
  for (const fixture of [
    { lstatSync: () => { throw new Error('missing'); } },
    { lstatSync: () => ({ isFile: () => true, isSymbolicLink: () => true, mode: 0o100755, size: 4096 }) },
  ]) {
    const guard = createMacosBlackHoleUsageGuard({
      executablePath: '/private/fixed/blackhole-usage-guard',
      fs: fixture,
      sourceEnv: {},
      execFile() { throw new Error('must not run'); },
    });
    assert.deepEqual(await guard(), { ready: false, blocker: 'probe_failed' });
  }
});
