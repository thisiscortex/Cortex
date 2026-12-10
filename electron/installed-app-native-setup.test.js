'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
  createInflight,
  createNativeSetupConsent,
  createNativeStepTracker,
  failureWithLog,
  nativeFailureSummary,
  nativeSetupDialog,
  nativeSetupOptions,
} = require('./installed-app-native-setup');

test('only a known locale and a strict chain flag cross from the renderer', () => {
  assert.deepEqual(nativeSetupOptions({ locale: 'fr', chain: true }), { locale: 'fr', chain: true });
  assert.deepEqual(nativeSetupOptions({ locale: 'xx', chain: 'yes', detail: 'injected' }), { locale: 'en', chain: false });
  assert.deepEqual(nativeSetupOptions(null), { locale: 'en', chain: false });
});

test('every setup confirmation keeps Cancel as the default and the technical record', () => {
  for (const kind of ['prepare', 'dependencies', 'build', 'install', 'run']) {
    for (const locale of ['en', 'fr']) {
      const dialog = nativeSetupDialog({ kind, locale, appTitle: 'Notes', runtimeName: 'Electron', technical: 'Source: abc' });
      assert.equal(dialog.buttons.length, 2);
      assert.equal(dialog.defaultId, 1);
      assert.equal(dialog.cancelId, 1);
      assert.match(dialog.detail, /Source: abc/);
      assert.equal(dialog.checkboxLabel, undefined);
    }
  }
  const chained = nativeSetupDialog({ kind: 'prepare', locale: 'fr', appTitle: 'Notes', runtimeName: 'Tauri', technical: 'x', chain: true });
  assert.equal(chained.checkboxChecked, false);
  assert.match(chained.checkboxLabel, /sans redemander/);
  assert.equal(nativeSetupDialog({ kind: 'install', locale: 'en', appTitle: 'A', runtimeName: 'Electron', technical: 'x', updating: true }).buttons[0], 'Install update');
});

test('chained consent is bound to one app, one source hash and a time window', () => {
  let now = 0;
  const consent = createNativeSetupConsent({ now: () => now });
  consent.grant('app-1', 'hash-a');
  assert.equal(consent.has('app-1', 'hash-a'), true);
  assert.equal(consent.has('app-2', 'hash-a'), false);
  assert.equal(consent.has('app-1', 'hash-b'), false, 'a changed source asks again');
  assert.equal(consent.has('app-1', 'hash-a'), false, 'a mismatch drops the grant');
  consent.grant('app-1', 'hash-a');
  now += 31 * 60 * 1000;
  assert.equal(consent.has('app-1', 'hash-a'), false);
});

test('a second request for a running step joins it', async () => {
  const join = createInflight();
  let runs = 0;
  let release;
  const first = join('build:a', () => new Promise((resolve) => { runs += 1; release = resolve; }));
  const second = join('build:a', () => { runs += 1; return Promise.resolve('other'); });
  await Promise.resolve();
  release('done');
  assert.equal(await first, 'done');
  assert.equal(await second, 'done');
  assert.equal(runs, 1);
  assert.equal(await join('build:a', () => 'again'), 'again');
});

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.pid = 4242;
  child.kill = () => { child.killed = true; };
  return child;
}

test('the build tracker streams output and Cancel stops the step', async () => {
  const children = [];
  const tracker = createNativeStepTracker({ platform: 'win32', spawnProcess: (command) => { if (command === 'taskkill') return fakeChild(); const child = fakeChild(); children.push(child); return child; } });
  const step = tracker.begin('app-1', 'build');
  const running = step.exec('/usr/bin/bun', ['run', 'cortex:build'], {});
  children[0].stdout.emit('data', Buffer.from('compiling 1/2\ncompiling 2/2\n'));
  const progress = tracker.progress('app-1');
  assert.equal(progress.step, 'build');
  assert.deepEqual(progress.lines, ['$ bun run cortex:build', 'compiling 1/2', 'compiling 2/2']);
  assert.equal(tracker.cancel('app-1'), true);
  children[0].emit('exit', null, 'SIGKILL');
  await assert.rejects(running, /Cancelled/);
  assert.equal(step.cancelled(), true);
  await assert.rejects(step.exec('/usr/bin/true', [], {}), /Cancelled/, 'nothing new starts after Cancel');
  step.end();
  assert.equal(tracker.progress('app-1'), null);
  const labelled = tracker.begin('app-2', 'build');
  void labelled.exec('/usr/bin/osascript', ['-e', 'function run() {}'], { label: 'draw app icon' }).catch(() => {});
  assert.deepEqual(tracker.progress('app-2').lines, ['$ draw app icon']);
  labelled.end();
  assert.equal(tracker.cancel('app-1'), false);
});

test('a failure keeps its sentence first and the log after it', () => {
  const message = failureWithLog('The app could not be built.', new Error('bun run cortex:build failed.\nsrc/main.ts(3,1): error TS2304'));
  const [summary, ...log] = message.split('\n');
  assert.equal(summary, 'The app could not be built.');
  assert.match(log.join('\n'), /TS2304/);
  assert.match(nativeFailureSummary('build', 'fr', 'Electron'), /n’a pas pu être construite/);
  assert.match(nativeFailureSummary('install', 'xx'), /previous version was restored/);
});
