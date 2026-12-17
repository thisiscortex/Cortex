import assert from 'node:assert/strict';
import test from 'node:test';

import { SCREEN_LOOP_RULES } from './loop-rules.mjs';

test('loop rules batch actions with one capture', () => {
  assert.match(SCREEN_LOOP_RULES, /batch/i);
  assert.match(SCREEN_LOOP_RULES, /one capture|single.*capture/i);
});

test('loop rules forbid re-capture without action', () => {
  assert.match(SCREEN_LOOP_RULES, /without an intervening action/i);
  assert.match(SCREEN_LOOP_RULES, /unchanged/i);
});

test('loop rules stop on visible effect', () => {
  assert.match(SCREEN_LOOP_RULES, /stop/i);
  assert.match(SCREEN_LOOP_RULES, /visible/i);
});
