'use strict';

function createOperationQueue() {
  let tail = Promise.resolve();
  return function enqueue(operation) {
    if (typeof operation !== 'function') return Promise.reject(new TypeError('operation must be a function'));
    const run = tail.then(() => operation());
    tail = run.catch(() => undefined);
    return run;
  };
}

module.exports = { createOperationQueue };
