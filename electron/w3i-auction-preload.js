'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('w3iAuction', Object.freeze({
  openMetaMask: () => ipcRenderer.invoke('w3i-auction-open-metamask'),
}));
