'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createKeyboard, Key } = require('./mac-keyboard');

test('Cmd+T uses physical T with command down, then releases both keys', () => {
  const events = [];
  const keyboard = createKeyboard((...event) => events.push(event));
  keyboard.pressKey(Key.LeftCmd);
  keyboard.pressKey(Key.T);
  keyboard.releaseKey(Key.T);
  keyboard.releaseKey(Key.LeftCmd);
  assert.deepEqual(events, [
    [55, true, 0x100000], [17, true, 0x100000],
    [17, false, 0x100000], [55, false, 0],
  ]);
});

test('held modifiers survive other keys and can be released independently', () => {
  const events = [];
  const keyboard = createKeyboard((...event) => events.push(event));
  keyboard.pressKey(Key.LeftShift, Key.LeftControl);
  keyboard.pressKey(Key.A);
  keyboard.releaseKey(Key.A, Key.LeftControl);
  keyboard.releaseKey(Key.LeftShift);
  assert.deepEqual(events, [
    [56, true, 0x20000], [59, true, 0x60000], [0, true, 0x60000],
    [0, false, 0x60000], [59, false, 0x20000], [56, false, 0],
  ]);
});

test('failed modifier chord unwinds successful presses', () => {
  const events = [];
  const keyboard = createKeyboard((code, down, flags) => {
    if (code === Key.LeftAlt) throw new Error('access denied');
    events.push([code, down, flags]);
  });
  assert.throws(() => keyboard.pressKey(Key.LeftCmd, Key.LeftAlt), /access denied/);
  assert.throws(() => keyboard.pressKey(undefined), /Unsupported/);
  keyboard.pressKey(Key.T);
  keyboard.releaseKey(Key.T);
  assert.deepEqual(events, [[55, true, 0x100000], [55, false, 0], [17, true, 0], [17, false, 0]]);
});
