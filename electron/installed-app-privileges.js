'use strict';

const fs = require('node:fs');
const appLocale = require('./app-locale');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 1024 * 1024;

function inside(child, root) {
  return child === root || child.startsWith(`${root}${path.sep}`);
}

function canonicalRoots(values) {
  return values.flatMap((value) => {
    if (!value) return [];
    try { return [fs.realpathSync(value)]; } catch { return []; }
  });
}

function dataRoots() {
  return canonicalRoots([os.homedir(), os.tmpdir()]);
}

function executableRoots() {
  return canonicalRoots(process.platform === 'win32'
    ? [os.homedir(), process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.SystemRoot]
    : [os.homedir(), '/bin', '/usr/bin', '/usr/local/bin', '/opt/homebrew/bin']);
}

function resolvePath(raw, { existing = true, executable = false } = {}) {
  if (typeof raw !== 'string' || !path.isAbsolute(raw) || raw.length > 4096 || /[\0\r\n]/.test(raw)) throw new Error('An absolute local path is required.');
  const resolved = path.resolve(raw);
  let canonical;
  if (existing) canonical = fs.realpathSync(resolved);
  else {
    const parent = fs.realpathSync(path.dirname(resolved));
    canonical = path.join(parent, path.basename(resolved));
  }
  const roots = executable ? executableRoots() : dataRoots();
  if (!roots.some((root) => inside(canonical, root))) throw new Error('That path is outside the installed app allowlist.');
  return canonical;
}

function safeAccelerator(value) {
  if (typeof value !== 'string' || value.length > 80 || !/^(?:(?:CommandOrControl|CmdOrCtrl|Command|Control|Ctrl|Alt|Option|Shift|Super)\+){1,4}(?:[A-Z0-9]|F(?:[1-9]|1[0-2]))$/i.test(value)) {
    throw new Error('Use a modifier shortcut such as CommandOrControl+Shift+K.');
  }
  if (/^(?:CommandOrControl|CmdOrCtrl)\+[1-9]$/i.test(value)) {
    throw new Error('That shortcut belongs to the workspace tab switcher.');
  }
  return value;
}

function redacted(value) {
  return String(value)
    .replace(os.homedir(), '~')
    .replace(/((?:token|secret|password|api[_-]?key)[=:]\s*)[^\s,;]+/gi, '$1[redacted]')
    .slice(0, 2000);
}

