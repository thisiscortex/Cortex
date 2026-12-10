'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// The Accountant page keeps using loopback Next APIs for all product state. Its
// only native surface is the Google setup controller, one consent opener that
// hands the Google OAuth URL to the main window's Internal Browser, and one
// action that reopens a company's conversation in the main workspace. No
// Node, filesystem, credential value, or generic IPC leaks.
contextBridge.exposeInMainWorld('claudeSessions', {
  googleAccountSetup: {
    start: () => ipcRenderer.invoke('google-account-setup:start'),
    status: () => ipcRenderer.invoke('google-account-setup:status'),
    show: () => ipcRenderer.invoke('google-account-setup:show'),
    chooseProject: (projectId) => ipcRenderer.invoke('google-account-setup:choose-project', projectId),
    clearSession: () => ipcRenderer.invoke('google-account-setup:clear-session'),
    acknowledge: () => ipcRenderer.invoke('google-account-setup:acknowledge'),
  },
  accountant: {
    openGoogleConsent: (url) => ipcRenderer.invoke('accountant-open-google-consent', { url }),
    openSession: (identity) => ipcRenderer.invoke('accountant-open-session', identity),
  },
});
