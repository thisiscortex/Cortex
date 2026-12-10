const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('macroHud', {
  platform: process.platform,
  onStatus(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('macro-hud:status', listener);
    return () => ipcRenderer.removeListener('macro-hud:status', listener);
  },
  stopRecording() {
    return ipcRenderer.invoke('macro-hud:stop-recording');
  },
});
