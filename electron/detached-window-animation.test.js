'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  dockScreenBounds,
  easeOutCubic,
  interpolateBounds,
  interpolateOpacity,
  tweenProgress,
} = require('./detached-window-animation');

test('the tween always lands exactly on the target frame', () => {
  const steps = tweenProgress(200, 16);

  assert.ok(steps.length > 1, 'a 200ms tween needs intermediate frames');
  assert.equal(steps.at(-1), 1);
  assert.ok(steps[0] > 0, 'the first frame must already have moved');
  for (let i = 1; i < steps.length; i += 1) {
    assert.ok(steps[i] > steps[i - 1], 'progress must increase monotonically');
  }
});

test('a zero-length tween jumps straight to the target', () => {
  assert.deepEqual(tweenProgress(0), [1]);
  assert.deepEqual(tweenProgress(Number.NaN), [1]);
});

test('easing starts fast and settles on the endpoints', () => {
  assert.equal(easeOutCubic(0), 0);
  assert.equal(easeOutCubic(1), 1);
  assert.ok(easeOutCubic(0.5) > 0.5, 'ease-out covers most distance early');
  // Out-of-range progress must not overshoot the window past its target.
  assert.equal(easeOutCubic(1.4), 1);
  assert.equal(easeOutCubic(-2), 0);
});

test('bounds interpolate from the dock rect to the window rect', () => {
  const from = { x: 600, y: 80, width: 400, height: 600 };
  const to = { x: 200, y: 120, width: 900, height: 700 };

  assert.deepEqual(interpolateBounds(from, to, 0), from);
  assert.deepEqual(interpolateBounds(from, to, 1), to);

  const middle = interpolateBounds(from, to, 0.5);
  assert.ok(middle.width > from.width && middle.width < to.width);
  assert.ok(middle.x < from.x && middle.x > to.x);
});

test('windows never animate through a zero-sized rect', () => {
  const collapsed = interpolateBounds({ x: 0, y: 0, width: 0, height: 0 }, { x: 0, y: 0, width: 800, height: 600 }, 0);

  assert.equal(collapsed.width, 1);
  assert.equal(collapsed.height, 1);
});

test('opacity fades within range', () => {
  assert.equal(interpolateOpacity(0, 1, 0), 0);
  assert.equal(interpolateOpacity(0, 1, 1), 1);
  assert.equal(interpolateOpacity(1, 0, 1), 0);
  assert.ok(interpolateOpacity(0, 1, 0.25) > 0);
});

test('the dock rect is projected into screen coordinates', () => {
  const screen = dockScreenBounds(
    { x: 360, y: 172, width: 1440, height: 900 },
    { x: 617, y: 96, width: 520, height: 700, visible: true },
  );

  assert.deepEqual(screen, { x: 977, y: 268, width: 520, height: 700 });
});

test('a hidden or collapsed dock has nothing to fly out of', () => {
  const contentBounds = { x: 0, y: 0, width: 1440, height: 900 };

  assert.equal(dockScreenBounds(contentBounds, { x: 0, y: 0, width: 520, height: 700, visible: false }), null);
  assert.equal(dockScreenBounds(contentBounds, { x: 0, y: 0, width: 4, height: 700, visible: true }), null);
  assert.equal(dockScreenBounds(contentBounds, { x: 0, y: 0, width: 520, height: 4, visible: true }), null);
  assert.equal(dockScreenBounds(null, { x: 0, y: 0, width: 520, height: 700, visible: true }), null);
  assert.equal(dockScreenBounds(contentBounds, null), null);
});
