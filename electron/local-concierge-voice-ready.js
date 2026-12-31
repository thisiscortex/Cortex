'use strict';

// The renderer says when the AI voice of one campaign is connected; the dial
// waits for that. A signal that arrives before the wait is remembered.

function createVoiceReadyGate() {
  const ready = new Set();
  const waiters = new Map();
  return Object.freeze({
    signal(campaignId) {
      if (typeof campaignId !== 'string' || !campaignId || campaignId.length > 128) return false;
      const waiter = waiters.get(campaignId);
      if (waiter) waiter(true);
      else if (ready.size < 16) ready.add(campaignId);
      return true;
    },
    wait(campaignId, { timeoutMs, signal } = {}) {
      if (ready.delete(campaignId)) return Promise.resolve(true);
      return new Promise((resolve) => {
        const finish = (value) => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          waiters.delete(campaignId);
          resolve(value);
        };
        const abort = () => finish(false);
        const timer = setTimeout(() => finish(false), timeoutMs);
        signal?.addEventListener('abort', abort, { once: true });
        waiters.set(campaignId, finish);
        if (signal?.aborted) abort();
      });
    },
  });
}

module.exports = { createVoiceReadyGate };
