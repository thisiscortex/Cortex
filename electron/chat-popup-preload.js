'use strict';

const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('cortexReporting', {
  status: () => ipcRenderer.invoke('observability:status'),
  submit: event => ipcRenderer.invoke('observability:event', event),
});

// The shared composer uses these specific desktop affordances. Live voice,
// terminal, browser, wallet and workspace window control remain absent.
contextBridge.exposeInMainWorld('claudeSessions', {
  clipboard: {
    readText: () => ipcRenderer.invoke('chat-popup:clipboard-read'),
    writeText: (text) => ipcRenderer.invoke('chat-popup:clipboard-write', text),
  },
  chatLock: {
    status: () => ipcRenderer.invoke('chat-lock:status'),
    setFocused: (input) => ipcRenderer.invoke('chat-lock:focus', input),
    onChanged: (callback) => { const listener = () => callback(); ipcRenderer.on('chat-lock:changed', listener); return () => ipcRenderer.removeListener('chat-lock:changed', listener); },
  },
  ...(process.platform === 'darwin' ? { claudeDesktopControl: { act: input => ipcRenderer.invoke('claude-desktop:action', input) } } : {}),
  ensureMicrophone: () => ipcRenderer.invoke('ensure-microphone'),
  showActionMacroPermission: (kind) => ipcRenderer.invoke('show-action-macro-permission', { kind }),
  showItemInFolder: (path) => ipcRenderer.invoke('show-item-in-folder', path),
  fileViewer: {
    onEscape: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('file-viewer:escape', listener);
      return () => ipcRenderer.removeListener('file-viewer:escape', listener);
    },
    read: (input) => ipcRenderer.invoke('file-viewer:read', input),
    pick: () => ipcRenderer.invoke('file-viewer:pick'),
    openExternal: (path) => ipcRenderer.invoke('file-viewer:open-external', path),
    reveal: (path) => ipcRenderer.invoke('file-viewer:reveal', path),
    getPdfZoom: () => ipcRenderer.invoke('file-viewer:pdf-zoom-read'),
    setPdfZoom: (zoom) => ipcRenderer.invoke('file-viewer:pdf-zoom', { zoom }),
  },
  appstore: { openFilePreview: (path) => ipcRenderer.invoke('appstore-app:open-file-preview', { path }) },
  detectArchmap: (cwd) => ipcRenderer.invoke('html-preview:detect-archmap', { cwd }),
  openHtmlPreview: (path) => ipcRenderer.invoke('html-preview:open', { path }),
  debugHtmlPreview: (path) => ipcRenderer.invoke('html-preview:debug', { path }),
});

contextBridge.exposeInMainWorld('chatPopup', {
  onFocusAttention: (callback) => {
    const listener = (_event, kind) => callback(kind);
    ipcRenderer.on('task-notifications:focus-attention', listener);
    return () => ipcRenderer.removeListener('task-notifications:focus-attention', listener);
  },
  ready: (target) => ipcRenderer.invoke('chat-popup:ready', target),
  close: () => ipcRenderer.invoke('chat-popup:close'),
  setAttention: (pendingKind) => ipcRenderer.invoke('chat-popup:attention', pendingKind),
  continueTo: (provider, title) => ipcRenderer.invoke('chat-popup:continue', provider, title),
});
