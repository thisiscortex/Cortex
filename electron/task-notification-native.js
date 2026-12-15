'use strict';

const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const appLocale = require('./app-locale');
const { ensureWindowsNotificationShortcut } = require('./windows-notification-shortcut');

// Reflection surfaces the underlying WinRT HRESULT instead of a null property
// followed by PowerShell's misleading InvokeMethodOnNull exception.
const WINDOWS_NOTIFICATION_STATUS_SCRIPT = String.raw`
$ErrorActionPreference='Stop'
# Desktop identity only; notification blocking preferences/policy are untouched.
if ($env:CORTEX_NOTIFICATION_REGISTER -eq '1') {
  if ($env:CORTEX_NOTIFICATION_APP_ID -notmatch '^[A-Za-z0-9][A-Za-z0-9.-]{0,127}$') { throw 'Invalid app identity' }
  $key=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Software\Classes\AppUserModelId\'+$env:CORTEX_NOTIFICATION_APP_ID)
  try { $key.SetValue('DisplayName',$env:CORTEX_NOTIFICATION_APP_NAME,[Microsoft.Win32.RegistryValueKind]::String) }
  finally { $key.Dispose() }
}
[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime] > $null
$notifier=[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($env:CORTEX_NOTIFICATION_APP_ID)
try { $setting=$notifier.GetType().GetProperty('Setting').GetValue($notifier,$null) }
catch {
  # Win32 apps need their first toast before Setting exists. Only explicit Allow
  # may initialize it, and only ERROR_NOT_FOUND is eligible for this recovery.
  if ($env:CORTEX_NOTIFICATION_INITIALIZE -ne '1' -or $_.Exception.GetBaseException().HResult -ne -2147023728) { throw }
  [Windows.Data.Xml.Dom.XmlDocument,Windows.Data.Xml.Dom.XmlDocument,ContentType=WindowsRuntime] > $null
  [Windows.UI.Notifications.ToastNotification,Windows.UI.Notifications,ContentType=WindowsRuntime] > $null
  $xml=New-Object Windows.Data.Xml.Dom.XmlDocument
  $xml.LoadXml('<toast><visual><binding template="ToastGeneric"><text></text></binding></visual><audio silent="true"/></toast>')
  $xml.GetElementsByTagName('text').Item(0).InnerText=$env:CORTEX_NOTIFICATION_ENABLED_LABEL
  $toast=[Windows.UI.Notifications.ToastNotification]::new($xml)
  $toast.SuppressPopup=$true
  $toast.Tag='cortexSetup'
  $toast.Group='permission'
  $toast.ExpirationTime=[DateTimeOffset]::Now.AddSeconds(15)
  try {
    $notifier.Show($toast)
    $setting=$notifier.GetType().GetProperty('Setting').GetValue($notifier,$null)
  } finally {
    [Windows.UI.Notifications.ToastNotificationManager]::History.Remove($toast.Tag,$toast.Group,$env:CORTEX_NOTIFICATION_APP_ID)
  }
}
$setting.ToString()
`;

/** Only coarse native authorization crosses this boundary; never notification content. */
function createNativeNotificationPermission({ app, appUserModelId, shell, Notification, platform = process.platform, load = require, run = promisify(execFile), ensureShortcut = ensureWindowsNotificationShortcut }) {
  let native;
  let shortcutReady = false;
  function macAdapter() {
    if (!native) native = load(app.isPackaged
      ? path.join(process.resourcesPath, 'notification-permission.node')
      : path.join(__dirname, '../native/notification-permission/build/permission.node'));
    return native;
  }
  async function windowsStatus(initialize = false) {
    try {
      if (typeof appUserModelId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9.-]{0,127}$/.test(appUserModelId)) return 'unknown';
      if (!shortcutReady) shortcutReady = ensureShortcut({ app, appUserModelId, shell, platform });
      if (!shortcutReady) return 'unknown';
      const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_NOTIFICATION_STATUS_SCRIPT], {
        env: { ...process.env, CORTEX_NOTIFICATION_APP_ID: appUserModelId,
          CORTEX_NOTIFICATION_REGISTER: app.isPackaged ? '1' : '0',
          CORTEX_NOTIFICATION_APP_NAME: app.getName?.() || appUserModelId,
          CORTEX_NOTIFICATION_ENABLED_LABEL: appLocale.t('notificationsEnabled'),
          CORTEX_NOTIFICATION_INITIALIZE: initialize ? '1' : '0' },
        timeout: 5000, windowsHide: true, maxBuffer: 4096,
      });
      return stdout.trim() === 'Enabled' ? 'granted'
        : /^(DisabledFor(User|Application)|DisabledBy(Manifest|GroupPolicy))$/.test(stdout.trim()) ? 'denied' : 'unknown';
    } catch { return 'unknown'; }
  }
  async function status() {
    try {
      // Electron 42 IsSupported constructs its macOS presenter, which requests
      // authorization. A passive startup check must never call it on macOS.
      if (platform === 'darwin') return await macAdapter().status();
      if (!Notification.isSupported()) return 'unsupported';
      if (platform === 'win32') {
        // Fixed WinRT query, with the host-selected AUMID passed as data, not script.
        return windowsStatus();
      }
      // Desktop Notifications has no per-app authorization API on Linux.
      // The controller separately requires explicit Cortex consent.
      return platform === 'linux' ? 'not-required' : 'unsupported';
    } catch { return 'unknown'; }
  }
  return {
    status,
    async request() {
      if (platform === 'darwin') {
        try { return await macAdapter().request(); } catch { return 'unknown'; }
      }
      const observed = await status();
      return platform === 'win32' && observed === 'unknown' ? windowsStatus(true) : observed;
    },
  };
}
module.exports = { createNativeNotificationPermission, WINDOWS_NOTIFICATION_STATUS_SCRIPT };
