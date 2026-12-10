'use strict';

// Observe Node's rejection emission without adding an unhandledRejection
// listener (which would suppress Node's default throw/exit behavior).
function installErrorObserver(report, target = process) {
  const originalEmit = target.emit;
  const seen = new WeakSet();
  function capture(error) {
    if (error && typeof error === 'object') {
      if (seen.has(error)) return;
      seen.add(error);
    }
    try { report(error); } catch { /* Never turn reporting into another exception. */ }
  }
  function emit(event, ...args) {
    if (event === 'unhandledRejection') capture(args[0]);
    return Reflect.apply(originalEmit, this, [event, ...args]);
  }
  target.emit = emit;
  target.on('uncaughtExceptionMonitor', capture);
  return () => {
    target.removeListener('uncaughtExceptionMonitor', capture);
    if (target.emit === emit) target.emit = originalEmit;
  };
}
module.exports = { installErrorObserver };
