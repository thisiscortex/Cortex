'use strict';

const WORKBENCH_TAB_SHORTCUTS = Object.freeze(Array.from({ length: 9 }, (_, index) => Object.freeze({
  label: `Workbench Tab ${index + 1}`,
  accelerator: `CmdOrCtrl+${index + 1}`,
  command: Object.freeze({ action: 'activate', index }),
})));

function createWorkbenchWindowMenu({ platform = process.platform, onShortcut, labels = {} }) {
  if (typeof onShortcut !== 'function') throw new TypeError('onShortcut is required');
  // Optional translated labels from Electron main (electron/app-locale.js).
  // Defaults stay English so headless/unit callers need no i18n setup.
  const windowLabel = typeof labels.window === 'string' ? labels.window : 'Window';
  const closeLabel = typeof labels.close === 'string' ? labels.close : 'Close';
  const switchTabLabel = typeof labels.switchTab === 'string' ? labels.switchTab : 'Switch Workbench Tab';
  const tabLabel = typeof labels.tab === 'function' ? labels.tab : ((index) => `Workbench Tab ${index}`);
  return {
    label: windowLabel,
    submenu: [
      { label: closeLabel, accelerator: 'CmdOrCtrl+W', click: () => onShortcut({ action: 'close' }) },
      { type: 'separator' },
      { role: 'minimize' },
      { role: 'zoom' },
      { type: 'separator' },
      {
        label: switchTabLabel,
        submenu: WORKBENCH_TAB_SHORTCUTS.map((item, shortcutIndex) => ({
          label: tabLabel(shortcutIndex + 1),
          accelerator: item.accelerator,
          click: () => onShortcut(item.command),
        })),
      },
      ...(platform === 'darwin' ? [{ type: 'separator' }, { role: 'front' }] : []),
    ],
  };
}

function validWorkbenchFocusOwner(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 512
    && !/[\s\x00-\x1f\x7f]/.test(value);
}

function resolveWorkbenchCloseTarget({ nativeOwner = null, rendererOwner = null } = {}) {
  if (validWorkbenchFocusOwner(nativeOwner)) return Object.freeze({ kind: 'workbench', ownerKey: nativeOwner });
  if (validWorkbenchFocusOwner(rendererOwner)) return Object.freeze({ kind: 'workbench', ownerKey: rendererOwner });
  return Object.freeze({ kind: 'confirm-main-window' });
}

module.exports = {
  WORKBENCH_TAB_SHORTCUTS,
  createWorkbenchWindowMenu,
  resolveWorkbenchCloseTarget,
  validWorkbenchFocusOwner,
};
