'use strict';

const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('cortexReporting', {
  status: () => ipcRenderer.invoke('observability:status'),
  submit: event => ipcRenderer.invoke('observability:event', event),
});

// Deliberately tiny: the pet renderer can announce readiness, switch native
// click-through while the pointer overlaps it, move only its own window for a
// press-drag gesture, request workspace recovery, and receive display-only
// state. It receives none of the workspace preload's broader capabilities.
contextBridge.exposeInMainWorld('cortexPet', {
  ready: () => ipcRenderer.invoke('desktop-pet:ready'),
  setIgnoreMouse: (ignore) => ipcRenderer.invoke('desktop-pet:set-ignore-mouse', !!ignore),
  beginDrag: () => ipcRenderer.invoke('desktop-pet:begin-drag'),
  endDrag: () => ipcRenderer.invoke('desktop-pet:end-drag'),
  openMainWindow: () => ipcRenderer.invoke('desktop-pet:open-main-window'),
  onState: (listener) => {
    const handler = (_event, state) => listener(state);
    ipcRenderer.on('desktop-pet:state', handler);
    return () => ipcRenderer.removeListener('desktop-pet:state', handler);
  },
  onCursor: (listener) => {
    const handler = (_event, point) => listener(point);
    ipcRenderer.on('desktop-pet:cursor', handler);
    return () => ipcRenderer.removeListener('desktop-pet:cursor', handler);
  },
});
