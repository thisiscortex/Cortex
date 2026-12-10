'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const storage = Object.freeze({
  get: async (key) => {
    const result = await ipcRenderer.invoke('installed-app:storage', { action: 'get', key });
    return result?.exists ? result.value : undefined;
  },
  set: (key, value) => ipcRenderer.invoke('installed-app:storage', { action: 'set', key, value }),
  delete: (key) => ipcRenderer.invoke('installed-app:storage', { action: 'delete', key }),
  keys: async (prefix = '') => (await ipcRenderer.invoke('installed-app:storage', { action: 'keys', prefix }))?.keys || [],
  transaction: async (callbackOrTransaction) => {
    if (typeof callbackOrTransaction !== 'function') {
      return ipcRenderer.invoke('installed-app:storage', { action: 'transaction', transaction: callbackOrTransaction });
    }
    const info = await ipcRenderer.invoke('installed-app:storage', { action: 'info' });
    const operations = [];
    const assertRevision = (revision) => {
      if (revision !== info.revision) throw Object.assign(new Error('Portable storage changed during this transaction.'), { code: 'INSTALLED_APP_STORAGE_CONFLICT' });
    };
    const transaction = Object.freeze({
      get: async (key) => {
        const result = await ipcRenderer.invoke('installed-app:storage', { action: 'get', key });
        assertRevision(result.revision);
        return result.exists ? result.value : undefined;
      },
      keys: async (prefix = '') => {
        const result = await ipcRenderer.invoke('installed-app:storage', { action: 'keys', prefix });
        assertRevision(result.revision);
        return result.keys || [];
      },
      set: async (key, value) => { operations.push({ type: 'set', key, value }); },
      delete: async (key) => { operations.push({ type: 'delete', key }); },
    });
    const result = await callbackOrTransaction(transaction);
    const committed = await ipcRenderer.invoke('installed-app:storage', {
      action: 'transaction',
      transaction: { expectedRevision: info.revision, operations },
    });
    return { ...committed, result };
  },
  info: () => ipcRenderer.invoke('installed-app:storage', { action: 'info' }),
});

contextBridge.exposeInMainWorld('cortexApp', Object.freeze({
  storage,
  app: Object.freeze({ info: () => ipcRenderer.invoke('installed-app:info') }),
  background: Object.freeze({ stop: () => ipcRenderer.invoke('installed-app:background-stop') }),
}));
