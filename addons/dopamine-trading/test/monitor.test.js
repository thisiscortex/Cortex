'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const monitor = require('../scripts/monitor');

const ADDRESS_A = '0x1111111111111111111111111111111111111111';
const ADDRESS_B = '0x2222222222222222222222222222222222222222';

test('public address validation is exact', () => {
  assert.equal(monitor.ADDRESS_RE.test(ADDRESS_A), true);
  assert.equal(monitor.ADDRESS_RE.test('0x1234'), false);
  assert.equal(monitor.ADDRESS_RE.test(` ${ADDRESS_A}`), false);
  assert.equal(monitor.ADDRESS_RE.test(`${ADDRESS_A}00`), false);
});

test('--address has precedence over environment address', () => {
  assert.equal(
    monitor.resolveAddress(['--address', ADDRESS_A], { HYPERLIQUID_ADDRESS: ADDRESS_B }),
    ADDRESS_A,
  );
  assert.equal(monitor.resolveAddress([], { HYPERLIQUID_ADDRESS: ADDRESS_B }), ADDRESS_B);
});

test('env-file parser reads only the requested value', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-monitor-test-'));
  const file = path.join(directory, '.env');
  fs.writeFileSync(file, `HYPERLIQUID_ADDRESS="${ADDRESS_A}"\nUNRELATED_SECRET=do-not-read\n`);
  assert.equal(monitor.parseEnvValue(file, 'HYPERLIQUID_ADDRESS'), ADDRESS_A);
  fs.rmSync(directory, { recursive: true, force: true });
});

test('monitor child environment strips credential-like variables', () => {
  process.env.MONITOR_TEST_PRIVATE_KEY = 'secret';
  process.env.MONITOR_TEST_PUBLIC_VALUE = 'safe';
  const clean = monitor.sanitizedEnvironment();
  assert.equal(clean.MONITOR_TEST_PRIVATE_KEY, undefined);
  assert.equal(clean.MONITOR_TEST_PUBLIC_VALUE, 'safe');
  delete process.env.MONITOR_TEST_PRIVATE_KEY;
  delete process.env.MONITOR_TEST_PUBLIC_VALUE;
});

test('pinned cloudflared artifacts have SHA-256 digests', () => {
  for (const asset of Object.values(monitor.CLOUDFLARED_ASSETS)) {
    assert.match(asset.sha256, /^[0-9a-f]{64}$/);
  }
});

test('masked address does not reveal the full public key', () => {
  const masked = monitor.maskAddress(ADDRESS_A);
  assert.equal(masked, '0x111111…111111');
  assert.equal(masked.includes(ADDRESS_A), false);
});
