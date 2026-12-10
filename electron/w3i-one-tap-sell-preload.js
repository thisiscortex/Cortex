'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('w3iOneTapSell', Object.freeze({
  ensureWallet: (provider) => ipcRenderer.invoke('w3i-one-tap-sell-ensure-wallet', provider),
  openWallet: (provider) => ipcRenderer.invoke('w3i-one-tap-sell-open-wallet', provider),
  openMetaMask: () => ipcRenderer.invoke('w3i-one-tap-sell-open-wallet', 'evm'),
}));
