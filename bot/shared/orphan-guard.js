const { ts } = require('./state');

/**
 * Stop a sidecar that has outlived the app that started it.
 *
 * Messenger sidecars are spawned `detached`, in their own process group, so a
 * crashing Next server cannot strand the Chromium or MTProto child that holds
 * the messenger login. The cost of that isolation is that nothing on the parent
 * side can clean up after a SIGKILL — no handler runs — and the sidecar is
 * re-parented to PID 1 and keeps answering messages as the user's own account,
 * invisible to an app that no longer knows it exists.
 *
 * Two independent checks, because the parent cannot be relied on to cooperate:
 *
 *  - the IPC channel closes the moment the parent dies, whatever killed it.
 *    Immediate, and the only one of the two that works on Windows.
 *  - POSIX re-parents an orphan to PID 1. This is the backstop for a channel
 *    that never reports a disconnect.
 *
 * Both are armed only when the manager actually gave us an IPC channel. A
 * sidecar launched by hand (start-bot.command) has no parent to outlive in this
 * sense, and must not shut itself down because a shell exited.
 */
function guardAgainstOrphaning({ onOrphaned, pollMs = 10_000 }) {
  // No channel means we were not started by the manager. Leave a manual run be.
  if (typeof process.send !== 'function') return () => {};

  let fired = false;
  const trigger = (reason) => {
    if (fired) return;
    fired = true;
    console.error(`[${ts()}] 🧹 ${reason}; shutting down so this sidecar cannot keep replying unattended.`);
    onOrphaned(reason);
  };

  const onDisconnect = () => trigger('The app closed the control channel');
  process.on('disconnect', onDisconnect);

  let timer = null;
  if (process.platform !== 'win32') {
    timer = setInterval(() => {
      // process.ppid is read live, so it becomes 1 as soon as we are orphaned.
      if (process.ppid === 1) trigger('The app process is gone');
    }, pollMs);
    // Never hold the event loop open on this alone.
    timer.unref();
  }

  return () => {
    process.off('disconnect', onDisconnect);
    if (timer) clearInterval(timer);
  };
}

module.exports = { guardAgainstOrphaning };
