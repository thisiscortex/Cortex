'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createRespawnBudget } = require('./server-respawn');

test('restarts are bounded per window and recover later', () => {
  let time = 0;
  const take = createRespawnBudget({ max: 2, windowMs: 100, now: () => time });
  assert.deepEqual([take(), take(), take()], [true, true, false]);
  time = 100;
  assert.equal(take(), true);
});
