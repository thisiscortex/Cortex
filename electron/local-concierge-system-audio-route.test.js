'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  LocalConciergeSystemAudioRouteError,
  createMacosSystemAudioRoute,
  recoverAbandonedMacosSystemAudioRoute,
} = require('./local-concierge-system-audio-route');

function journalFs(files = new Map()) {
  return {
    files,
    existsSync: (path) => path === '/opt/homebrew/bin/SwitchAudioSource' || files.has(path),
    readFileSync: (path) => {
      if (!files.has(path)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return files.get(path);
    },
    writeFileSync: (path, contents) => { files.set(path, String(contents)); },
    rmSync: (path) => { files.delete(path); },
  };
}

function routeHarness({
  input = 'UGREEN Camera 4K',
  output = 'Mac mini Speakers',
  systemOutput = output,
  fs = null,
  journalPath = null,
} = {}) {
  const state = { input, output, system: systemOutput };
  const calls = [];
  let failSet = null;
  let failRestore = null;
  let hold = null;
  const held = [];
  const execFile = (executable, args, options, callback) => {
    calls.push({ executable, args: [...args], options });
    const type = args.at(-1);
    const operation = args[0];
    const target = operation === '-s' ? args[1] : null;
    const complete = () => {
      if (operation === '-c') {
        callback(null, `${state[type]}\n`);
        return;
      }
      if (operation === '-a') {
        callback(null, type === 'input'
          ? 'UGREEN Camera 4K\nBlackHole 2ch\n'
          : 'Mac mini Speakers\nBlackHole 16ch\n');
        return;
      }
      if (operation === '-s') {
        if (failSet && failSet({ type, target })) {
          callback(new Error('set failed'), '');
          return;
        }
        if (failRestore && failRestore({ type, target })) {
          callback(new Error('restore failed'), '');
          return;
        }
        state[type] = target;
        callback(null, `${target}\n`);
        return;
      }
      callback(new Error('unexpected command'), '');
    };
    if (hold && hold({ operation, type, target })) {
      const entry = { operation, type, target, complete };
      held.push(entry);
      const onAbort = () => queueMicrotask(() => callback(Object.assign(new Error('aborted'), { name: 'AbortError' }), ''));
      options.signal?.addEventListener('abort', onAbort, { once: true });
      return {};
    }
    queueMicrotask(complete);
    return {};
  };
  const route = createMacosSystemAudioRoute({
    execFile,
    fs: fs || { existsSync: (path) => path === '/opt/homebrew/bin/SwitchAudioSource' },
    sourceEnv: { HOME: '/Users/fixture', OPENAI_API_KEY: 'must-not-cross' },
    journalPath,
  });
  return {
    route,
    calls,
    state,
    execFile,
    setFailSet: (value) => { failSet = value; },
    setFailRestore: (value) => { failRestore = value; },
    setHold: (value) => { hold = value; },
    releaseHeld: (predicate = () => true) => {
      const released = [];
      for (let index = held.length - 1; index >= 0; index -= 1) {
        if (!predicate(held[index])) continue;
        released.push(...held.splice(index, 1));
      }
      for (const entry of released.reverse()) queueMicrotask(entry.complete);
      return released.length;
    },
  };
}

function errorCode(code) {
  return (error) => error instanceof LocalConciergeSystemAudioRouteError && error.code === code;
}

test('sets and reads back fixed input/default-output/system-output selectors, then restores the exact snapshot', async () => {
  const harness = routeHarness();
  const lease = await harness.route.prepare();
  assert.equal(Object.isFrozen(lease), true, 'captured device labels must remain private and immutable');
  assert.throws(() => { lease.previousInput = 'caller supplied device'; }, TypeError);
  assert.deepEqual(harness.state, { input: 'BlackHole 2ch', output: 'BlackHole 16ch', system: 'BlackHole 16ch' });
  assert.equal(harness.route.hasActiveLease(), true);

  await harness.route.restore(lease);
  await harness.route.restore(lease);
  assert.deepEqual(harness.state, { input: 'UGREEN Camera 4K', output: 'Mac mini Speakers', system: 'Mac mini Speakers' });
  assert.equal(harness.route.hasActiveLease(), false);

  assert.ok(harness.calls.every((call) => call.executable === '/opt/homebrew/bin/SwitchAudioSource'));
  assert.ok(harness.calls.every((call) => !JSON.stringify(call).includes('+84901234567')));
  assert.ok(harness.calls.every((call) => call.options.env.OPENAI_API_KEY === undefined));
  const firstSet = harness.calls.findIndex((call) => call.args[0] === '-s');
  assert.deepEqual(harness.calls.slice(0, firstSet).map((call) => call.args), [
    ['-c', '-t', 'input'],
    ['-c', '-t', 'output'],
    ['-c', '-t', 'system'],
  ]);
});

test('preparation interlocks before the default snapshot completes', async () => {
  const harness = routeHarness();
  harness.setHold(({ operation }) => operation === '-c');

  const first = harness.route.prepare();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.route.hasActiveLease(), true);
  await assert.rejects(harness.route.prepare(), errorCode('system_audio_route_busy'));

  harness.setHold(null);
  assert.equal(harness.releaseHeld(), 3);
  const lease = await first;
  await harness.route.restore(lease);
  assert.equal(harness.route.hasActiveLease(), false);
});

