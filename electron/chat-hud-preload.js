'use strict';

const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('cortexReporting', {
  status: () => ipcRenderer.invoke('observability:status'),
  submit: event => ipcRenderer.invoke('observability:event', event),
});

/**
 * Preload for the chat-hud BrowserWindow itself (not the main window's own
 * preload, which exposes a separate, narrower `chatHud.open/close/status`
 * surface for opening the HUD from the workspace — see electron/preload.js).
 *
 * Per plans/cortex-chat-hud/03-target-architecture.md §5, this preload
 * exposes only the `chatHud` lifecycle/event namespace, plus one deliberate,
 * minimal exception below: the J.A.R.V.I.S live-voice bridge, since the HUD
 * composer's one voice affordance is that button (ChatView reads it off
 * `window.claudeSessions.voice`/`ensureMicrophone`, not a prop, so there is
 * no narrower way to hand it just this capability). It still carries no
 * terminal, internal-browser, extension, wallet, App Store, AI Trader,
 * CapForge, arbitrary external URL, automations, clipboard, or other
 * `claudeSessions` authority — the HUD renders through the same ordinary
 * session HTTP routes as the main window for everything else.
 *
 * Safe to extend to the HUD specifically because the channels below
 * (electron/voice-main.js `registerIpc`) authorize by same-origin renderer
 * (`isTrustedRenderer`), not by main-window identity like the chat-hud:* IPC
 * above — the HUD window only ever loads a same-origin URL
 * (isSameOriginAsApp), so it already satisfies that check.
 */
contextBridge.exposeInMainWorld('claudeSessions', {
  skyreverseAvailable: process.platform === 'darwin' || process.env.CORTEX_SKYREVERSE_AVAILABLE === '1',
  chatLock: {
    status: () => ipcRenderer.invoke('chat-lock:status'),
    setFocused: (input) => ipcRenderer.invoke('chat-lock:focus', input),
    onChanged: (callback) => { const listener = () => callback(); ipcRenderer.on('chat-lock:changed', listener); return () => ipcRenderer.removeListener('chat-lock:changed', listener); },
  },
  taskNotifications: {
    ownDraft: (value) => ipcRenderer.invoke('task-notifications:own-draft', value),
  },
  // DeskDive session controls (electron/deskdive-ipc.js): resume is user intent.
  deskdive: {
    setup: () => ipcRenderer.invoke('deskdive:setup'),
    status: (identity) => ipcRenderer.invoke('deskdive:status', identity),
    stop: (identity) => ipcRenderer.invoke('deskdive:stop', identity),
    resume: (identity) => ipcRenderer.invoke('deskdive:resume', identity),
    revealInputMonitoring: () => ipcRenderer.invoke('deskdive:reveal-input-monitoring'),
  },
  // Dive opens the real Skydive.app when installed, as in the workspace.
  // Without this the HUD silently falls back to Cortex's own voice call.
  skydive: {
    status: () => ipcRenderer.invoke('skydive:status'),
    launch: () => ipcRenderer.invoke('skydive:launch'),
  },
  // Unanswered when the main process runs with CORTEX_JARVIS_LIVE=0.
  jarvisLive: {
    status: () => ipcRenderer.invoke('jarvis-live:status'),
    enable: (autoApprove) => ipcRenderer.invoke('jarvis-live:enable', { autoApprove }),
    disable: () => ipcRenderer.invoke('jarvis-live:disable'),
    blockCortex: (blocked) => ipcRenderer.invoke('jarvis-live:block-cortex', { blocked }),
    start: () => ipcRenderer.invoke('jarvis-live:start'),
    frame: (width, height) => ipcRenderer.invoke('jarvis-live:frame', { width, height }),
    source: (index) => ipcRenderer.invoke('jarvis-live:source', { index }),
    permissions: () => ipcRenderer.invoke('jarvis-live:permissions'),
    signal: (offer, locale) => ipcRenderer.invoke('jarvis-live:signal', { offer, locale }),
    datachannel: (data) => ipcRenderer.invoke('jarvis-live:datachannel', { data }),
    stop: () => ipcRenderer.invoke('jarvis-live:stop'),
    send: (text) => ipcRenderer.invoke('jarvis-live:send', { text }),
    conversation: () => ipcRenderer.invoke('jarvis-live:conversation'),
    onEvent: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('jarvis-live:event', listener);
      return () => ipcRenderer.removeListener('jarvis-live:event', listener);
    },
  },
  // macOS grant popup, shown when Jarvis voice starts without them.
  permissionFlow: {
    ensure: () => ipcRenderer.invoke('permission-flow:ensure'),
  },
  ensureMicrophone: () => ipcRenderer.invoke('ensure-microphone'),
  voice: {
    getConnection: () => ipcRenderer.invoke('voice:get-connection'),
    getStatus: () => ipcRenderer.invoke('voice:get-status'),
    install: () => ipcRenderer.invoke('voice:install'),
    onInstallProgress: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('voice:install-progress', listener);
      return () => ipcRenderer.removeListener('voice:install-progress', listener);
    },
  },
});

