'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { callUiProbeSupported, createCallUiProbe, missingPermission } = require('./local-concierge-call-ui-probe');

test('only macOS 14 and 15 show the recorder', () => {
  const on = (release) => callUiProbeSupported({ platform: 'darwin', release });
  assert.deepEqual(['22.0.0', '23.6.0', '24.1.0', '25.0.0', '27.0.0'].map(on), [false, true, true, false, false]);
  assert.equal(callUiProbeSupported({ platform: 'win32', release: '23.0.0' }), false);
});

function harness(extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-probe-'));
  const order = [];
  const spawn = (helper, args, options) => {
    order.push(`record ${args[1]}`);
    fs.writeSync(options.stdio[1], `recorded ${args[1]}\n`);
    const child = new EventEmitter();
    setImmediate(() => child.emit('close', 0));
    return child;
  };
  const probe = createCallUiProbe({
    helperPath: __filename, logDirectory: directory, spawn, wait: async () => {},
    openFaceTime: async () => { order.push('facetime'); },
    dial: async (number) => { order.push(`dial ${number}`); },
    ...extra,
  });
  return { probe, order, directory };
}

test('Cortex opens FaceTime and dials itself, into one log', async () => {
  const { probe, order, directory } = harness();
  assert.equal((await probe.run('baseline')).ok, true);
  assert.equal((await probe.run('incoming')).ok, true);
  const last = await probe.run('outgoing', '+84 901 234 567');
  assert.equal(last.steps.every((step) => step.done), true);
  assert.deepEqual(order, ['facetime', 'record 12', 'record 80', 'record 70', 'dial +84901234567']);
  const log = fs.readFileSync(last.file, 'utf8');
  assert.match(log, /STEP baseline[\s\S]*STEP incoming[\s\S]*STEP outgoing[\s\S]*dialed from Spotlight/);
  assert.doesNotMatch(log, /901234567/);
  fs.rmSync(directory, { recursive: true, force: true });
});

test('a bad number records nothing, and a failed dial is not marked done', async () => {
  const { probe, order, directory } = harness({
    dial: async () => { throw Object.assign(new Error('no'), { code: 'spotlight_not_open' }); },
  });
  assert.equal((await probe.run('outgoing', '0901234567')).code, 'number_invalid');
  assert.deepEqual(order, []);
  const failed = await probe.run('outgoing', '+84901234567');
  assert.equal(failed.code, 'dial_failed');
  assert.equal(failed.steps.some((step) => step.done), false);
  assert.match(fs.readFileSync(failed.file, 'utf8'), /could not dial: spotlight_not_open/);
  fs.rmSync(directory, { recursive: true, force: true });
});

test('a missing permission opens its settings page', async () => {
  const opened = [];
  const ask = (trusted, screen) => missingPermission({
    helperPath: 'helper',
    shell: { openExternal: async (url) => { opened.push(url.split('?')[1]); } },
    systemPreferences: { isTrustedAccessibilityClient: () => trusted, getMediaAccessStatus: () => screen },
    spawn: () => {
      const child = new EventEmitter();
      setImmediate(() => child.emit('close', 0));
      return child;
    },
  });
  assert.equal(await ask(false, 'granted'), 'need_accessibility');
  assert.equal(await ask(true, 'denied'), 'need_screen');
  assert.equal(await ask(true, 'granted'), null);
  assert.deepEqual(opened, ['Privacy_Accessibility', 'Privacy_ScreenCapture']);
});

test('the Call Assistant window, which shows the card, has the bridge', () => {
  const read = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');
  assert.match(read('call-assistant-preload.js'), /localConciergeUiProbe/);
  assert.match(read('main.js'), /isTrusted: \(event\) => callAssistantWindow\?\.isSender\(event\) === true/);
});
