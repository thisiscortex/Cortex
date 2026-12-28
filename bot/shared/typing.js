'use strict';

// Shows "typing…" in the chat while a turn is being worked on. WhatsApp drops
// the state after about 25 seconds, so it is renewed until the turn ends.
function createTypingIndicator(chat, { renewMs = 20000 } = {}) {
  let timer = null;
  const call = (method) => {
    // The indicator is cosmetic: it must never fail a turn.
    try { Promise.resolve(chat?.[method]?.()).catch(() => {}); } catch { /* ignore */ }
  };
  return {
    start() {
      if (timer) return;
      call('sendStateTyping');
      timer = setInterval(() => call('sendStateTyping'), renewMs);
      timer.unref?.();
    },
    stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
      call('clearState');
    },
  };
}

module.exports = { createTypingIndicator };
