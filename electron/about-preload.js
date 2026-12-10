const { contextBridge, ipcRenderer } = require('electron');

// The standalone recovery window only needs to reveal updater diagnostics.
// Keep it sandboxed without loading the workspace's broader native bridge.
contextBridge.exposeInMainWorld('claudeSessions', {
  showItemInFolder: (filePath) => ipcRenderer.invoke('show-item-in-folder', filePath),
  copyText: (text) => ipcRenderer.invoke('about:copy-text', text),
});
