// @ts-expect-error bun:test is provided by the runner, not by the project types.
import { expect, test } from 'bun:test';
import { answerDive, requestDive } from './dive-menu';

test('a composer that can call answers; otherwise a new session is opened and takes it up once', () => {
  let opened = 0;
  let calls = 0;
  const release = answerDive(() => { calls += 1; return true; });
  requestDive(() => { opened += 1; });
  expect([opened, calls]).toEqual([0, 1]);
  release();

  requestDive(() => { opened += 1; });
  expect(opened).toBe(1);
  answerDive(() => false)();
  answerDive(() => { calls += 1; return true; })();
  answerDive(() => { calls += 1; return true; })();
  expect(calls).toBe(2);
});