function createInstalledAppPrivileges({
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  Notification,
  Tray,
  root,
  boundApp,
  readApp,
  iconImage,
  openApp,
}) {
  const shortcuts = new Map();
  const trays = new Map();
  const children = new Map();
  const alwaysOnTop = new Map();
  let captureHidden = [];
  let clickHidden = [];

  function requireLevel(event, level) {
    const binding = boundApp(event);
    const record = binding ? readApp(root, binding.id) : null;
    if (!binding || !record || record.grant.hash !== record.snapshotHash || record.grant.level < level) {
      throw Object.assign(new Error(`This app requires permission level ${level}.`), { code: 'INSTALLED_APP_PERMISSION_DENIED' });
    }
    return { binding, record };
  }

  function audit(record, action, detail, outcome = 'ok') {
    const directory = path.join(root, 'audit');
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = path.join(directory, `${record.id}.ndjson`);
    try {
      if (fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, `${file}.1`);
    } catch { /* first event */ }
    fs.appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), action, detail: redacted(detail), outcome, snapshotHash: record.snapshotHash })}\n`, { mode: 0o600 });
  }

  async function approve(binding, record, action, detail) {
    if (record.grant.noPromptActions.includes(action)) return;
    const options = {
      type: action === 'files.delete' || action === 'process.run' ? 'warning' : 'question',
      buttons: [appLocale.t('btnAllowOnce'), appLocale.t('btnDeny')], defaultId: 1, cancelId: 1,
      title: appLocale.t('privTitle', { app: record.title, action }),
      message: appLocale.t('privTitle', { app: record.title, action }),
      detail: `${redacted(detail)}\n\n${appLocale.t('privSnapshot', { hash: record.snapshotHash.slice(0, 12) })}`,
    };
    const answer = binding.window && !binding.window.isDestroyed()
      ? await dialog.showMessageBox(binding.window, options)
      : await dialog.showMessageBox(options);
    if (answer.response !== 0) {
      audit(record, action, detail, 'denied');
      throw Object.assign(new Error('The user denied this action.'), { code: 'INSTALLED_APP_ACTION_DENIED' });
    }
  }

  function registerIpc() {
    ipcMain.handle('installed-app:always-on-top', (event, enabled) => {
      const { binding, record } = requireLevel(event, 2);
      const value = enabled === true;
      binding.window.setAlwaysOnTop(value, 'floating');
      if (value) alwaysOnTop.set(binding.window, record.id); else alwaysOnTop.delete(binding.window);
      audit(record, 'window.alwaysOnTop', String(value));
      return { enabled: value };
    });
    ipcMain.handle('installed-app:shortcut-register', (event, accelerator) => {
      const { binding, record } = requireLevel(event, 2);
      const checked = safeAccelerator(accelerator);
      const prior = shortcuts.get(record.id);
      if (prior) globalShortcut.unregister(prior);
      if (!globalShortcut.register(checked, () => {
        if (!binding.window.isDestroyed()) binding.window.webContents.send('installed-app:shortcut', checked);
        else void openApp(record.id);
      })) throw Object.assign(new Error('That shortcut is already in use.'), { code: 'INSTALLED_APP_SHORTCUT_CONFLICT' });
      shortcuts.set(record.id, checked);
      audit(record, 'shortcut.register', checked);
      return { accelerator: checked };
    });
    ipcMain.handle('installed-app:shortcut-unregister', (event) => {
      const { record } = requireLevel(event, 2);
      const prior = shortcuts.get(record.id);
      if (prior) globalShortcut.unregister(prior);
      shortcuts.delete(record.id);
      audit(record, 'shortcut.unregister', prior || 'none');
      return true;
    });
    ipcMain.handle('installed-app:notification-show', async (event, input) => {
      const { record } = requireLevel(event, 2);
      if (typeof Notification.isSupported === 'function' && !Notification.isSupported()) {
        throw Object.assign(new Error('Native desktop notifications are unavailable on this system.'), { code: 'INSTALLED_APP_NOTIFICATION_UNAVAILABLE' });
      }
      const title = typeof input?.title === 'string' ? input.title.replace(/[\0\r\n]/g, ' ').slice(0, 100) : record.title;
      const body = typeof input?.body === 'string' ? input.body.replace(/[\0\r]/g, ' ').slice(0, 500) : '';
      const notification = new Notification({ title, body, icon: iconImage(record) });
      const shown = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Object.assign(new Error('The desktop notification was not acknowledged by Electron.'), { code: 'INSTALLED_APP_NOTIFICATION_TIMEOUT' })), 5_000);
        timer.unref?.();
        notification.once('show', () => { clearTimeout(timer); resolve(true); });
        notification.once('failed', (_event, error) => { clearTimeout(timer); reject(Object.assign(new Error(error || 'The desktop notification failed.'), { code: 'INSTALLED_APP_NOTIFICATION_FAILED' })); });
        notification.show();
      });
      audit(record, 'notification.show', title, shown ? 'shown' : 'failed');
      return { shown: true };
    });
    ipcMain.handle('installed-app:tray-set', (event, input) => {
      const { binding, record } = requireLevel(event, 2);
      trays.get(record.id)?.destroy();
      trays.delete(record.id);
      if (input?.enabled !== true) { audit(record, 'tray.set', 'disabled'); return { enabled: false }; }
      const tray = new Tray(iconImage(record));
      tray.setToolTip(record.title);
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: appLocale.t('trayOpenApp', { app: record.title }), click: () => { if (!binding.window.isDestroyed()) { binding.window.show(); binding.window.focus(); } else void openApp(record.id); } },
        { label: appLocale.t('windowClose'), click: () => binding.window.close() },
      ]));
      tray.on('click', () => { if (!binding.window.isDestroyed()) { binding.window.show(); binding.window.focus(); } else void openApp(record.id); });
      trays.set(record.id, tray);
      audit(record, 'tray.set', 'enabled');
      return { enabled: true };
    });
    ipcMain.handle('installed-app:file-read', async (event, input) => {
      const { binding, record } = requireLevel(event, 3);
      const target = resolvePath(input?.path);
      const stat = fs.lstatSync(target);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE_BYTES) throw new Error('Only regular files up to 4 MiB can be read.');
      await approve(binding, record, 'files.read', target);
      const content = fs.readFileSync(target, 'utf8');
      audit(record, 'files.read', target);
      return { path: target, content };
    });
    ipcMain.handle('installed-app:file-write', async (event, input) => {
      const { binding, record } = requireLevel(event, 3);
      if (typeof input?.content !== 'string' || Buffer.byteLength(input.content) > MAX_FILE_BYTES) throw new Error('File content must be text up to 4 MiB.');
      const target = resolvePath(input.path, { existing: false });
      try { if (fs.lstatSync(target).isSymbolicLink()) throw new Error('Symlink writes are not allowed.'); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
      await approve(binding, record, 'files.write', target);
      const temporary = `${target}.cortex-${randomUUID()}.tmp`;
      fs.writeFileSync(temporary, input.content, { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, target);
      audit(record, 'files.write', target);
      return { path: target, bytes: Buffer.byteLength(input.content) };
    });
    ipcMain.handle('installed-app:file-delete', async (event, input) => {
      const { binding, record } = requireLevel(event, 3);
      const target = resolvePath(input?.path);
      const stat = fs.lstatSync(target);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Only regular files can be deleted.');
      await approve(binding, record, 'files.delete', target);
      fs.unlinkSync(target);
      audit(record, 'files.delete', target);
      return { deleted: true };
    });
    ipcMain.handle('installed-app:process-run', async (event, input) => {
      const { binding, record } = requireLevel(event, 3);
      const executable = resolvePath(input?.executable, { executable: true });
      const args = Array.isArray(input?.args) ? input.args.map((value) => {
        if (typeof value !== 'string' || value.length > 4096 || /\0/.test(value)) throw new Error('Process arguments are invalid.');
        return value;
      }) : [];
      if (args.length > 64) throw new Error('Too many process arguments.');
      const cwd = input?.cwd ? resolvePath(input.cwd) : os.homedir();
      if (!fs.statSync(cwd).isDirectory()) throw new Error('The process working directory is invalid.');
      await approve(binding, record, 'process.run', [executable, ...args].join(' '));
      const result = await new Promise((resolve, reject) => {
        const child = spawn(executable, args, { cwd, env: { PATH: process.env.PATH || '', HOME: os.homedir(), TMPDIR: os.tmpdir(), LANG: process.env.LANG || 'C.UTF-8' }, shell: false, windowsHide: true });
        const set = children.get(record.id) || new Set(); set.add(child); children.set(record.id, set);
        let stdout = ''; let stderr = ''; let size = 0; let timedOut = false;
        const take = (target, chunk) => { const text = chunk.toString('utf8'); size += Buffer.byteLength(text); if (size > MAX_OUTPUT_BYTES) { child.kill(); return target; } return target + text; };
        child.stdout.on('data', (chunk) => { stdout = take(stdout, chunk); });
        child.stderr.on('data', (chunk) => { stderr = take(stderr, chunk); });
        const timer = setTimeout(() => { timedOut = true; child.kill(); }, 60_000); timer.unref?.();
        child.once('error', reject);
        child.once('exit', (code, signal) => { clearTimeout(timer); set.delete(child); resolve({ code, signal, stdout, stderr, timedOut, truncated: size > MAX_OUTPUT_BYTES }); });
      });
      audit(record, 'process.run', [executable, ...args].join(' '));
      return result;
    });
  }

  function revoke(id, retainLevel = 0) {
    if (retainLevel < 2) {
      const shortcut = shortcuts.get(id); if (shortcut) globalShortcut.unregister(shortcut); shortcuts.delete(id);
      trays.get(id)?.destroy(); trays.delete(id);
      for (const [window, ownerId] of alwaysOnTop) {
        if (ownerId === id) { window.setAlwaysOnTop(false); alwaysOnTop.delete(window); }
      }
    }
    if (retainLevel < 3) {
      for (const child of children.get(id) || []) { try { child.kill(); } catch { /* gone */ } }
      children.delete(id);
    }
  }

  const overlay = {
    async prepareCapture() { captureHidden = [...alwaysOnTop.keys()].filter((window) => !window.isDestroyed() && window.isVisible()); for (const window of captureHidden) window.hide(); return { hidden: captureHidden.length > 0 }; },
    async restoreCapture() { const hidden = captureHidden; captureHidden = []; for (const window of hidden) if (!window.isDestroyed()) window.showInactive(); return { restored: hidden.length > 0 }; },
    async beginClickArbitration(point) { clickHidden = [...alwaysOnTop.keys()].filter((window) => { if (window.isDestroyed() || !window.isVisible()) return false; const bounds = window.getBounds(); return point.x >= bounds.x && point.x < bounds.x + bounds.width && point.y >= bounds.y && point.y < bounds.y + bounds.height; }); for (const window of clickHidden) window.hide(); return { action: clickHidden.length ? 'moved' : 'pass' }; },
    async endClickArbitration() { const hidden = clickHidden; clickHidden = []; for (const window of hidden) if (!window.isDestroyed()) window.showInactive(); },
  };

  function dispose() {
    for (const channel of ['installed-app:always-on-top', 'installed-app:shortcut-register', 'installed-app:shortcut-unregister', 'installed-app:notification-show', 'installed-app:tray-set', 'installed-app:file-read', 'installed-app:file-write', 'installed-app:file-delete', 'installed-app:process-run']) ipcMain.removeHandler(channel);
    for (const id of new Set([...shortcuts.keys(), ...trays.keys(), ...children.keys()])) revoke(id, 0);
  }

  return { dispose, overlay, registerIpc, revoke };
}

module.exports = { createInstalledAppPrivileges, resolvePath, safeAccelerator };
