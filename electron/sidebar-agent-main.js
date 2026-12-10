'use strict';

const { randomUUID } = require('node:crypto');

/** Private host -> main workspace only; receipt follows renderer persistence. */
function createSidebarAgent({ ipcMain, getMainWindow }) {
  const pending = new Map();
  const receive = (event, id, result) => {
    const item = pending.get(id);
    if (!item || event.sender !== item.contents || event.senderFrame !== event.sender.mainFrame) return;
    clearTimeout(item.timer); pending.delete(id);
    let valid = false;
    try { valid = !!result && typeof result === 'object' && Buffer.byteLength(JSON.stringify(result)) <= 128 * 1024; } catch { /* Reject invalid structured data. */ }
    if (!valid) {
      item.reject(new Error('Invalid sidebar receipt.')); return;
    }
    item.resolve(result);
  };
  ipcMain.on('sidebar-agent:result', receive);
  return {
    request(command) {
      const contents = getMainWindow()?.webContents;
      if (!contents || contents.isDestroyed()) return Promise.reject(new Error('The Cortex workspace is unavailable.'));
      if (pending.size >= 16) return Promise.reject(new Error('Too many sidebar requests.'));
      const id = randomUUID();
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error('Sidebar outcome unknown; do not retry automatically.')); }, 8000);
        pending.set(id, { contents, resolve, reject, timer });
        try { contents.send('sidebar-agent:request', { id, command, expiresAt: Date.now() + 7000 }); }
        catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
      });
    },
    dispose() {
      ipcMain.removeListener('sidebar-agent:result', receive);
      for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error('Workspace closed.')); }
      pending.clear();
    },
  };
}
module.exports = { createSidebarAgent };
