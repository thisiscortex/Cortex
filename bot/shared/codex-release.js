const crypto = require('crypto');

// Codex lets one process write a thread. When Cortex keeps a company or contact
// session warm because someone opened it, `codex exec resume` fails with this.
const WRITER_CONFLICT = /already has an active writer/i;

function isCodexWriterConflict(stderr) {
  return WRITER_CONFLICT.test(String(stderr || ''));
}

/**
 * Asks the host to close its warm copy of `threadId`. The host yields only a
 * thread that is idle (no background terminals or running operation), so a
 * session someone is actively using is never cut off. Resolves false when
 * there is no host channel, it refused, or it did not answer in time.
 */
function requestCodexThreadRelease(threadId, timeoutMs = 12_000) {
  if (typeof process.send !== 'function' || !process.connected || !threadId) return Promise.resolve(false);
  const requestId = crypto.randomUUID();
  return new Promise((resolve) => {
    const done = (ok) => {
      clearTimeout(timer);
      process.off('message', onMessage);
      resolve(ok);
    };
    const onMessage = (message) => {
      if (message?.type === 'messenger-codex-release-result' && message.requestId === requestId) done(message.ok === true);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    process.on('message', onMessage);
    process.send({ type: 'messenger-codex-release', requestId, threadId }, (error) => { if (error) done(false); });
  });
}

module.exports = { isCodexWriterConflict, requestCodexThreadRelease };
