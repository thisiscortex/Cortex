'use strict';

// The bundled server is a child process; if it dies, every page fetch fails
// until something starts it again. Bounded so a server that cannot boot does
// not loop forever.
function createRespawnBudget({ max = 3, windowMs = 60_000, now = Date.now } = {}) {
  let starts = [];
  return function take() {
    const at = now();
    starts = starts.filter((time) => at - time < windowMs);
    if (starts.length >= max) return false;
    starts.push(at);
    return true;
  };
}

module.exports = { createRespawnBudget };
