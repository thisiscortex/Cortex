/**
 * Keep one Cortex process responsible for the Electron user-data profile and
 * its loopback bridges. Without this guard, a later Electron window can use a
 * different native browser controller from the one Next discovers on port
 * 3221, leaving the new window's browser dock blank.
 */
function claimSingleInstance(app) {
  const isPrimary = app.requestSingleInstanceLock();
  if (!isPrimary) app.exit(0);
  return isPrimary;
}

function installSecondInstanceFocusHandler(app, restoreWorkspace, reportError = console.error, handleArguments = null) {
  app.on('second-instance', (_event, argv = []) => {
    void Promise.resolve()
      .then(async () => {
        if (handleArguments && await handleArguments(argv)) return;
        await restoreWorkspace();
      })
      .catch((error) => reportError('Failed to focus the existing Cortex window:', error));
  });
}

module.exports = {
  claimSingleInstance,
  installSecondInstanceFocusHandler,
};
