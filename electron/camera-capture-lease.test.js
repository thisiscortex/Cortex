'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createCameraCaptureLease } = require('./camera-capture-lease');

test('a lease allows only the renderer that took it, until it ends or expires', () => {
  let clock = 1000;
  const lease = createCameraCaptureLease({ now: () => clock });
  assert.equal(lease.allows({ id: 7 }), false);

  lease.begin(7, 5000);
  assert.equal(lease.allows({ id: 7 }), true);
  assert.equal(lease.allows({ id: 8 }), false);
  assert.equal(lease.allows(null), false);

  clock += 4999;
  assert.equal(lease.allows({ id: 7 }), true);
  clock += 1;
  assert.equal(lease.allows({ id: 7 }), false);

  lease.begin(7);
  lease.end(7);
  assert.equal(lease.allows({ id: 7 }), false);
});

test('ttl is bounded and ids are validated', () => {
  let clock = 0;
  const lease = createCameraCaptureLease({ now: () => clock });
  lease.begin(1, 10 * 60 * 60 * 1000);
  clock += 300_001;
  assert.equal(lease.allows({ id: 1 }), false);
  assert.throws(() => lease.begin('1'), TypeError);
});
