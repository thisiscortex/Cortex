'use strict';
const { sanitizeEvent, exceptionEvent } = require('./policy');

function createPreloadObservability(ipcRenderer) {
  const submit = event => ipcRenderer.invoke('observability:event', sanitizeEvent(event, { runtime: 'preload' })).catch(() => false);
  window.addEventListener('error', event => { void submit(exceptionEvent(event.error, { runtime: 'preload' })); });
  window.addEventListener('unhandledrejection', event => { void submit(exceptionEvent(event.reason, { runtime: 'preload' })); });
  return {
    status: () => ipcRenderer.invoke('observability:status'),
    setEnabled: enabled => ipcRenderer.invoke('observability:set-enabled', enabled),
    submit: event => ipcRenderer.invoke('observability:event', sanitizeEvent(event, { runtime: 'renderer' })).catch(() => false),
  };
}
module.exports = { createPreloadObservability };
