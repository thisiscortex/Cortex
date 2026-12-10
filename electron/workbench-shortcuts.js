'use strict';

const WORKBENCH_TAB_SHORTCUTS = Object.freeze(Array.from({ length: 9 }, (_, index) => Object.freeze({
  label: `Workbench Tab ${index + 1}`,
  accelerator: `CmdOrCtrl+${index + 1}`,
  command: Object.freeze({ action: 'activate', index }),
})));

function createWorkbenchWindowMenu({ platform = process.platform, onShortcut }) {
  if (typeof onShortcut !== 'function') throw new TypeError('onShortcut is required');
  return {
    label: 'Window',
    submenu: [
      { label: 'Close', accelerator: 'CmdOrCtrl+W', click: () => onShortcut({ action: 'close' }) },
      { type: 'separator' },
      { role: 'minimize' },
      { role: 'zoom' },
      { type: 'separator' },
      {
        label: 'Switch Workbench Tab',
        submenu: WORKBENCH_TAB_SHORTCUTS.map((item) => ({
          label: item.label,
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
