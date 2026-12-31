'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { callUiProbeSupported, createCallUiProbe } = require('./local-concierge-call-ui-probe');

test('only macOS 14 and 15 show the recorder', () => {
  const on = (release) => callUiProbeSupported({ platform: 'darwin', release });
  assert.deepEqual(['22.0.0', '23.6.0', '24.1.0', '25.0.0', '27.0.0'].map(on), [false, true, true, false, false]);
  assert.equal(callUiProbeSupported({ platform: 'win32', release: '23.0.0' }), false);
});

test('every step of a session is appended to the same log', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-probe-'));
  const spawn = (helper, args, options) => {
    fs.writeSync(options.stdio[1], `recorded ${args[1]}\n`);
    const child = new EventEmitter();
    setImmediate(() => child.emit('close', 0));
    return child;
  };
  const probe = createCallUiProbe({ helperPath: __filename, logDirectory: directory, spawn });
  assert.equal((await probe.run('baseline')).ok, true);
  const second = await probe.run('incoming_ringing');
  assert.deepEqual(second.steps.filter((step) => step.done).map((step) => step.id), ['baseline', 'incoming_ringing']);
  assert.equal((await probe.run('nope')).code, 'unknown_step');
  const log = fs.readFileSync(second.file, 'utf8');
  assert.match(log, /STEP baseline[\s\S]*recorded 15[\s\S]*STEP incoming_ringing[\s\S]*recorded 40/);
  fs.rmSync(directory, { recursive: true, force: true });
});

test('the Call Assistant window, which shows the card, has the bridge', () => {
  const read = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');
  assert.match(read('call-assistant-preload.js'), /localConciergeUiProbe/);
  assert.match(read('main.js'), /isTrusted: \(event\) => callAssistantWindow\?\.isSender\(event\) === true/);
});
