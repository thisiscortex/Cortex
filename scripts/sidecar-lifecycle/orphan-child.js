// Fixture for layer 1. Arms the real guard and stays alive until orphaned, so
// the verifier can kill its parent and watch this exit on its own.
const { guardAgainstOrphaning } = require(require('path').join(process.env.CORTEX_MESSENGER_SOURCE_ROOT || require('path').resolve(__dirname, '../../..', 'cortex-messenger-runtime'), 'bot/shared/orphan-guard'));

guardAgainstOrphaning({
  onOrphaned: () => process.exit(7),
  // Short poll so the ppid backstop is observable inside a test.
  pollMs: Number(process.env.ORPHAN_POLL_MS || 300),
});

// Keep the event loop alive the way a connected sidecar would.
setInterval(() => {}, 1000);
if (process.env.ANNOUNCE_READY === '1') console.log('ready');
