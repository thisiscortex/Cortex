'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { installErrorObserver } = require('../../electron/observability/error-observer');
test('error observer preserves return values, listener count and deduplicates error objects', () => {
  const target = new EventEmitter(); const errors = []; const restore = installErrorObserver(error => errors.push(error), target);
  const error = new Error('test');
  assert.equal(target.listenerCount('unhandledRejection'), 0);
  assert.equal(target.emit('unhandledRejection', error), false);
  assert.equal(target.emit('uncaughtExceptionMonitor', error), true);
  assert.equal(errors.length, 1); restore(); assert.equal(target.listenerCount('uncaughtExceptionMonitor'), 0);
});
test('unhandled rejection still exits Node; existing rejection handlers still own their behavior', () => {
  const module = JSON.stringify(require.resolve('../../electron/observability/error-observer'));
  for (const handled of [false, true]) {
    const prefix = handled ? "process.on('unhandledRejection',()=>{});" : '';
    const baseline = spawnSync(process.execPath, ['-e', `${prefix}Promise.reject(new Error('synthetic'));`]);
    const observed = spawnSync(process.execPath, ['-e', `${prefix}require(${module}).installErrorObserver(()=>{});Promise.reject(new Error('synthetic'));`]);
    assert.equal(observed.status, baseline.status); assert.equal(observed.status, handled ? 0 : 1);
  }
});
