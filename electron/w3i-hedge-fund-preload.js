'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('w3iHedgeFundHost', Object.freeze({
  openMetaMask: () => ipcRenderer.invoke('w3i-hedge-fund-open-metamask'),
}));
