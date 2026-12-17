import test from 'node:test';
import assert from 'node:assert/strict';
import { nextCaptureDecision } from './screen-memory-scheduler.mjs';

test('first ever signal captures (initial)', () => {
  assert.deepEqual(
    nextCaptureDecision({ now: 1000, lastCaptureAt: null }).capture,
    true,
  );
});

test('focus change captures after the minimum gap', () => {
  const d = nextCaptureDecision({ now: 5000, lastCaptureAt: 1000, focusChanged: true });
  assert.deepEqual(d, { capture: true, reason: 'focus-change' });
});

test('minimum gap suppresses even a focus change', () => {
  const d = nextCaptureDecision({ now: 2500, lastCaptureAt: 1000, focusChanged: true });
  assert.deepEqual(d, { capture: false, reason: 'min-gap' });
});

test('pixel change captures, quiet screen skips', () => {
  assert.equal(nextCaptureDecision({ now: 5000, lastCaptureAt: 1000, pixelsChanged: true }).reason, 'screen-change');
  assert.deepEqual(
    nextCaptureDecision({ now: 5000, lastCaptureAt: 1000 }),
    { capture: false, reason: 'quiet' },
  );
});

test('idle heartbeat fires even with no changes', () => {
  const d = nextCaptureDecision({ now: 60_000, lastCaptureAt: 1000 });
  assert.deepEqual(d, { capture: true, reason: 'idle-heartbeat' });
});
