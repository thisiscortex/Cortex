'use strict';

const { sameActivation, isNotificationEvent } = require('./task-notification-main');
const { isExactMainTopFrame } = require('./task-notification-permission-main');
const bounded = value => typeof value === 'string' && value.length > 0 && value.length <= 512 && !/[\u0000-\u001f\u007f]/.test(value);

function createTaskNotificationActivation({ ipcMain, getAppUrl, getMainWindow, getMainAttention, getPopup, getHud, restoreWorkspace, hostToken = '', fetchImpl = fetch }) {
  const drafts = new Map();
  function reveal(window, kind) {
    if (!window || window.isDestroyed()) return false;
    if (window.isMinimized?.()) window.restore();
    window.show();
    window.focus();
    window.webContents.send('task-notifications:focus-attention', kind);
    return true;
  }
  ipcMain.handle('task-notifications:own-draft', (event, value) => {
    const main = getMainWindow();
    const hud = getHud();
    const known = event.sender === main?.webContents || hud?.ownsWebContents?.(event.sender);
    if (!known || event.senderFrame !== event.sender.mainFrame) throw new Error('Untrusted notification owner.');
    try { if (new URL(event.senderFrame.url).origin !== new URL(getAppUrl()).origin) throw new Error(); }
    catch { throw new Error('Untrusted notification owner origin.'); }
    if (!bounded(value?.draftId) || !bounded(value?.key)) throw new Error('Invalid notification owner.');
    for (const [id, owner] of drafts) if (owner.contents === event.sender || Date.now() - owner.at > 600000) drafts.delete(id);
    drafts.set(value.draftId, { contents: event.sender, key: value.key, at: Date.now() });
    while (drafts.size > 128) drafts.delete(drafts.keys().next().value);
    return true;
  });
  async function activate(original, pendingKind) {
    const kind = pendingKind === 'approval' || pendingKind === 'question' ? pendingKind : null;
    if (!isNotificationEvent({seq:1,kind:'task_completed',activation:original,label:'',body:'',emittedAt:Date.now()})) throw new Error('Invalid notification target.');
    const main = getMainWindow();
    const hud = getHud();
    if (original.type === 'draft') {
      const owner = drafts.get(original.draftId);
      if (owner && Date.now() - owner.at <= 600000) {
        if (owner.contents === main?.webContents && getMainAttention()?.conversationKey === owner.key && reveal(main, kind)) return;
        if (hud?.focusDraftOwner?.(owner.contents, owner.key, kind)) return;
      }
      let resolved = null;
      try {
        const response = await fetchImpl(new URL('/api/session/notifications?resolveDraft=' + encodeURIComponent(original.draftId), getAppUrl()), {
          signal: AbortSignal.timeout(5000),
          ...(hostToken ? { headers: { 'x-cortex-task-notification-token': hostToken } } : {}),
        });
        resolved = response.ok ? (await response.json()).activation : null;
      } catch { /* Restore a bounded recovery state when the server is unavailable. */ }
      if (resolved?.type === 'durable' && resolved.provider === original.provider) return activate(resolved, kind);
      const recovered = await restoreWorkspace();
      recovered.window?.webContents.send('task-notifications:open-session', { activation: original, pendingKind: kind });
      return;
    }
    if (kind) {
      if (getPopup()?.focusAttention?.(original, kind)) return;
      if (hud?.focusAttention?.(original, kind)) return;
      // Never duplicate the chat the workspace is already showing, even if its
      // card has not been reported yet: focus-attention waits for the card.
      if (sameActivation(getMainAttention()?.activation, original) && reveal(main, kind)) return;
      // A fresh chat-only observer reconstructs pending cards without navigating
      // or disconnecting the renderer that owns the POST.
      await getPopup().open(original);
      getPopup().focusAttention(original, kind);
      return;
    }
    const recovered = await restoreWorkspace();
    recovered.window.webContents.send('task-notifications:open-session', { activation: original, pendingKind: null });
  }
  ipcMain.handle('task-notifications:activate', (event, value) => {
    const main = getMainWindow()?.webContents;
    if (!isExactMainTopFrame(event, () => main, getAppUrl)) throw new Error('Untrusted notification activation.');
    return activate(value?.activation, value?.pendingKind);
  });
  async function allowOnce(action) {
    if (action?.type !== 'allow_once' || !/^[0-9a-f-]{36}$/i.test(action.token || '')) return false;
    try {
      const response = await fetchImpl(new URL('/api/session/notifications', getAppUrl()), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(hostToken ? { 'x-cortex-task-notification-token': hostToken } : {}),
        },
        body: JSON.stringify({ token: action.token }),
        signal: AbortSignal.timeout(5000),
      });
      return response.ok && (await response.json()).ok === true;
    } catch { return false; }
  }
  ipcMain.handle('task-notifications:allow-once', (event, value) => {
    const main = getMainWindow()?.webContents;
    if (!isExactMainTopFrame(event, () => main, getAppUrl)) throw new Error('Untrusted notification approval action.');
    return allowOnce(value);
  });
  return {
    activate,
    allowOnce,
    dispose() {
      drafts.clear();
      ipcMain.removeHandler('task-notifications:own-draft');
      ipcMain.removeHandler('task-notifications:activate');
      ipcMain.removeHandler('task-notifications:allow-once');
    },
  };
}
module.exports = { createTaskNotificationActivation };
