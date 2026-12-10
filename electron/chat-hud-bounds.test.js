'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { pointInBounds, resolveClickArbitration, resolveCaptureExclusion } = require('./chat-hud-bounds');

const HUD_BOUNDS = { x: 100, y: 100, width: 620, height: 320 };
const DISPLAY = { width: 1920, height: 1080 };

test('pointInBounds is exact on edges', () => {
  assert.equal(pointInBounds({ x: 100, y: 100 }, HUD_BOUNDS), true);
  assert.equal(pointInBounds({ x: 719, y: 419 }, HUD_BOUNDS), true);
  assert.equal(pointInBounds({ x: 720, y: 419 }, HUD_BOUNDS), false);
  assert.equal(pointInBounds({ x: 99, y: 100 }, HUD_BOUNDS), false);
});

test('click outside HUD bounds passes through unchanged', () => {
  const result = resolveClickArbitration({ point: { x: 900, y: 900 }, hudBounds: HUD_BOUNDS, hudVisible: true, displaySize: DISPLAY });
  assert.deepEqual(result, { action: 'pass' });
});

test('click passes through when the HUD is hidden, even if the point is within its last known bounds', () => {
  const result = resolveClickArbitration({ point: { x: 200, y: 200 }, hudBounds: HUD_BOUNDS, hudVisible: false, displaySize: DISPLAY });
  assert.deepEqual(result, { action: 'pass' });
});

test('click inside HUD bounds resolves to move-clear on a large display', () => {
  const result = resolveClickArbitration({ point: { x: 200, y: 200 }, hudBounds: HUD_BOUNDS, hudVisible: true, displaySize: DISPLAY });
  assert.equal(result.action, 'move-clear');
  assert.equal(pointInBounds({ x: 200, y: 200 }, result.clearedBounds), false);
});

test('a point still covered by the HUD parked at the origin gets cleared via the opposite corner', () => {
  // (150, 150) is inside HUD_BOUNDS, and also inside a same-size HUD parked at
  // (0, 0) — so the (0,0) placement alone can't clear it; the opposite-corner
  // placement must be tried instead.
  const point = { x: 150, y: 150 };
  assert.equal(pointInBounds(point, { ...HUD_BOUNDS, x: 0, y: 0 }), true, 'test setup: point must still collide at (0,0)');
  const result = resolveClickArbitration({ point, hudBounds: HUD_BOUNDS, hudVisible: true, displaySize: DISPLAY });
  assert.equal(result.action, 'move-clear');
  assert.equal(pointInBounds(point, result.clearedBounds), false);
});

test('an unclearable collision (HUD as large as the display) fails loudly instead of clicking blind', () => {
  const hugeHud = { x: 0, y: 0, width: 1920, height: 1080 };
  const result = resolveClickArbitration({ point: { x: 500, y: 500 }, hudBounds: hugeHud, hudVisible: true, displaySize: DISPLAY });
  assert.deepEqual(result, { action: 'fail', reason: 'chat_hud_collision_unclearable' });
});

test('missing bounds/displaySize never crashes and defaults to pass', () => {
  assert.deepEqual(resolveClickArbitration({ point: { x: 1, y: 1 }, hudBounds: null, hudVisible: true, displaySize: DISPLAY }), { action: 'pass' });
});

test('capture exclusion is a no-op when the HUD is hidden', () => {
  assert.deepEqual(resolveCaptureExclusion({ hudVisible: false, contentProtectionVerified: true }), { action: 'none' });
});

test('capture exclusion prefers content protection only where verified', () => {
  assert.deepEqual(resolveCaptureExclusion({ hudVisible: true, contentProtectionVerified: true }), { action: 'content-protection' });
  assert.deepEqual(resolveCaptureExclusion({ hudVisible: true, contentProtectionVerified: false }), { action: 'hide-restore' });
});
