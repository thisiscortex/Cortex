'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  WINDOWS_VOICEMEETER_ENGINE_PROFILE,
  WINDOWS_VOICEMEETER_ENGINE_SCRIPT,
  parseResult,
  createWindowsVoiceMeeterEngine,
} = require('./local-concierge-windows-voicemeeter-engine');

const READBACK = {
  'Strip[3].B1': 1,
  'Strip[3].B2': 0,
  'Strip[4].B1': 0,
  'Strip[4].B2': 1,
};

test('VoiceMeeter setup requires exact bus readback', async () => {
  assert.match(WINDOWS_VOICEMEETER_ENGINE_SCRIPT, /VBVMR_RunVoicemeeter/);
  assert.match(WINDOWS_VOICEMEETER_ENGINE_SCRIPT, /GetParameterFloat/);
  assert.match(WINDOWS_VOICEMEETER_ENGINE_SCRIPT, /consecutiveCleanReads/);
  assert.ok(
    WINDOWS_VOICEMEETER_ENGINE_SCRIPT.indexOf('consecutiveCleanReads')
      < WINDOWS_VOICEMEETER_ENGINE_SCRIPT.indexOf('var assignments'),
    'the Remote API synchronization handshake must precede bus programming',
  );
  assert.deepEqual(parseResult(JSON.stringify({ ok: true, started: true, startedPid: 1234, readback: READBACK }), 'win32'), {
    schemaVersion: 1,
    profile: WINDOWS_VOICEMEETER_ENGINE_PROFILE,
    platform: 'win32',
    ready: true,
    reason: 'ready',
    started: true,
    startedPid: 1234,
    readback: READBACK,
  });
  assert.equal(parseResult(JSON.stringify({ ok: true, readback: { ...READBACK, 'Strip[4].B2': 0 } }), 'win32').ready, false);
});

test('VoiceMeeter engine is idempotent and disposes only a process it started', async () => {
  const commands = [];
  const engine = createWindowsVoiceMeeterEngine({
    platform: 'win32',
    commandRunner: async (request) => {
      commands.push(request);
      if (request.command === 'setup') return { ok: true, started: true, startedPid: 4321, readback: READBACK };
      return { ok: true };
    },
  });
  assert.equal((await engine.ensureReady()).ready, true);
  assert.equal((await engine.ensureReady()).ready, true);
  await engine.dispose();
  assert.deepEqual(commands, [
    { command: 'setup', profile: WINDOWS_VOICEMEETER_ENGINE_PROFILE },
    { command: 'dispose', profile: WINDOWS_VOICEMEETER_ENGINE_PROFILE, pid: 4321 },
  ]);
});
