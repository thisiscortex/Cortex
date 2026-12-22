'use strict';

const http = require('node:http');

function acceptableStatus(statusCode) {
  return Number.isInteger(statusCode) && statusCode >= 200 && statusCode < 400;
}

function waitForServer(url, timeoutMs = 30_000, {
  get = http.get,
  now = Date.now,
  schedule = setTimeout,
  retryMs = 400,
} = {}) {
  const deadline = now() + timeoutMs;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      callback(value);
    };
    const retry = () => {
      if (now() > deadline) {
        finish(reject, new Error('Server did not become healthy in time'));
        return;
      }
      schedule(attempt, retryMs);
    };
    const attempt = () => {
      if (settled) return;
      let request;
      let attemptFinished = false;
      const retryAttempt = () => {
        if (attemptFinished) return;
        attemptFinished = true;
        retry();
      };
      try {
        request = get(url, (response) => {
          if (attemptFinished) return;
          attemptFinished = true;
          const statusCode = response.statusCode;
          response.destroy?.();
          if (acceptableStatus(statusCode)) finish(resolve);
          else retry();
        });
      } catch {
        retryAttempt();
        return;
      }
      request.on?.('error', retryAttempt);
    };
    attempt();
  });
}

module.exports = { acceptableStatus, waitForServer };
