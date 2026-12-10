'use strict';
const { exceptionEvent } = require('./policy');

function installConsoleErrorBoundary(report, target = console) {
  const original = target.error;
  let reporting = false;
  function error(...args) {
    if (!reporting) {
      reporting = true;
      try {
        const caller = new Error();
        const projected = exceptionEvent(caller);
        const appCaller = projected.exception?.values?.some(value => value.stacktrace.frames.some(frame =>
          !frame.filename.includes('/observability/') && !frame.filename.includes('/instrumentation')));
        // Only observe Cortex's handled failure logging. Never ingest log text,
        // string arguments, request bodies or a third-party page's console.
        if (appCaller) report(args.find(value => value instanceof Error) || caller);
      } catch { /* Logging retains its original behavior. */ }
      finally { reporting = false; }
    }
    return Reflect.apply(original, this, args);
  }
  target.error = error;
  return () => { if (target.error === error) target.error = original; };
}

function installIpcErrorBoundary(ipcMain, report) {
  const original = ipcMain.handle;
  function handle(channel, listener) {
    return Reflect.apply(original, this, [channel, async function (event, ...args) {
      try {
        const result = await Reflect.apply(listener, this, [event, ...args]);
        if (result && typeof result === 'object') {
          const failed = Object.getOwnPropertyDescriptor(result, 'ok')?.value === false;
          const failure = Object.getOwnPropertyDescriptor(result, 'error')?.value;
          if (failed || failure) report(undefined, { operation: 'ipc', channel, category: 'operational' });
        }
        return result;
      } catch (error) {
        report(error, { operation: 'ipc', channel });
        throw error;
      }
    }]);
  }
  ipcMain.handle = handle;
  return () => { if (ipcMain.handle === handle) ipcMain.handle = original; };
}
module.exports = { installConsoleErrorBoundary, installIpcErrorBoundary };
