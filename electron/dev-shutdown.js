'use strict';

const DEV_SHUTDOWN_SIGNALS = Object.freeze(['SIGINT', 'SIGTERM']);

// Local Concierge's development controller can spend up to 60 seconds draining
// one already-authenticated native command, then bounds semantic Phone hangup
// and adapter disposal at 30 seconds each. Keep the launcher outside that full
// envelope, with room for Electron's existing bounded app-quit cleanup, so its
// last-resort group kill cannot pre-empt system-audio restoration.
const DEFAULT_ELECTRON_SHUTDOWN_GRACE_MS = 150_000;

/**
 * Install the all-runtime Local Concierge quit guard.
 *
 * Electron's `quit` event is too late to await native cleanup. This guard
 * pauses every normal quit at `before-quit`, coalesces repeated quit requests,
 * and resumes only after the Electron-owned host has closed. Other independent
 * before-quit owners can hold the same quit; whichever
 * finishes first simply requests quit again and the remaining guard still wins.
 */
function installElectronLocalConciergeBeforeQuit({
  app,
  getLocalConciergeHost,
  logger = console,
}) {
  if (!app
    || typeof app.on !== 'function'
    || typeof app.removeListener !== 'function'
    || typeof app.quit !== 'function') {
    throw new TypeError('Electron application lifecycle is invalid.');
  }
  if (typeof getLocalConciergeHost !== 'function') {
    throw new TypeError('Electron Local Concierge host resolver is invalid.');
  }

  let closePromise = null;
  let closeComplete = false;
  let resumeAttached = false;

  function close() {
    if (closeComplete) return Promise.resolve();
    if (closePromise) return closePromise;
    closePromise = (async () => {
      const host = getLocalConciergeHost();
      if (host !== null && host !== undefined) {
        if (typeof host.close !== 'function') {
          throw new TypeError('The Local Concierge host does not expose close().');
        }
        await host.close();
      }
      closeComplete = true;
    })().catch((error) => {
      // Preserve a retry edge for a later explicit quit. An unresolved native
      // cleanup must never be converted into permission to exit normally.
      closePromise = null;
      throw error;
    });
    return closePromise;
  }

  const beforeQuit = (event) => {
    if (closeComplete) return;
    event.preventDefault();
    if (resumeAttached) return;
    resumeAttached = true;
    void close().then(() => {
      app.quit();
    }).catch((error) => {
      resumeAttached = false;
      logger.error?.('[electron] Local Concierge cleanup failed before quit.', error);
    });
  };

  app.on('before-quit', beforeQuit);
  return Object.freeze({
    close,
    dispose() {
      app.removeListener('before-quit', beforeQuit);
    },
    get closed() {
      return closeComplete;
    },
  });
}

function childIsRunning(child) {
  return Boolean(
    child
    && Number.isSafeInteger(child.pid)
    && child.pid > 0
    && child.exitCode === null
    && child.signalCode === null,
  );
}

function waitForChildExit(child, timeoutMs) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
    throw new TypeError('Electron shutdown grace must be a positive integer.');
  }
  if (!childIsRunning(child)) return Promise.resolve(true);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (exited) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.removeListener('exit', onExit);
      resolve(exited);
    };
    const onExit = () => finish(true);
    const timer = setTimeout(() => finish(!childIsRunning(child)), timeoutMs);
    child.once('exit', onExit);

    // Cover the small race where the child exits between the first status
    // check and listener registration.
    if (!childIsRunning(child)) finish(true);
  });
}

/**
 * Install Electron-main-only development signal handling.
 *
 * `host.close()` is the existing trusted lifecycle boundary: it closes the
 * fixed loopback listener and awaits controller disposal, which makes one
 * semantic cleanup/hangup attempt and restores the adapter-owned audio route.
 * No host request, dial, or reconciliation command is issued here.
 */
