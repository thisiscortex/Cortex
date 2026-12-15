'use strict';

const appLocale = require('./app-locale');

/** Native-only actions: the pet renderer never receives a settings/close IPC. */
function attachPetContextMenu({ window: win, Menu, closePet }) {
  if (!Menu) return () => {};
  let activeMenu = null;

  const dismiss = () => {
    const menu = activeMenu;
    activeMenu = null;
    menu?.closePopup(win.isDestroyed() ? undefined : win);
  };

  win.webContents.on('context-menu', (event, params) => {
    event.preventDefault();
    if (win.isDestroyed() || !win.isVisible()) return;
    if (params.frame && params.frame !== win.webContents.mainFrame) return;
    dismiss();
    const menu = Menu.buildFromTemplate([
      {
        label: appLocale.t('petClose'),
        click: () => { void closePet().catch(() => undefined); },
      },
    ]);
    activeMenu = menu;
    menu.popup({
      window: win,
      callback: () => { if (activeMenu === menu) activeMenu = null; },
    });
  });

  // These also handle ordinary native lifecycle events. The controller calls
  // dismiss explicitly before capture/click arbitration: macOS does not always
  // emit hide while a non-focusable window's context menu is tracking.
  win.on('hide', dismiss);
  win.on('move', dismiss);
  win.on('closed', dismiss);
  return dismiss;
}

module.exports = { attachPetContextMenu };
