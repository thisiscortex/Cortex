'use strict';

// The connector is account-wide, so another ChatGPT chat can call it. A command
// runs only if this call's own datachannel announced the same tool and
// arguments, and each announcement is good for one command.
const { isDeepStrictEqual } = require('util');

function createCallGate({ waitMs = 2000, ttlMs = 30_000, now = Date.now } = {}) {
  let link = null;
  let announced = [];
  let waiting = [];

  function take(name, args) {
    announced = announced.filter((item) => now() - item.at < ttlMs);
    const index = announced.findIndex((item) => item.name === name && isDeepStrictEqual(item.args, args));
    if (index < 0) return false;
    announced.splice(index, 1);
    return true;
  }

  return {
    open(linkId) { this.close(); link = linkId; },
    close() {
      link = null;
      announced = [];
      waiting.splice(0).forEach((waiter) => waiter.finish(false));
    },
    /** `path` is what the model called: /<connector>/<link id>/<tool>. */
    announce({ path, args }) {
      const [linkId, name] = String(path).split('/').slice(-2);
      if (!link || linkId !== link) return;
      const waiter = waiting.find((item) => item.name === name && isDeepStrictEqual(item.args, args));
      if (waiter) waiter.finish(true);
      else announced.push({ name, args, at: now() });
    },
    /** The command can arrive just before its announcement, so wait briefly. */
    authorize(name, args) {
      if (!link) return Promise.resolve(false);
      if (take(name, args)) return Promise.resolve(true);
      return new Promise((resolve) => {
        const waiter = { name, args };
        const timer = setTimeout(() => waiter.finish(false), waitMs);
        waiter.finish = (ok) => {
          clearTimeout(timer);
          waiting = waiting.filter((item) => item !== waiter);
          resolve(ok);
        };
        waiting.push(waiter);
      });
    },
  };
}

module.exports = { createCallGate };