function installElectronMainDevSignalShutdown({
  enabled,
  signalSource,
  app,
  getLocalConciergeHost,
  logger = console,
}) {
  if (!signalSource || typeof signalSource.on !== 'function' || typeof signalSource.removeListener !== 'function') {
    throw new TypeError('Electron development signal source is invalid.');
  }
  if (!app || typeof app.quit !== 'function') {
    throw new TypeError('Electron development app lifecycle is invalid.');
  }
  if (typeof getLocalConciergeHost !== 'function') {
    throw new TypeError('Electron development Local Concierge host resolver is invalid.');
  }

  let shutdownPromise = null;
  const handlers = new Map();

  function shutdown(signal = 'SIGTERM') {
    if (shutdownPromise) return shutdownPromise;
    const safeSignal = DEV_SHUTDOWN_SIGNALS.includes(signal) ? signal : 'SIGTERM';
    shutdownPromise = (async () => {
      try {
        const host = getLocalConciergeHost();
        if (host !== null && host !== undefined) {
          if (typeof host.close !== 'function') {
            throw new TypeError('The Local Concierge host does not expose close().');
          }
          await host.close();
        }
      } catch (error) {
        // The host/controller cleanup path is already bounded and fail-closed.
        // Do not issue a second cleanup or native command from the signal
        // handler. Electron's normal quit path may call the idempotent close()
        // again, but it cannot dial or reconcile an operation.
        logger.error?.(`[electron] Local Concierge cleanup failed during ${safeSignal}.`, error);
      }
      app.quit();
    })();
    return shutdownPromise;
  }

  if (enabled) {
    for (const signal of DEV_SHUTDOWN_SIGNALS) {
      const handler = () => { void shutdown(signal); };
      handlers.set(signal, handler);
      signalSource.on(signal, handler);
    }
  }

  return Object.freeze({
    shutdown,
    dispose() {
      for (const [signal, handler] of handlers) signalSource.removeListener(signal, handler);
      handlers.clear();
    },
    get shuttingDown() {
      return shutdownPromise !== null;
    },
  });
}

/**
 * Coordinate the parent development launcher shutdown. Electron main receives
 * a signal at its positive PID first. Next and any timed-out Electron process
 * group are stopped only after the graceful wait completes.
 */
function createElectronDevLauncherShutdown({
  getElectronProcess,
  getNextProcess,
  signalElectronMain,
  killGroup,
  exit,
  logger = console,
  electronGraceMs = DEFAULT_ELECTRON_SHUTDOWN_GRACE_MS,
  waitForExit = waitForChildExit,
}) {
  if (typeof getElectronProcess !== 'function' || typeof getNextProcess !== 'function') {
    throw new TypeError('Electron development child resolvers are invalid.');
  }
  if (typeof signalElectronMain !== 'function' || typeof killGroup !== 'function' || typeof exit !== 'function') {
    throw new TypeError('Electron development shutdown operations are invalid.');
  }
  if (typeof waitForExit !== 'function') {
    throw new TypeError('Electron development exit waiter is invalid.');
  }
  if (!Number.isSafeInteger(electronGraceMs) || electronGraceMs < 1) {
    throw new TypeError('Electron shutdown grace must be a positive integer.');
  }

  let shutdownPromise = null;

  function shutdown(exitCode = 0) {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      logger.log?.('\n[electron:dev] shutting down gracefully…');
      const electron = getElectronProcess();
      let electronExited = !childIsRunning(electron);

      if (!electronExited) {
        try {
          // Positive PID only: never signal Electron's detached renderer/helper
          // process group until main has had the full cleanup window.
          signalElectronMain(electron);
        } catch (error) {
          if (error?.code !== 'ESRCH') {
            logger.error?.('[electron:dev] could not signal Electron main for graceful shutdown.', error);
          }
        }
        electronExited = await waitForExit(electron, electronGraceMs);
      }

      if (electron) {
        if (!electronExited) {
          logger.error?.(`[electron:dev] Electron main did not exit within ${electronGraceMs} ms; forcing its process group down.`);
        }
        // Once main has exited, Local Concierge close/dispose has completed.
        // It is now safe to reap any detached renderer/helper remnants. On a
        // timeout this is the bounded last resort instead.
        try { killGroup(electron); } catch { /* best-effort final cleanup */ }
      }

      // Keep Next alive while Electron main closes its private native host and
      // restores the system route. It is safe to stop only after the wait.
      const next = getNextProcess();
      if (next) {
        try { killGroup(next); } catch { /* best-effort final cleanup */ }
      }
      exit(Number.isInteger(exitCode) ? exitCode : 0);
    })();
    return shutdownPromise;
  }

  return Object.freeze({
    shutdown,
    get shuttingDown() {
      return shutdownPromise !== null;
    },
  });
}

module.exports = {
  DEFAULT_ELECTRON_SHUTDOWN_GRACE_MS,
  childIsRunning,
  waitForChildExit,
  installElectronLocalConciergeBeforeQuit,
  installElectronMainDevSignalShutdown,
  createElectronDevLauncherShutdown,
};