test('restoreActive waits for in-flight preparation and restores its completed lease', async () => {
  const harness = routeHarness();
  harness.setHold(({ operation }) => operation === '-c');

  const preparing = harness.route.prepare();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.route.hasActiveLease(), true);

  let restoreSettled = false;
  const restoring = harness.route.restoreActive().then(() => { restoreSettled = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(restoreSettled, false);

  harness.setHold(null);
  assert.equal(harness.releaseHeld(), 3);
  await preparing;
  await restoring;
  assert.deepEqual(harness.state, { input: 'UGREEN Camera 4K', output: 'Mac mini Speakers', system: 'Mac mini Speakers' });
  assert.equal(harness.route.hasActiveLease(), false);
});

test('a set failure rolls both defaults back before rejecting', async () => {
  const harness = routeHarness();
  harness.setFailSet(({ type, target }) => type === 'output' && target === 'BlackHole 16ch');
  await assert.rejects(harness.route.prepare(), errorCode('system_audio_route_command_failed'));
  assert.deepEqual(harness.state, { input: 'UGREEN Camera 4K', output: 'Mac mini Speakers', system: 'Mac mini Speakers' });
  assert.equal(harness.route.hasActiveLease(), false);
});

test('cancellation during preparation restores prior defaults without using the cancelled signal', async () => {
  const harness = routeHarness();
  harness.setHold(({ operation, type, target }) => (
    operation === '-s' && type === 'output' && target === 'BlackHole 16ch'
  ));
  const controller = new AbortController();
  const pending = harness.route.prepare({ signal: controller.signal });
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  await assert.rejects(pending, errorCode('system_audio_route_cancelled'));
  assert.deepEqual(harness.state, { input: 'UGREEN Camera 4K', output: 'Mac mini Speakers', system: 'Mac mini Speakers' });
  assert.equal(harness.route.hasActiveLease(), false);
});

test('restore failure stays interlocked and can be retried idempotently', async () => {
  const harness = routeHarness();
  const lease = await harness.route.prepare();
  harness.setFailRestore(({ type, target }) => type === 'output' && target === 'Mac mini Speakers');
  await assert.rejects(harness.route.restore(lease), errorCode('system_audio_route_restore_failed'));
  assert.equal(harness.route.hasActiveLease(), true);
  harness.setFailRestore(null);
  await harness.route.restore(lease);
  assert.deepEqual(harness.state, { input: 'UGREEN Camera 4K', output: 'Mac mini Speakers', system: 'Mac mini Speakers' });
  assert.equal(harness.route.hasActiveLease(), false);
});

test('a stale completion cannot restore a newer call lease', async () => {
  const harness = routeHarness();
  const first = await harness.route.prepare();
  await harness.route.restore(first);
  const second = await harness.route.prepare();

  await assert.rejects(harness.route.restore(first), errorCode('system_audio_route_stale'));
  assert.deepEqual(harness.state, { input: 'BlackHole 2ch', output: 'BlackHole 16ch', system: 'BlackHole 16ch' });
  assert.equal(harness.route.hasActiveLease(), true);

  await harness.route.restore(second);
  assert.deepEqual(harness.state, { input: 'UGREEN Camera 4K', output: 'Mac mini Speakers', system: 'Mac mini Speakers' });
});

test('probe is read-only and requires each fixed endpoint exactly once', async () => {
  const harness = routeHarness();
  assert.deepEqual(await harness.route.probe(), {
    inputAvailable: true,
    outputAvailable: true,
  });
  assert.equal(harness.calls.some((call) => call.args[0] === '-s'), false);
});

test('journals the captured defaults while the lease is held and clears them after restore', async () => {
  const fs = journalFs();
  const journalPath = '/fixture/userData/local-concierge-system-audio-lease.json';
  const harness = routeHarness({ fs, journalPath });

  const lease = await harness.route.prepare();
  const journal = JSON.parse(fs.files.get(journalPath));
  assert.equal(journal.v, 2);
  assert.equal(journal.pid, process.pid);
  assert.equal(journal.previousInput, 'UGREEN Camera 4K');
  assert.equal(journal.previousOutput, 'Mac mini Speakers');
  assert.equal(journal.previousSystemOutput, 'Mac mini Speakers');

  await harness.route.restore(lease);
  assert.equal(fs.files.has(journalPath), false, 'a restored lease must not leave recovery state behind');
});

test('recovers defaults abandoned by a dead owner and never touches a live one', async () => {
  const journalPath = '/fixture/userData/local-concierge-system-audio-lease.json';
  // A pid that cannot exist stands in for the crashed previous launch.
  const deadPid = 2 ** 22 + 7;
  const fs = journalFs(new Map([[journalPath, JSON.stringify({
    v: 2,
    pid: deadPid,
    previousInput: 'UGREEN Camera 4K',
    previousOutput: 'External Headphones',
    previousSystemOutput: 'Mac mini Speakers',
    at: '2026-08-14T11:23:05.196Z',
  })]]));
  const harness = routeHarness({
    fs,
    journalPath,
    input: 'BlackHole 2ch',
    output: 'BlackHole 16ch',
    systemOutput: 'BlackHole 16ch',
  });

  const recovered = await recoverAbandonedMacosSystemAudioRoute({
    journalPath,
    execFile: harness.execFile,
    fs,
    sourceEnv: { HOME: '/Users/fixture' },
  });
  assert.equal(recovered.status, 'restored');
  assert.deepEqual(harness.state, { input: 'UGREEN Camera 4K', output: 'External Headphones', system: 'Mac mini Speakers' });
  assert.equal(fs.files.has(journalPath), false);

  // A journal owned by a living process is left entirely alone. pid 1 is
  // launchd on macOS; Windows uses this verifier's live parent process.
  const liveOwnerPid = process.platform === 'win32' ? process.ppid : 1;
  fs.files.set(journalPath, JSON.stringify({
    v: 2,
    pid: liveOwnerPid,
    previousInput: 'UGREEN Camera 4K',
    previousOutput: 'External Headphones',
    previousSystemOutput: 'Mac mini Speakers',
    at: '2026-08-14T11:23:05.196Z',
  }));
  harness.state.input = 'BlackHole 2ch';
  harness.state.output = 'BlackHole 16ch';
  harness.state.system = 'BlackHole 16ch';
  const skipped = await recoverAbandonedMacosSystemAudioRoute({
    journalPath,
    execFile: harness.execFile,
    fs,
    sourceEnv: { HOME: '/Users/fixture' },
  });
  assert.equal(skipped.status, 'owner_alive');
  assert.deepEqual(harness.state, { input: 'BlackHole 2ch', output: 'BlackHole 16ch', system: 'BlackHole 16ch' });
  assert.equal(fs.files.has(journalPath), true, 'a live owner keeps its own recovery state');
});

test('a malformed journal is discarded without changing any device', async () => {
  const journalPath = '/fixture/userData/local-concierge-system-audio-lease.json';
  const fs = journalFs(new Map([[journalPath, '{"v":1,"pid":1}']]));
  const harness = routeHarness({ fs, journalPath, input: 'BlackHole 2ch', output: 'BlackHole 16ch' });
  const result = await recoverAbandonedMacosSystemAudioRoute({
    journalPath,
    execFile: harness.execFile,
    fs,
    sourceEnv: { HOME: '/Users/fixture' },
  });
  assert.equal(result.status, 'invalid');
  assert.deepEqual(harness.state, { input: 'BlackHole 2ch', output: 'BlackHole 16ch', system: 'BlackHole 16ch' });
  assert.equal(fs.files.has(journalPath), false);
});

test('a headset that disappeared during the call falls back to the built-in devices', async () => {
  const harness = routeHarness({ input: 'AirPods', output: 'AirPods' });
  const lease = await harness.route.prepare();
  harness.setFailRestore(({ target }) => target === 'AirPods');
  await harness.route.restore(lease);
  assert.deepEqual(harness.state, { input: 'UGREEN Camera 4K', output: 'Mac mini Speakers', system: 'Mac mini Speakers' });
  assert.equal(harness.route.hasActiveLease(), false);
});

test('a Mac already stuck on the virtual devices is given real ones, not BlackHole again', async () => {
  const harness = routeHarness({ input: 'BlackHole 2ch', output: 'BlackHole 16ch' });
  await harness.route.restore(await harness.route.prepare());
  assert.deepEqual(harness.state, { input: 'UGREEN Camera 4K', output: 'Mac mini Speakers', system: 'Mac mini Speakers' });
});
