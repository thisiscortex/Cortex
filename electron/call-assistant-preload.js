'use strict';

// The Call Assistant window gets only what its setup screen calls.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('claudeSessions', {
  permissionFlow: {
    ensure: (target) => ipcRenderer.invoke('permission-flow:ensure', target),
    status: () => ipcRenderer.invoke('permission-flow:status'),
  },
  ensureMicrophone: () => ipcRenderer.invoke('ensure-microphone'),
  localConciergeUiProbe: (action, step, phone) => ipcRenderer.invoke('local-concierge:ui-probe', action, step, phone),
});
