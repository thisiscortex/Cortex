'use strict';
// Written once by Cortex Builder; part of this project and yours to change.
// window.miniAppCli is the transport of @cortex/miniapp-cli-sdk/browser: the page
// can send a prompt, read status, follow events and cancel. Nothing else of Node
// or of this computer is exposed.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('miniAppCli', Object.freeze({
  async request(method, params, options) {
    const onEvent = typeof options?.onEvent === 'function' ? options.onEvent : null;
    const listener = (_event, value) => onEvent(value);
    if (method === 'run' && onEvent) ipcRenderer.on('miniapp-cli:event', listener);
    try {
      const reply = await ipcRenderer.invoke('miniapp-cli:request', { method, params });
      if (reply.ok) return reply.result;
      // A plain object: its code and status survive the context bridge.
      throw reply.error;
    } finally {
      ipcRenderer.removeListener('miniapp-cli:event', listener);
    }
  },
}));
