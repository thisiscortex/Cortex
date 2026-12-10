'use strict';

// Detached development children inherit the launcher's stdio. If the terminal
// (or the launcher-owned pipe) disappears first, Node reports the next write as
// an asynchronous EIO/EPIPE on stdout or stderr. Without an error listener,
// that otherwise harmless diagnostic failure becomes an uncaught exception.
// Console output is best-effort for the Electron main process, so consume these
// stream errors and let the native/UI diagnostics remain the source of truth.
const guardedStreams = new WeakSet();

function installProcessOutputErrorGuards({
  streams = [process.stdout, process.stderr],
} = {}) {
  for (const stream of streams) {
    if (!stream || typeof stream.on !== 'function' || guardedStreams.has(stream)) continue;
    stream.on('error', () => {});
    guardedStreams.add(stream);
  }
}

module.exports = { installProcessOutputErrorGuards };
