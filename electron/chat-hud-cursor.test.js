'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { screenPointToWindowLocal, createCursorChangeTracker } = require('./chat-hud-cursor');

const BOUNDS = { x: 100, y: 200, width: 400, height: 300 };

test('screenPointToWindowLocal converts an in-bounds point at zoom 1', () => {
  assert.deepEqual(screenPointToWindowLocal({ x: 150, y: 250 }, BOUNDS, 1), { x: 50, y: 50 });
});

test('screenPointToWindowLocal accounts for zoom factor', () => {
  assert.deepEqual(screenPointToWindowLocal({ x: 150, y: 250 }, BOUNDS, 2), { x: 25, y: 25 });
});

test('screenPointToWindowLocal returns null outside window bounds', () => {
  assert.equal(screenPointToWindowLocal({ x: 10, y: 10 }, BOUNDS, 1), null);
  assert.equal(screenPointToWindowLocal({ x: 501, y: 250 }, BOUNDS, 1), null);
});

test('screenPointToWindowLocal returns null on missing inputs', () => {
  assert.equal(screenPointToWindowLocal(null, BOUNDS), null);
  assert.equal(screenPointToWindowLocal({ x: 1, y: 1 }, null), null);
});

test('createCursorChangeTracker forwards only changed points', () => {
  const seen = [];
  const tracker = createCursorChangeTracker((p) => seen.push(p));
  tracker.poll({ x: 150, y: 250 }, BOUNDS, 1);
  tracker.poll({ x: 150, y: 250 }, BOUNDS, 1); // unchanged, must not forward again
  tracker.poll({ x: 151, y: 250 }, BOUNDS, 1);
  tracker.poll({ x: 5, y: 5 }, BOUNDS, 1); // leaves bounds -> null
  tracker.poll({ x: 5, y: 5 }, BOUNDS, 1); // still outside, must not forward again
  tracker.poll({ x: 150, y: 250 }, BOUNDS, 1); // re-enters
  assert.deepEqual(seen, [
    { x: 50, y: 50 },
    { x: 51, y: 50 },
    null,
    { x: 50, y: 50 },
  ]);
});

test('createCursorChangeTracker.reset forces the next poll to forward', () => {
  const seen = [];
  const tracker = createCursorChangeTracker((p) => seen.push(p));
  tracker.poll({ x: 150, y: 250 }, BOUNDS, 1);
  tracker.reset();
  tracker.poll({ x: 150, y: 250 }, BOUNDS, 1);
  assert.deepEqual(seen, [{ x: 50, y: 50 }, { x: 50, y: 50 }]);
});
