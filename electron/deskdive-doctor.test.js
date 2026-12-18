'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDeskDiveDoctor, parseDoctor } = require('./deskdive-doctor');

const REPORT = JSON.stringify({ checks: [
  { name: 'Physical input monitoring', ok: false, detail: 'denied', fix: 'Allow Input Monitoring' },
  { name: 'Input injection', ok: true, detail: 'available', fix: null },
  { name: 'Monitor 3', ok: true, detail: 'x', fix: null },
] });

test('parseDoctor keeps only the two surfaced checks and rejects odd shapes', () => {
  assert.deepEqual(parseDoctor(REPORT), {
    inputMonitoring: { ok: false, detail: 'denied', fix: 'Allow Input Monitoring' },
    inputInjection: { ok: true, detail: 'available', fix: null },
  });
  for (const bad of ['', 'nope', '{}', '{"checks":[]}', '{"checks":[{"name":"Monitor 3"}]}']) assert.equal(parseDoctor(bad), null);
});

test('doctor runs once within the ttl, tolerates a non-zero exit, and passes a clean env', async () => {
  let calls = 0; let seen;
  const doctor = createDeskDiveDoctor({
    resolveBinary: () => ({ ok: true, binaryPath: '/bin/deskdive' }),
    env: { PATH: '/bin', CORTEX_SECRET: 'x' },
    execFile: (bin, args, options, cb) => { calls += 1; seen = { bin, args, env: options.env }; cb(new Error('exit 1'), REPORT); },
  });
  const [a, b] = await Promise.all([doctor(), doctor()]);
  assert.equal(a.inputMonitoring.ok, false);
  assert.equal(b, a);
  await doctor();
  assert.equal(calls, 1);
  assert.deepEqual(seen.args, ['doctor', '--json']);
  assert.deepEqual(seen.env, { PATH: '/bin' });
});

test('an unusable binary or unreadable report yields null without caching', async () => {
  assert.equal(await createDeskDiveDoctor({ resolveBinary: () => ({ ok: false }) })(), null);
  let calls = 0;
  const doctor = createDeskDiveDoctor({ resolveBinary: () => ({ ok: true, binaryPath: 'x' }), execFile: (_b, _a, _o, cb) => { calls += 1; cb(null, 'garbage'); } });
  assert.equal(await doctor(), null);
  assert.equal(await doctor(), null);
  assert.equal(calls, 2);
});
