// macOS TCC permission helpers for the embedded cua-driver, backed by
// @trycua/cua-driver's dedicated `/electron` entrypoint rather than a static
// System Settings deep link.
//
// These primitives run in *this* process -- the Electron main process that
// also hosts EmbeddedCuaDriverHost (electron/cua-driver-main.js) -- so macOS
// attributes the resulting prompt to Cortex, the same identity the driver
// itself now runs under. That is the whole point of calling them here instead
// of only opening Settings and asking the user to find the app themselves.
//
// `requestMacOSPermissions()` triggers the native Accessibility prompt when
// that permission is not yet decided, and returns the live status for both.
// Screen Recording has no equivalent auto-prompt across macOS versions (the
// OS only offers it the first time a capture is attempted), so the fallback
// there is `openMacOSScreenRecordingSettings()` -- a dedicated deep link,
// more reliable than the general Security & Privacy pane. Accessibility has
// no such dedicated opener in the SDK, so the general pane is kept as its
// fallback only.

'use strict';

const ACCESSIBILITY_SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';

/** Lazily imported: @trycua/cua-driver is ESM-only, this module is CJS, and
 * requiring it eagerly would pull in the native addon even on platforms that
 * have no TCC to ask about, or in tests that never touch permissions. */
async function loadNative() {
  const mod = await import('@trycua/cua-driver/electron');
  return mod;
}

/**
 * Attempts the native permission request, then falls back to opening the
 * relevant Settings pane for whichever target is still not granted. Returns
 * the live status Cortex actually holds after the attempt, not merely
 * whether an action was taken -- callers should re-probe `check_permissions`
 * on the driver's own connection for authoritative state, since this reads
 * Cortex's own TCC status, not the driver's.
 *
 * @param {'accessibility' | 'screen-recording'} target
 * @param {(url: string) => Promise<void>} openExternal
 * @param {object} [deps] Injected for tests; defaults to the real platform
 *   check and the real native SDK import.
 * @param {string} [deps.platform]
 * @param {() => Promise<object>} [deps.loadNative]
 */
async function revealCuaDriverPermission(target, openExternal, deps = {}) {
  const platform = deps.platform ?? process.platform;
  const load = deps.loadNative ?? loadNative;
  // Not a failure off macOS -- there is simply no grant to reveal. The doctor
  // result reports `permissions.model` so the HUD can omit the controls
  // entirely rather than showing ones that return false forever.
  if (platform !== 'darwin') return false;
  let status;
  try {
    const { requestMacOSPermissions, openMacOSScreenRecordingSettings } = await load();
    status = requestMacOSPermissions();
    const granted = target === 'accessibility' ? status.accessibility : status.screenRecording;
    if (granted) return true;
    if (target === 'screen-recording') {
      await openMacOSScreenRecordingSettings();
      return true;
    }
  } catch {
    // Falls through to the static Settings link below -- a native-binding
    // failure must not strand the user with no way to find the setting.
  }
  if (target === 'accessibility') {
    try {
      await openExternal(ACCESSIBILITY_SETTINGS_URL);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

module.exports = { revealCuaDriverPermission, ACCESSIBILITY_SETTINGS_URL };
