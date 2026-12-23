const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('permissionFlow', {
  getState: () => ipcRenderer.invoke('permission-flow:get-state'),
  onState(callback) {
    ipcRenderer.on('permission-flow:state', (_event, payload) => callback(payload));
  },
  allow: (target) => ipcRenderer.invoke('permission-flow:allow', target),
  back: () => ipcRenderer.invoke('permission-flow:back'),
  done: () => ipcRenderer.invoke('permission-flow:done'),
  relaunch: () => ipcRenderer.invoke('permission-flow:relaunch'),
  drag: () => ipcRenderer.send('permission-flow:drag'),
});
