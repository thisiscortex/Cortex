'use strict';
// Real Electron Shell + WinRT readback. Explicit Allow sends a suppressed probe
// and removes it immediately. No notification preference is changed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const modulePath = process.versions.electron && process.argv[3]
  ? path.join(process.argv[3], 'electron', 'task-notification-native.js') : '../electron/task-notification-native';
const { createNativeNotificationPermission, WINDOWS_NOTIFICATION_STATUS_SCRIPT } = require(modulePath);
const { createTaskNotificationPermissionController } = require('../electron/task-notification-permission-main');

if (process.platform !== 'win32') {
  console.log('Windows notification registration proof: skipped on this platform.');
} else if (!process.versions.electron) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-win-notification-'));
  try {
    const environment = { ...process.env };
    delete environment.ELECTRON_RUN_AS_NODE;
    const appArchive = process.argv[2];
    if (appArchive) assert(path.isAbsolute(appArchive) && fs.existsSync(appArchive), 'provide an absolute existing app.asar');
    const result = spawnSync(require('electron'), [__filename, root, ...(appArchive ? [appArchive] : [])], {
      encoding: 'utf8', timeout: 30000, env: environment, windowsHide: true,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    console.log(result.stdout.trim());
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
} else {
  const { app, shell } = require('electron');
  const root = process.argv[2];
  const nonce = path.basename(root).replace(/[^A-Za-z0-9]/g, '');
  const name = 'Cortex notification fixture ' + nonce;
  const appUserModelId = 'com.cortex.fixture.' + nonce;
  app.setPath('userData', root);
  let shortcut;
  const cleanup = async () => {
    if (shortcut && fs.existsSync(shortcut)) fs.unlinkSync(shortcut);
    // Delete only the nonce-named app identity that this fixture created.
    await promisify(execFile)('powershell.exe', ['-NoProfile','-NonInteractive','-Command',
      "if ($env:CORTEX_NOTIFICATION_APP_ID -notmatch '^com\\.cortex\\.fixture\\.cortexwinnotification[A-Za-z0-9]+$') { throw 'Unsafe fixture cleanup' }; [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree('Software\\Classes\\AppUserModelId\\'+$env:CORTEX_NOTIFICATION_APP_ID,$false); [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree('Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings\\'+$env:CORTEX_NOTIFICATION_APP_ID,$false)"],
      { env: { ...process.env, CORTEX_NOTIFICATION_APP_ID: appUserModelId }, timeout: 5000, windowsHide: true });
  };
  app.whenReady().then(async () => {
    const directory = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    shortcut = path.join(directory, name + '.lnk');
    assert(!fs.existsSync(shortcut), 'fixture shortcut collision');
    // Reproduce the installer's former link: valid target but no AppUserModelID.
    assert(shell.writeShortcutLink(shortcut, 'create', { target: process.execPath, args: 'preserved-fixture-args' }));
    const run = promisify(execFile);
    let before;
    try {
      before = (await run('powershell.exe', ['-NoProfile','-NonInteractive','-Command',WINDOWS_NOTIFICATION_STATUS_SCRIPT], {
        env: { ...process.env, CORTEX_NOTIFICATION_APP_ID: appUserModelId }, timeout: 5000, windowsHide: true,
      })).stdout.trim();
    } catch (error) { assert.match(error.stderr || '', /0x80070490|Element not found/); before = 'unknown'; }
    assert.equal(before, 'unknown', 'legacy shortcut must reproduce missing Windows notification identity');
    let diagnostic = '';
    const adapter = createNativeNotificationPermission({
      app: { isPackaged: true, getName: () => name, getPath: key => key === 'exe' ? process.execPath : app.getPath(key) },
      appUserModelId, shell, platform: 'win32', Notification: { isSupported: () => true },
      run: async (...args) => { try { return await run(...args); } catch (error) { diagnostic = error.stderr || error.message; throw error; } },
    });
    assert.equal(await adapter.status(), 'unknown', 'passive status must not send the first toast');
    const controller = createTaskNotificationPermissionController({
      app: { getPath: () => root, getVersion: () => 'fixture' }, platform: 'win32', native: adapter,
      ipcMain: { handle() {}, removeHandler() {} }, shell: {}, Notification: {},
      getMainWebContents: () => null, getAppUrl: () => 'http://localhost:3100',
    });
    assert.equal(await controller.canDeliver(), false, 'missing app consent must block task notifications');
    const allowed = await controller.request();
    const observed = allowed.osState;
    assert(['granted','denied'].includes(observed), 'WinRT still cannot resolve the repaired shortcut: ' + observed + '\n' + diagnostic);
    const details = shell.readShortcutLink(shortcut);
    assert.equal(details.appUserModelId, appUserModelId);
    assert.equal(details.args, 'preserved-fixture-args');
    assert.equal(await adapter.status(), observed, 'later passive readback must resolve without a probe');
    assert.equal(await controller.canDeliver(), observed === 'granted', 'delivery must require app consent plus native readback');
    controller.dispose();
    const history = await run('powershell.exe', ['-NoProfile','-NonInteractive','-Command',
      "[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime] > $null; @([Windows.UI.Notifications.ToastNotificationManager]::History.GetHistory($env:CORTEX_NOTIFICATION_APP_ID) | Where-Object { $_.Tag -eq 'cortexSetup' -and $_.Group -eq 'permission' }).Count"],
      { env: { ...process.env, CORTEX_NOTIFICATION_APP_ID: appUserModelId }, timeout: 5000, windowsHide: true });
    assert.equal(history.stdout.trim(), '0', 'registration probe must not remain in Notification Center');
    console.log('Windows notification registration proof: legacy HRESULT, real Shell repair, explicit Allow bootstrap, probe removal, and later WinRT readback passed (' + observed + ').');
  }).then(async () => { await cleanup(); app.quit(); })
    .catch(async error => { try { await cleanup(); } catch (cleanupError) { console.error(cleanupError); } console.error(error); app.exit(1); });
}
