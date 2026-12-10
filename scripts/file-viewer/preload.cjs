const { contextBridge, ipcRenderer } = require('electron');
let failNextPdfZoomRead = false;
let failedPdfZoomReads = 0;
contextBridge.exposeInMainWorld('proof', {
  root: process.argv.find(arg => arg.startsWith('--proof-root=')).slice('--proof-root='.length),
  clipboardText: () => ipcRenderer.invoke('proof:clipboard-read'),
  failNextPdfZoomRead: () => { failNextPdfZoomRead = true; },
  failedPdfZoomReads: () => failedPdfZoomReads,
});
contextBridge.exposeInMainWorld('claudeSessions', {
  clipboard: { readText: () => ipcRenderer.invoke('proof:clipboard-read'), writeText: text => ipcRenderer.invoke('proof:clipboard-write', text) },
  showItemInFolder: path => ipcRenderer.invoke('proof:reveal', path),
  openHtmlPreview: path => ipcRenderer.invoke('proof:html-preview', path),
  fileViewer: {
    read: async input => {
      const value = await ipcRenderer.invoke('file-viewer:read', input);
      if (input.path.endsWith('/slow.txt')) await new Promise(resolve => setTimeout(resolve, 300));
      return value;
    },
    reveal: path => ipcRenderer.invoke('file-viewer:reveal', path),
    onEscape: callback => { const listener = () => callback(); ipcRenderer.on('file-viewer:escape', listener); return () => ipcRenderer.removeListener('file-viewer:escape', listener); },
    pick: () => ipcRenderer.invoke('file-viewer:pick'),
    openExternal: path => ipcRenderer.invoke('file-viewer:open-external', path),
    getPdfZoom: () => {
      if (failNextPdfZoomRead) {
        failNextPdfZoomRead = false;
        failedPdfZoomReads += 1;
        return Promise.reject(new Error('Synthetic slow PDF toolbar.'));
      }
      return ipcRenderer.invoke('file-viewer:pdf-zoom-read');
    },
    setPdfZoom: zoom => ipcRenderer.invoke('file-viewer:pdf-zoom', { zoom }),
  },
});
