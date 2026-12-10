const assert = require('node:assert/strict');
const test = require('node:test');
const {
  claimSingleInstance,
  installSecondInstanceFocusHandler,
} = require('./single-instance');

test('claimSingleInstance exits a secondary Electron process before it owns native bridges', () => {
  const calls = [];
  const app = {
    requestSingleInstanceLock: () => false,
    exit: (code) => calls.push(code),
  };

  assert.equal(claimSingleInstance(app), false);
  assert.deepEqual(calls, [0]);
});

test('claimSingleInstance leaves the primary Electron process running', () => {
  const app = {
    requestSingleInstanceLock: () => true,
    exit: () => assert.fail('the primary process must not exit'),
  };

  assert.equal(claimSingleInstance(app), true);
});

test('a second launch focuses the existing workspace', async () => {
  let listener;
  let restored = 0;
  const app = {
    on: (event, callback) => {
      assert.equal(event, 'second-instance');
      listener = callback;
    },
  };

  installSecondInstanceFocusHandler(app, async () => { restored += 1; });
  listener();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(restored, 1);
});

test('a handled second-launch deep link does not reveal the workspace', async () => {
  let listener;
  let restored = 0;
  let routed = null;
  const app = { on: (_event, callback) => { listener = callback; } };
  installSecondInstanceFocusHandler(
    app,
    async () => { restored += 1; },
    console.error,
    async (argv) => { routed = argv; return true; },
  );
  listener({}, ['cortex://app/123']);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(routed, ['cortex://app/123']);
  assert.equal(restored, 0);
});
