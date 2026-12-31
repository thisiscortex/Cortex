'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createMacosFaceTimeAutomationRunner } = require('./local-concierge-facetime-automation');

function harness({ audio = false, banner = {} } = {}) {
  const commands = [];
  const route = { restored: 0, audio };
  const runner = createMacosFaceTimeAutomationRunner({
    sourceEnv: {},
    systemAudioRoute: {
      probe: async () => ({ inputAvailable: true, outputAvailable: true }),
      prepare: async () => ({ token: 'lease' }),
      restore: async () => { route.restored += 1; },
      callAudioActive: async () => route.audio,
    },
    execFile: (file, args, options, done) => done(null),
    spawn: (file, args) => {
      const command = args[3];
      commands.push(command);
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.kill = () => {};
      child.stdin = {
        end: () => setImmediate(() => {
          child.stdout.emit('data', JSON.stringify(banner[command] ?? { ok: false, code: 'unread' }));
          child.emit('exit', 0);
        }),
      };
      return child;
    },
  });
  return { runner, route, commands };
}

test('gets ready to dial without reading any FaceTime menu', async () => {
  const { runner, route, commands } = harness();
  assert.deepEqual(await runner.prepareForExternalDial(), { ok: true, state: 'ready' });
  assert.deepEqual(commands, []);
  assert.equal(route.restored, 0);
});

test('refuses to dial over a running call and gives the devices back', async () => {
  const { runner, route } = harness({ audio: true });
  assert.deepEqual(await runner.prepareForExternalDial(), { ok: false, code: 'current_call_busy' });
  assert.equal(route.restored, 1);
});

test('an unreadable banner does not block the call before macOS 14.2', async () => {
  const { runner } = harness({ audio: null });
  assert.deepEqual(await runner.prepareForExternalDial(), { ok: true, state: 'ready' });
});

test('keeps the call when the banner is empty but call audio runs', async () => {
  const ended = { ok: true, state: 'ended' };
  const { runner, route } = harness({ banner: { hangup: ended, reconcile_idle: ended } });
  await runner.prepareForExternalDial();
  route.audio = true;
  assert.deepEqual(await runner.monitor(), { ok: true, state: 'connected' });
  assert.equal((await runner.hangup()).ok, false);
  assert.equal((await runner.reconcileIdle()).ok, false);
  assert.equal(route.restored, 0);
  route.audio = false;
  assert.deepEqual(await runner.reconcileIdle(), ended);
  assert.equal(route.restored, 1);
});
