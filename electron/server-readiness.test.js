'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { acceptableStatus, waitForServer } = require('./server-readiness');

function response(statusCode) {
  return { statusCode, destroy() {} };
}

test('server readiness accepts only successful or redirect responses', () => {
  assert.equal(acceptableStatus(200), true);
  assert.equal(acceptableStatus(302), true);
  assert.equal(acceptableStatus(404), false);
  assert.equal(acceptableStatus(500), false);
});

test('server readiness retries an HTTP failure instead of exposing its page', async () => {
  const statuses = [500, 200];
  let attempts = 0;
  await waitForServer('http://127.0.0.1:3000', 1_000, {
    get: (_url, callback) => {
      const request = new EventEmitter();
      attempts += 1;
      queueMicrotask(() => callback(response(statuses.shift())));
      return request;
    },
    schedule: (callback) => queueMicrotask(callback),
  });
  assert.equal(attempts, 2);
});

test('server readiness reports a bounded health failure', async () => {
  let clock = 0;
  await assert.rejects(
    waitForServer('http://127.0.0.1:3000', 10, {
      get: (_url, callback) => {
        const request = new EventEmitter();
        queueMicrotask(() => callback(response(503)));
        return request;
      },
      now: () => (clock += 6),
      schedule: (callback) => queueMicrotask(callback),
    }),
    /did not become healthy/,
  );
});
