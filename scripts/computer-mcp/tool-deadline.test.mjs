import assert from 'node:assert/strict';
import test from 'node:test';

import { ToolDeadlineError, resolveDeadlineMs, withToolDeadline } from './tool-deadline.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('fast body resolves with its value', async () => {
  assert.equal(await withToolDeadline('click', () => 'ok', 1000), 'ok');
});

test('slow body rejects with a named timeout error', async () => {
  await assert.rejects(
    withToolDeadline('screenshot', () => sleep(5000), 20),
    (error) => {
      assert.ok(error instanceof ToolDeadlineError);
      assert.equal(error.toolName, 'screenshot');
      assert.equal(error.deadlineMs, 20);
      assert.match(error.message, /timed out after 20 ms/);
      return true;
    },
  );
});

test('body errors pass through untouched', async () => {
  const boom = new Error('backend exploded');
  await assert.rejects(withToolDeadline('click', () => Promise.reject(boom), 1000), (error) => error === boom);
});

test('late success after timeout does not resolve', async () => {
  let settled = 'pending';
  await withToolDeadline('type_text', () => sleep(60).then(() => 'late'), 10).then(
    () => { settled = 'resolved'; },
    () => { settled = 'rejected'; },
  );
  assert.equal(settled, 'rejected');
  await sleep(80);
});

test('resolveDeadlineMs prefers args, then env, then default', () => {
  assert.equal(resolveDeadlineMs({ timeoutMs: 5000 }, {}), 5000);
  assert.equal(resolveDeadlineMs({}, { envMs: 7000 }), 7000);
  assert.equal(resolveDeadlineMs({}, {}), 60_000);
  assert.equal(resolveDeadlineMs({ timeoutMs: -5 }, {}), 60_000);
});

test('resolveDeadlineMs clamps to the ceiling', () => {
  assert.equal(resolveDeadlineMs({ timeoutMs: 999_999_999 }, {}), 300_000);
  assert.equal(resolveDeadlineMs({}, { envMs: 999_999_999 }), 300_000);
});
