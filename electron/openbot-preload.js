'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// The OpenBot dashboard talks to its loopback Next APIs with ordinary fetch,
// and opens one WebSocket to a bot's own loopback port for the live screen. It
// gets no Node, filesystem, or credential capability from Electron — there is
// nothing here for a page a bot visited to reach even if it somehow ran, and it
// cannot: the live screen is a canvas full of JPEG frames, not a browser
// context.
//
// The one privileged thing it may do is ask the Cortex workspace to open a
// chat about a bot. It carries a bot id and nothing else — no message, no
// command — so the worst a compromised dashboard could do through this is open
// a draft naming the wrong bot, which the person then reads before sending.
//
// It may also ask to be taken into the full OpenBot app once that is running.
// It carries NO URL: the main process re-reads Cortex's own configuration and
// decides where that is, so this cannot be used to point the window somewhere.
contextBridge.exposeInMainWorld('cortexOpenbot', {
  askAboutBot: (botId) => ipcRenderer.invoke('openbot-ask', botId),
  enterApp: () => ipcRenderer.invoke('openbot-enter-app'),
});
