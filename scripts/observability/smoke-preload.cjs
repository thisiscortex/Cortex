'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const { createPreloadObservability } = require('../../electron/observability/preload');
contextBridge.exposeInMainWorld('claudeSessions', { observability: createPreloadObservability(ipcRenderer) });
window.setTimeout(() => { throw new TypeError('CORTEX_PRIVATE_CANARY_PRELOAD'); }, 1500);