contextBridge.exposeInMainWorld('chatHud', {
  onFocusAttention: (callback) => {
    const listener = (_event, kind) => callback(kind);
    ipcRenderer.on('task-notifications:focus-attention', listener);
    return () => ipcRenderer.removeListener('task-notifications:focus-attention', listener);
  },
  ready: (identity) => ipcRenderer.invoke('chat-hud:ready', identity),
  setTarget: (identity) => ipcRenderer.invoke('chat-hud:ready', identity),
  setAttention: (pendingKind) => ipcRenderer.invoke('chat-hud:attention', pendingKind),
  setIgnoreMouse: (ignore) => ipcRenderer.invoke('chat-hud:set-ignore-mouse', ignore),
  moveBy: (delta) => ipcRenderer.invoke('chat-hud:move-by', delta),
  // Jarvis HUD only: fold into the red dot and back.
  setCollapsed: (collapsed) => ipcRenderer.invoke('chat-hud:set-collapsed', collapsed),
  onJarvisStart: (listener) => {
    const handler = () => listener();
    ipcRenderer.on('chat-hud:jarvis-start', handler);
    return () => ipcRenderer.removeListener('chat-hud:jarvis-start', handler);
  },
  onAnchor: (listener) => {
    const handler = (_event, anchor) => listener(anchor);
    ipcRenderer.on('chat-hud:anchor', handler);
    return () => ipcRenderer.removeListener('chat-hud:anchor', handler);
  },
  onCollapsed: (listener) => {
    const handler = (_event, collapsed) => listener(collapsed);
    ipcRenderer.on('chat-hud:collapsed', handler);
    return () => ipcRenderer.removeListener('chat-hud:collapsed', handler);
  },
  // `options.openConversation` ({ id, title }, Jarvis HUD only) asks the main window to show that ChatGPT conversation.
  close: (options) => ipcRenderer.invoke('chat-hud:close', options),
  // Lets the HUD's own provider/session switcher request a different target,
  // unlike `chat-hud:open` which only the main window may call.
  retarget: (identity) => ipcRenderer.invoke('chat-hud:retarget', identity),
  // A closed enum ('accessibility'|'screen-recording'), mapped to a hardcoded
  // x-apple.systempreferences: URL on the main process side (Stage E R2.3) --
  // far less authority than a generic external-URL opener.
  revealSetup: (target) => ipcRenderer.invoke('chat-hud:reveal-setup', target),
  onGoto: (listener) => {
    const handler = (_event, identity) => listener(identity);
    ipcRenderer.on('chat-hud:goto', handler);
    return () => ipcRenderer.removeListener('chat-hud:goto', handler);
  },
  // Linux-only cursor feed (plans/cortex-chat-hud/03-target-architecture.md §7,
  // point 5); the main process only ever sends on this channel when running
  // the Linux click-through fallback, so this is a no-op subscription elsewhere.
  onCursor: (listener) => {
    const handler = (_event, point) => listener(point);
    ipcRenderer.on('chat-hud:cursor', handler);
    return () => ipcRenderer.removeListener('chat-hud:cursor', handler);
  },
});
