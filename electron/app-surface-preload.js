'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cortexAppHost', {
  dialogs: {
    pickDirectory: (options) => ipcRenderer.invoke('appstore-app:pick-directory', options),
  },
  surfaces: {
    open: (surface) => ipcRenderer.invoke('appstore-app:open-bound-surface', { surface }),
  },
});
