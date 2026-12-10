'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  decideFirstLaunchRetry,
  decideRecovery,
  parsePort,
} = require('../scripts/tradingview-ensure.js');

test('TradingView recovery reuses an existing healthy debugging connection', () => {
  assert.equal(decideRecovery({ connected: true, running: true, installed: true }), 'reuse');
  assert.equal(decideRecovery({ connected: true, running: false, installed: false }), 'reuse');
});

test('TradingView recovery launches a closed app and restarts a disconnected running app', () => {
  assert.equal(decideRecovery({ connected: false, running: false, installed: true }), 'launch');
  assert.equal(decideRecovery({ connected: false, running: true, installed: true }), 'restart');
});

test('TradingView recovery reports an unavailable installation without attempting launch', () => {
  assert.equal(decideRecovery({ connected: false, running: false, installed: false }), 'unavailable');
  assert.equal(decideRecovery({ connected: false, running: true, installed: false }), 'unavailable');
});

test('TradingView recovery accepts only valid CDP ports', () => {
  assert.equal(parsePort('9333'), 9333);
  assert.equal(parsePort('0'), 9222);
  assert.equal(parsePort('not-a-port'), 9222);
  assert.equal(parsePort('70000'), 9222);
});

test('a newly installed app gets one bounded relaunch or restart when first launch drops CDP', () => {
  assert.equal(decideFirstLaunchRetry({ decision: 'launch', connected: true, running: true }), null);
  assert.equal(decideFirstLaunchRetry({ decision: 'restart', connected: false, running: true }), null);
  assert.equal(decideFirstLaunchRetry({ decision: 'launch', connected: false, running: false }), 'launch');
  assert.equal(decideFirstLaunchRetry({ decision: 'launch', connected: false, running: true }), 'restart');
});
