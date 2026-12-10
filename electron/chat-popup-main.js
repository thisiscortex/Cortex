'use strict';

const path = require('path');
const { randomUUID } = require('node:crypto');
const {
  buildChatPopupUrl,
  isChatPopupTarget,
  isSameOriginAndPath,
  sameTarget,
} = require('./chat-popup-url');

const READY_TIMEOUT_MS = 8_000;

function targetKey(target) {
  return `${target.provider}\0${target.slug}\0${target.sessionId}`;
}

function isHttpUrl(value) {
  try {
    const protocol = new URL(value).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/** Regular, sandboxed chat windows keyed by durable local-session identity. */
function createChatPopupController({ BrowserWindow, clipboard, ipcMain, shell, getMainWindow, getAppUrl, readyTimeoutMs = READY_TIMEOUT_MS }) {
  if (typeof BrowserWindow !== 'function' || !clipboard || !ipcMain || typeof getMainWindow !== 'function' || typeof getAppUrl !== 'function') {
    throw new Error('Chat popup controller requires Electron window, IPC, and workspace services.');
  }

  const popups = new Map();

  function assertTopFrame(event) {
    if (event.senderFrame && event.senderFrame !== event.sender.mainFrame) {
      const error = new Error('Chat popup IPC must originate from the top frame.');
      error.code = 'CHAT_POPUP_FORBIDDEN';
      throw error;
    }
  }

  function assertMainWorkspaceSender(event) {
    const main = getMainWindow();
    if (!main || main.isDestroyed() || event.sender.id !== main.webContents.id) {
      const error = new Error('Only the Cortex workspace can open a chat popup.');
      error.code = 'CHAT_POPUP_FORBIDDEN';
      throw error;
    }
  }

  function recordForPopupSender(event) {
    for (const record of popups.values()) {
      if (!record.window.isDestroyed() && record.window.webContents.id === event.sender.id) return record;
    }
    const error = new Error('Only a chat popup can use this action.');
    error.code = 'CHAT_POPUP_FORBIDDEN';
    throw error;
  }

  function removeRecord(record) {
    if (record.timer) clearTimeout(record.timer);
    if (popups.get(record.key) === record) popups.delete(record.key);
    if (record.continuation) {
      clearTimeout(record.continuation.timer);
      record.continuation.resolve({ ok: false, code: 'switchFailed' });
      record.continuation = null;
    }
  }

  function wireWindow(record) {
    const { window, target } = record;
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (isHttpUrl(url)) void shell?.openExternal?.(url);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      const parsed = parseTarget(url);
      if (isSameOriginAndPath(getAppUrl(), url) && parsed && sameTarget(parsed, target)) return;
      event.preventDefault();
      if (isHttpUrl(url)) void shell?.openExternal?.(url);
    });
    window.on('closed', () => removeRecord(record));
  }

  function parseTarget(url) {
    try {
      const parsed = require('./chat-popup-url').parseChatPopupUrl(url);
      return parsed;
    } catch {
      return null;
    }
  }

  async function open(target) {
    if (!isChatPopupTarget(target)) {
      const error = new Error('Chat popup target is invalid.');
      error.code = 'CHAT_POPUP_TARGET_INVALID';
      throw error;
    }
    const key = targetKey(target);
    const existing = popups.get(key);
    if (existing && !existing.window.isDestroyed()) {
      if (existing.window.isMinimized?.()) existing.window.restore();
      if (existing.ready) { existing.window.show(); existing.window.focus(); }
      return { open: true, target: existing.target };
    }

    const url = buildChatPopupUrl(getAppUrl(), target);
    const window = new BrowserWindow({
      width: 920,
      height: 760,
      minWidth: 520,
      minHeight: 420,
      title: 'Cortex chat',
      show: false,
      resizable: true,
      minimizable: true,
      maximizable: true,
      fullscreenable: true,
      webPreferences: {
        preload: path.join(__dirname, 'chat-popup-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        plugins: true,
        sandbox: true,
      },
    });
    const record = { key, target: { ...target }, window, timer: null, pendingKind: null, ready: false, focusKind: null };
    popups.set(key, record);
    wireWindow(record);
    record.timer = setTimeout(() => {
      record.timer = null;
      if (!window.isDestroyed() && !record.ready) window.destroy();
    }, readyTimeoutMs);
    record.timer.unref?.();
    try {
      await window.loadURL(url);
    } catch (error) {
      removeRecord(record);
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
    return { open: true, target: record.target };
  }

  ipcMain.handle('chat-popup:open', async (event, target) => {
    assertTopFrame(event);
    assertMainWorkspaceSender(event);
    return open(target);
  });
  ipcMain.handle('chat-popup:ready', (event, target) => {
    assertTopFrame(event);
    const record = recordForPopupSender(event);
    if (!sameTarget(record.target, target)) {
      const error = new Error('Chat popup identity does not match its window.');
      error.code = 'CHAT_POPUP_FORBIDDEN';
      throw error;
    }
    if (record.timer) clearTimeout(record.timer);
    record.timer = null;
    record.ready = true;
    record.window.show();
    record.window.focus();
    if (record.focusKind) record.window.webContents.send('task-notifications:focus-attention', record.focusKind);
    return { open: true, target: record.target };
  });
  ipcMain.handle('chat-popup:close', (event) => {
    assertTopFrame(event);
    const record = recordForPopupSender(event);
    record.window.close();
    return true;
  });
  ipcMain.handle('chat-popup:attention', (event, pendingKind) => {
    assertTopFrame(event);
    const record = recordForPopupSender(event);
    record.pendingKind = pendingKind === 'approval' || pendingKind === 'question' ? pendingKind : null;
    return true;
  });
  ipcMain.handle('chat-popup:clipboard-read', (event) => {
    assertTopFrame(event); recordForPopupSender(event);
    return clipboard.readText();
  });
  ipcMain.handle('chat-popup:clipboard-write', (event, text) => {
    assertTopFrame(event); recordForPopupSender(event);
    if (typeof text !== 'string' || text.length > 2_000_000) throw new Error('Clipboard text is invalid.');
    clipboard.writeText(text);
    return true;
  });
  ipcMain.handle('chat-popup:continue', (event, targetProvider, title) => {
    assertTopFrame(event);
    const record = recordForPopupSender(event), main = getMainWindow();
    if (!isChatPopupTarget({ ...record.target, provider: targetProvider }) || targetProvider === record.target.provider
      || typeof title !== 'string' || title.length > 512 || !record.ready || !main || main.isDestroyed()) return { ok: false, code: 'switchFailed' };
    if (record.continuation) return record.continuation.targetProvider === targetProvider ? record.continuation.promise : { ok: false, code: 'switchFailed' };
    const requestId = randomUUID();
    let resolve;
    const promise = new Promise((finish) => { resolve = finish; });
    const timer = setTimeout(() => {
      if (record.continuation?.requestId === requestId) record.continuation = null;
      resolve({ ok: false, code: 'switchFailed' });
    }, 60_000);
    timer.unref?.();
    record.continuation = { requestId, targetProvider, promise, resolve, timer };
    main.webContents.send('chat-popup:continue-requested', { requestId, source: { ...record.target, title }, targetProvider });
    return promise;
  });
  const pendingContinuation = (requestId) => [...popups.values()].find((record) => record.continuation?.requestId === requestId && !record.window.isDestroyed());
  ipcMain.handle('chat-popup:continue-active', (event, requestId) => {
    assertTopFrame(event); assertMainWorkspaceSender(event);
    return !!pendingContinuation(requestId);
  });
  ipcMain.handle('chat-popup:continue-result', (event, requestId, result) => {
    assertTopFrame(event); assertMainWorkspaceSender(event);
    const record = pendingContinuation(requestId);
    if (!record || typeof result?.ok !== 'boolean') return false;
    const pending = record.continuation; record.continuation = null; clearTimeout(pending.timer);
    const codes = ['switchFailed', 'switchSourceBusy', 'switchSourceUnavailable', 'switchTargetUnavailable'];
    pending.resolve(result.ok ? { ok: true } : { ok: false, code: codes.includes(result.code) ? result.code : 'switchFailed' });
    if (result.ok) {
      const main = getMainWindow();
      if (main && !main.isDestroyed()) { if (main.isMinimized?.()) main.restore(); main.show?.(); main.focus?.(); }
      setImmediate(() => { if (!record.window.isDestroyed()) record.window.close(); });
    }
    return true;
  });

  return {
    open,
    broadcast(channel, payload) {
      for (const record of popups.values()) if (!record.window.isDestroyed()) record.window.webContents.send(channel, payload);
    },
    isPopupSender(event) {
      try { assertTopFrame(event); recordForPopupSender(event); return true; } catch { return false; }
    },
    focusAttention(target, kind) {
      const record = popups.get(targetKey(target));
      if (!record || record.window.isDestroyed()) return false;
      record.focusKind = kind;
      if (record.ready) {
        if (record.window.isMinimized?.()) record.window.restore();
        record.window.show(); record.window.focus();
        record.window.webContents.send('task-notifications:focus-attention', kind);
      }
      return true;
    },
    isChatSurfaceFocused: () => [...popups.values()].some((record) => !record.window.isDestroyed() && record.window.isFocused?.() === true),
    focusedAttention: () => {
      const record = [...popups.values()].find((item) => !item.window.isDestroyed() && item.window.isFocused?.() === true);
      return record ? { chatFocused: true, surface: 'popup', activation: { type: 'durable', ...record.target }, pendingKind: record.pendingKind } : null;
    },
    dispose() {
      for (const channel of ['chat-popup:open', 'chat-popup:ready', 'chat-popup:close', 'chat-popup:attention', 'chat-popup:clipboard-read', 'chat-popup:clipboard-write', 'chat-popup:continue', 'chat-popup:continue-active', 'chat-popup:continue-result']) ipcMain.removeHandler(channel);
      for (const record of [...popups.values()]) {
        removeRecord(record);
        if (!record.window.isDestroyed()) record.window.destroy();
      }
      popups.clear();
    },
    count: () => [...popups.values()].filter((record) => !record.window.isDestroyed()).length,
  };
}

module.exports = { READY_TIMEOUT_MS, createChatPopupController, targetKey };
