'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  NETWORKSETUP_PATH,
  NETWORKSETUP_TIMEOUT_MS,
  NETWORKSETUP_MAX_BUFFER_BYTES,
  createMacosWifiReadinessProbe,
} = require('./local-concierge-macos-wifi-readiness');

const ONE_WIFI_PORT = [
  'Hardware Port: Ethernet',
  'Device: en0',
  'Ethernet Address: 00:00:00:00:00:00',
  '',
  'Hardware Port: Wi-Fi',
  'Device: en1',
  'Ethernet Address: 00:00:00:00:00:01',
  '',
].join('\n');

function fakeExecFile(steps, calls) {
  return (executable, args, options, callback) => {
    calls.push({ executable, args: [...args], options: { ...options } });
    const step = steps.shift();
    assert.ok(step, `unexpected networksetup call: ${args.join(' ')}`);
    callback(step.error || null, step.stdout ?? '', step.stderr ?? '');
    return { kill() {} };
  };
}

test('proves Wi-Fi ready using only fixed bounded networksetup inventory and power reads', async () => {
  const calls = [];
  const probe = createMacosWifiReadinessProbe({
    execFile: fakeExecFile([
      { stdout: ONE_WIFI_PORT },
      { stdout: 'Wi-Fi Power (en1): On\n' },
    ], calls),
  });

  assert.deepEqual(await probe(), { ready: true });
  assert.deepEqual(calls.map(({ executable, args }) => [executable, args]), [
    [NETWORKSETUP_PATH, ['-listallhardwareports']],
    [NETWORKSETUP_PATH, ['-getairportpower', 'en1']],
  ]);
  for (const { options } of calls) {
    assert.equal(options.shell, false);
    assert.equal(options.encoding, 'utf8');
    assert.equal(options.timeout, NETWORKSETUP_TIMEOUT_MS);
    assert.equal(options.maxBuffer, NETWORKSETUP_MAX_BUFFER_BYTES);
  }
});

test('maps exact Wi-Fi Off and non-exact power output to one sanitized not-ready result', async () => {
  for (const power of [
    'Wi-Fi Power (en1): Off\n',
    'Wi-Fi Power (en1): on\n',
    'Wi-Fi Power (en1): On \n',
    'Wi-Fi Power (en1): On\nextra\n',
    'Wi-Fi Power (en2): On\n',
  ]) {
    const calls = [];
    const probe = createMacosWifiReadinessProbe({
      execFile: fakeExecFile([{ stdout: ONE_WIFI_PORT }, { stdout: power }], calls),
    });
    assert.deepEqual(await probe(), { ready: false });
    assert.equal(calls.length, 2);
  }
});

test('fails closed before a power read when Wi-Fi hardware inventory is missing, ambiguous, or malformed', async () => {
  const inventories = [
    'Hardware Port: Ethernet\nDevice: en0\n',
    `${ONE_WIFI_PORT}\nHardware Port: Wi-Fi\nDevice: en2\n`,
    'Hardware Port: Wi-Fi\n',
    'Hardware Port: Wi-Fi\nDevice: en1\nDevice: en2\n',
    'Hardware Port: Wi-Fi\nDevice: bridge0\n',
    'Hardware Port: Wi-Fi \nDevice: en1\n',
  ];

  for (const inventory of inventories) {
    const calls = [];
    const probe = createMacosWifiReadinessProbe({
      execFile: fakeExecFile([{ stdout: inventory }], calls),
    });
    assert.deepEqual(await probe(), { ready: false });
    assert.deepEqual(calls.map(({ args }) => args), [['-listallhardwareports']]);
  }
});

test('fails closed on command error, stderr, non-text, or bounded-output violation', async () => {
  const cases = [
    { error: new Error('unavailable') },
    { stdout: ONE_WIFI_PORT, stderr: 'warning' },
    { stdout: Buffer.from(ONE_WIFI_PORT) },
    { stdout: 'x'.repeat(NETWORKSETUP_MAX_BUFFER_BYTES + 1) },
  ];

  for (const step of cases) {
    const calls = [];
    const probe = createMacosWifiReadinessProbe({
      execFile: fakeExecFile([step], calls),
    });
    assert.deepEqual(await probe(), { ready: false });
    assert.equal(calls.length, 1);
  }
});

test('rejects an invalid command dependency at construction', () => {
  assert.throws(
    () => createMacosWifiReadinessProbe({ execFile: null }),
    /dependencies are invalid/,
  );
});
