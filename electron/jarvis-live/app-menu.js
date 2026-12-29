'use strict';

// Cortex's own menu bar, pressed from inside Electron: the menus are native, so
// neither read_ui nor a screen click can reach them.

// Would end or replace this call, or close what the user is looking at.
const USER_ONLY_IDS = new Set(['chat-hud-toggle', 'view-dive']);
const USER_ONLY_ACCELERATORS = new Set(['CmdOrCtrl+W']);
const ALLOWED_ROLES = new Set(['togglefullscreen']);
const fold = (value) => String(value || '').replace(/&/g, '').replace(/(\u2026|\.\.\.)\s*$/, '').trim().toLowerCase();

function listItems(menu, trail = []) {
  return (menu?.items || []).flatMap((item) => {
    if (item.visible === false || item.type === 'separator' || !item.label) return [];
    const path = [...trail, item.label];
    if (item.submenu) return listItems(item.submenu, path);
    const role = item.role ? String(item.role).toLowerCase() : '';
    if ((role && !ALLOWED_ROLES.has(role)) || USER_ONLY_IDS.has(item.id) || USER_ONLY_ACCELERATORS.has(item.accelerator)) return [];
    return [{ item, label: item.label, path: path.join(' > ') }];
  });
}

/**
 * Opens a menu on the macOS menu bar the way a click does. It stays open until
 * close(), which Escape does only while it is still open: the user may have
 * clicked it away, and a stray Escape would cancel something else.
 */
function createMenuOpener({ perform, pid = process.pid }) {
  let shown = false;
  async function close() {
    if (!shown) return false;
    shown = false;
    await perform('press_key', { key: 'escape' });
    return true;
  }
  async function open(title, submenu) {
    await close();
    const { windows = [] } = await perform('list_windows', {}) || {};
    const [own] = windows.filter((window) => window.pid === pid)
      .sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height);
    if (!own) throw new Error('No Cortex window is on screen to open its menu from.');
    submenu?.once?.('menu-will-close', () => { shown = false; });
    await perform('invoke_menu', { pid, window_id: own.window_id, path: [title] });
    shown = true;
  }
  return { open, close };
}

/**
 * `getMenu()` gives the application menu. `runners[id](confirm)` replaces the
 * click of an item whose result is a native dialog, and returns what it says.
 */
function createAppMenu({ getMenu, window = () => undefined, runners = {}, opener }) {
  return async function appMenu({ item: wanted, confirm, close } = {}) {
    if (close) return { text: (await opener?.close()) ? 'Closed the menu.' : 'No menu was open.', note: 'closed' };
    const entries = listItems(getMenu());
    if (!wanted) {
      return {
        text: `Cortex menu items:\n${entries.map(({ path, item }) => `${path}${item.enabled === false ? ' (disabled)' : ''}${item.checked ? ' (checked)' : ''}`).join('\n')}`,
        note: 'listed',
      };
    }
    const target = fold(wanted);
    // A menu's own name opens it on screen. The first one carries the app's name, so "Cortex" means it.
    const menus = (getMenu()?.items || []).filter((menu) => menu.submenu && menu.visible !== false && menu.label);
    const shown = menus.find((menu) => fold(menu.label) === target) || (target === 'cortex' ? menus[0] : undefined);
    if (shown && opener) {
      await opener.open(shown.label, shown.submenu);
      const inside = entries.filter((entry) => entry.path.startsWith(`${shown.label} > `)).map((entry) => entry.path);
      return { text: `The "${shown.label}" menu is open on screen. Leave it open until the user asks to close it (cortex_menu with close true); a click or key press closes it first. Press one of its items with cortex_menu:\n${inside.join('\n')}`, note: shown.label };
    }
    const matches = entries.filter((entry) => fold(entry.path) === target || fold(entry.label) === target);
    if (matches.length !== 1) {
      throw new Error(`${matches.length ? 'More than one' : 'No'} menu item is called "${wanted}". Call cortex_menu with no item and use a whole path from the list.`);
    }
    const [{ item, path }] = matches;
    await opener?.close();
    if (item.enabled === false) throw new Error(`The menu item "${path}" is disabled.`);
    if (runners[item.id]) return { text: await runners[item.id](confirm === true), note: path };
    const owner = window();
    item.click({}, owner, owner?.webContents);
    return { text: `Pressed the menu item "${path}". Call read_ui to see what it opened.`, note: path };
  };
}

module.exports = { createAppMenu, createMenuOpener, listItems };
