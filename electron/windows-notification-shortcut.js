'use strict';

const fsDefault = require('node:fs');
const path = require('node:path');

/** Repair only a packaged app's own per-user Start Menu shortcut. */
function ensureWindowsNotificationShortcut({ app, appUserModelId, shell, platform = process.platform, fs = fsDefault }) {
  if (platform !== 'win32' || !app.isPackaged) return true;
  if (!/^[A-Za-z0-9][A-Za-z0-9.-]{0,127}$/.test(appUserModelId || '') ||
      typeof shell?.writeShortcutLink !== 'function' || typeof shell?.readShortcutLink !== 'function') return false;
  try {
    const name = app.getName();
    if (typeof name !== 'string' || !name.trim() || name.length > 120 || /[\\/<>:"|?*\u0000-\u001f]/.test(name)) return false;
    const exe = path.resolve(app.getPath('exe'));
    const directory = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    fs.mkdirSync(directory, { recursive: true });
    // A same-name shortcut belonging to another executable must be preserved.
    for (const label of [name, `${name} (${appUserModelId})`]) {
      const shortcut = path.join(directory, label + '.lnk');
      if (fs.existsSync(shortcut)) {
        const details = shell.readShortcutLink(shortcut);
        if (typeof details.target !== 'string' || path.resolve(details.target).toLowerCase() !== exe.toLowerCase()) continue;
        if (details.appUserModelId === appUserModelId) return true;
        // Keep the existing target, launch arguments, icon and working directory.
        return shell.writeShortcutLink(shortcut, 'update', { appUserModelId });
      }
      return shell.writeShortcutLink(shortcut, 'create', {
        target: exe, cwd: path.dirname(exe), icon: exe, iconIndex: 0, appUserModelId,
      });
    }
  } catch { /* Registration failure must never grant access or stop startup. */ }
  return false;
}

module.exports = { ensureWindowsNotificationShortcut };
