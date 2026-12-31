'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { monitorCallEnd } = require('./local-concierge-call-audio-end');

const samples = (list) => { let i = 0; return async () => list[Math.min(i++, list.length - 1)]; };
const tick = () => new Promise((resolve) => setImmediate(resolve));
const hangs = (signal) => new Promise((resolve, reject) => {
  signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
});

test('call audio going quiet ends a call the banner cannot see', async () => {
  let bannerStopped = false;
  const result = await monitorCallEnd({
    banner: (signal) => hangs(signal).catch((error) => { bannerStopped = true; throw error; }),
    callAudioActive: samples([false, true, true, false, false, false]),
    wait: tick,
  });
  assert.deepEqual(result, { ok: true, state: 'ended' });
  await tick();
  assert.equal(bannerStopped, true);
});

test('a banner that times out during a live call does not end it early', async () => {
  let asked = 0;
  const result = await monitorCallEnd({
    banner: async () => { await tick(); await tick(); throw new Error('phone_automation_timeout_monitor_end'); },
    callAudioActive: async () => { asked += 1; return asked < 20; },
    wait: tick,
  });
  assert.equal(result.state, 'ended');
  assert.ok(asked >= 22);
});

test('without any call audio the banner answer stands', async () => {
  const result = await monitorCallEnd({
    banner: async () => ({ ok: true, state: 'ended', from: 'banner' }),
    callAudioActive: async () => false,
    wait: tick,
  });
  assert.equal(result.from, 'banner');
});

const connected = (result) => result?.ok === true && result.state === 'connected';

test('a call nobody picks up ends while the banner is still waiting to connect', async () => {
  const result = await monitorCallEnd({
    banner: hangs,
    callAudioActive: samples([true, true, false, false, false]),
    settles: connected,
    wait: tick,
  });
  assert.deepEqual(result, { ok: true, state: 'ended' });
});

test('a banner that saw the call connect answers at once', async () => {
  const result = await monitorCallEnd({
    banner: async () => { await tick(); return { ok: true, state: 'connected' }; },
    callAudioActive: async () => true,
    settles: connected,
    wait: tick,
  });
  assert.equal(result.state, 'connected');
});
