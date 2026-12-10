'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMainWindowRecovery, isLiveWindow } = require('./main-window-recovery');

function fakeWindow({ destroyed = false, minimized = false, visible = true } = {}) {
  const calls = [];
  return {
    calls,
    isDestroyed: () => destroyed,
    isMinimized: () => minimized,
    isVisible: () => visible,
    restore: () => { calls.push('restore'); minimized = false; },
    show: () => { calls.push('show'); visible = true; },
    focus: () => { calls.push('focus'); },
  };
}

test('main-window recovery restores, shows, and focuses a live hidden workspace', async () => {
  const window = fakeWindow({ minimized: true, visible: false });
  const recovery = createMainWindowRecovery({
    getMainWindow: () => window,
    createWindow: async () => assert.fail('must not create a live window'),
  });

  const result = await recovery.ensureMainWindowVisible();
  assert.equal(result.created, false);
  assert.equal(result.window, window);
  assert.deepEqual(window.calls, ['restore', 'show', 'focus']);
});

test('main-window recovery serializes concurrent creation and focuses the recovered workspace', async () => {
  let window = null;
  let creates = 0;
  let releaseCreate;
  const createPending = new Promise((resolve) => { releaseCreate = resolve; });
  const recovery = createMainWindowRecovery({
    getMainWindow: () => window,
    createWindow: async () => {
      creates += 1;
      window = fakeWindow({ visible: false });
      await createPending;
    },
  });

  const first = recovery.ensureMainWindowVisible();
  await Promise.resolve();
  assert.equal(creates, 1);
  const second = recovery.ensureMainWindowVisible();
  let secondSettled = false;
  void second.then(() => { secondSettled = true; });
  await Promise.resolve();
  assert.equal(secondSettled, false, 'a second caller waits for the in-flight load');
  releaseCreate();

  const [firstResult, secondResult] = await Promise.all([first, second]);
  assert.equal(creates, 1);
  assert.equal(firstResult.window, window);
  assert.equal(secondResult.window, window);
  assert.equal(firstResult.created, true);
  assert.equal(secondResult.created, true);
  assert.deepEqual(window.calls, ['show', 'focus', 'focus']);
});

test('destroyed windows are never reused for recovery', async () => {
  let window = fakeWindow({ destroyed: true });
  const replacement = fakeWindow();
  const recovery = createMainWindowRecovery({
    getMainWindow: () => window,
    createWindow: async () => { window = replacement; },
  });

  const result = await recovery.ensureMainWindowVisible();
  assert.equal(result.created, true);
  assert.equal(result.window, replacement);
  assert.deepEqual(replacement.calls, ['focus']);
  assert.equal(isLiveWindow(fakeWindow({ destroyed: true })), false);
});
