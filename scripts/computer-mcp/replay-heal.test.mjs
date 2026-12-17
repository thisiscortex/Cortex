import assert from 'node:assert/strict';
import test from 'node:test';

import { describeReplayFailure, formatReplayFailure, parseReplayFailure } from './replay-heal.mjs';

test('failure carries step, reason and remaining count', () => {
  const { message, payload } = describeReplayFailure({
    slug: 'fill-form',
    stepLabel: 'step 3/7',
    stepIndex: 2,
    stepCount: 7,
    reason: 'window not found',
    failedStep: { tool: 'click', x: 10, y: 20 },
  });
  assert.match(message, /fill-form/);
  assert.match(message, /step 3\/7/);
  assert.match(message, /window not found/);
  assert.deepEqual(payload, {
    replay: 'fill-form',
    failedStep: 2,
    stepCount: 7,
    remainingSteps: 4,
    reason: 'window not found',
    step: { tool: 'click', x: 10, y: 20 },
    resumeHint: 'retry with fromStep=3',
  });
});

test('payload survives a format and parse round trip', () => {
  const described = describeReplayFailure({
    slug: 's',
    stepLabel: 'step 1/1',
    stepIndex: 0,
    stepCount: 1,
    reason: 'boom',
    failedStep: null,
  });
  const text = formatReplayFailure(described);
  assert.ok(text.startsWith(described.message));
  assert.deepEqual(parseReplayFailure(text), described.payload);
});

test('plain text without payload parses to null', () => {
  assert.equal(parseReplayFailure('Replay of "s" failed at step 1/1: boom.'), null);
  assert.equal(parseReplayFailure(null), null);
  assert.equal(parseReplayFailure('x\nreplay-failure:not-json'), null);
});

test('missing counts degrade to safe defaults', () => {
  const { payload } = describeReplayFailure({ slug: 's', stepLabel: 'step ?', reason: 'boom' });
  assert.equal(payload.remainingSteps, 0);
  assert.equal(payload.resumeHint, 'retry with fromStep=1');
});
