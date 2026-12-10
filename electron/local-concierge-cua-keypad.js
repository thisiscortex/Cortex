'use strict';

// Best-effort accelerant for opening Phone's Keypad popover through
// CuaDriver's background, pid-scoped AX-action click instead of the CGEvent
// mouse press the JXA dial program falls back to. Measured on a physical
// Mac: ~300ms and does not move the real cursor or steal focus, versus the
// JXA click path's ~1.2-1.4s CGEvent post to the global HID tap (which does
// move the real pointer for that one press).
//
// This module is purely additive. It never types a digit, never presses
// Call, and never sends a keyboard event of any kind — only a single
// exact-match click on the Keypad toolbar button, verified by a follow-up
// read before it is trusted. Any failure at any step (driver not installed,
// daemon not running, ambiguous or missing button, click not verified by a
// fresh snapshot) resolves to `false` and changes nothing: the JXA dial
// program's own reviewedDirectKeypadSurface() reuse check and click-then-
// AXPress fallback still run exactly as if this module did not exist, so
// every existing fail-closed guarantee is unchanged.

const { execFile: execFileDefault } = require('node:child_process');
const { resolveCuaDriverInstall: resolveCuaDriverInstallDefault } = require('./cua-driver-resolve');

const CALL_TIMEOUT_MS = 2_000;
// Bounds the whole list_windows + get_window_state x2 + click sequence, well
// under what a slow-but-still-useful attempt would need (measured ~300-700ms
// on a healthy daemon) but short enough that a wedged daemon can never make
// dialing slower than skipping this accelerant entirely.
const OVERALL_TIMEOUT_MS = 3_000;
const MAX_OUTPUT_BYTES = 512 * 1024;
const KEYPAD_LABEL = 'Keypad';
const NON_KEYPAD_FIELD_LABELS = new Set(['Search', '_SC_SEARCH_FIELD']);

class LocalConciergeCuaKeypadError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'LocalConciergeCuaKeypadError';
    this.code = code;
  }
}

function createCuaKeypadOpener({
  execFile = execFileDefault,
  resolveCuaDriverInstall: resolveInstall = resolveCuaDriverInstallDefault,
  driverRoot,
  receiptKeyFile,
  descriptorFile,
  callTimeoutMs = CALL_TIMEOUT_MS,
} = {}) {
  if (typeof execFile !== 'function'
    || typeof resolveInstall !== 'function'
    || typeof driverRoot !== 'string' || !driverRoot
    || typeof receiptKeyFile !== 'string' || !receiptKeyFile
    || typeof descriptorFile !== 'string' || !descriptorFile
    || !Number.isSafeInteger(callTimeoutMs) || callTimeoutMs < 250 || callTimeoutMs > CALL_TIMEOUT_MS) {
    throw new TypeError('The CuaDriver keypad opener dependencies are invalid.');
  }

  function resolveExecutable() {
    try {
      const install = resolveInstall({ driverRoot, receiptKeyFile, descriptorFile });
      return install.installed && typeof install.driverExecutable === 'string'
        ? install.driverExecutable
        : null;
    } catch {
      return null;
    }
  }

  function call(executable, tool, args) {
    return new Promise((resolve, reject) => {
      execFile(executable, ['call', tool, JSON.stringify(args)], {
        encoding: 'utf8',
        timeout: callTimeoutMs,
        maxBuffer: MAX_OUTPUT_BYTES,
      }, (error, stdout) => {
        if (error) {
          reject(new LocalConciergeCuaKeypadError('CuaDriver call failed.', 'cua_call_failed'));
          return;
        }
        try {
          resolve(JSON.parse(String(stdout || '')));
        } catch {
          reject(new LocalConciergeCuaKeypadError('CuaDriver returned an invalid result.', 'cua_invalid_result'));
        }
      });
    });
  }

  function isDialField(element) {
    return element
      && element.role === 'AXTextField'
      && !NON_KEYPAD_FIELD_LABELS.has(String(element.label || ''));
  }

  /**
   * Try to open Phone's Keypad popover for the given already-running Phone
   * pid. Resolves `true` only when a follow-up snapshot proves the dial
   * field is present after the click; resolves `false` on any ambiguity,
   * timeout, or driver unavailability. Never throws.
   *
   * Up to four CuaDriver calls happen in sequence (list_windows,
   * get_window_state x2, click), each individually bounded by
   * `callTimeoutMs` — a slow or wedged daemon could otherwise stack those
   * timeouts into several seconds, defeating the entire point of this being
   * an accelerant. An overall deadline bounds the whole attempt instead.
   */
  async function tryOpenKeypad({ pid }) {
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    const executable = resolveExecutable();
    if (!executable) return false;
    let deadlineTimer = null;
    const overallDeadline = new Promise((resolve) => {
      deadlineTimer = setTimeout(() => resolve(false), OVERALL_TIMEOUT_MS);
    });
    try {
      return await Promise.race([attemptOpenKeypad(executable, pid), overallDeadline]);
    } finally {
      clearTimeout(deadlineTimer);
    }
  }

  async function attemptOpenKeypad(executable, pid) {
    try {
      const windows = await call(executable, 'list_windows', {});
      const candidates = Array.isArray(windows?.windows)
        ? windows.windows.filter((entry) => entry?.pid === pid && entry?.is_on_screen === true)
        : [];
      // Phone can own several layer-0 windows (toolbar sheets, etc.); only a
      // single unambiguous on-screen match is trusted, matching the "exactly
      // one" discipline the JXA selectors already apply.
      if (candidates.length !== 1) return false;
      const windowId = candidates[0].window_id;
      if (!Number.isSafeInteger(windowId)) return false;

      const before = await call(executable, 'get_window_state', {
        pid,
        window_id: windowId,
        include_screenshot: false,
      });
      const beforeElements = Array.isArray(before?.elements) ? before.elements : [];
      if (beforeElements.some((entry) => isDialField(entry))) {
        // Already open (by the person, or a prior attempt) — nothing to do;
        // dialNumber()'s own reviewedDirectKeypadSurface() reuse handles it.
        return true;
      }
      const buttons = beforeElements.filter((entry) => entry?.role === 'AXButton'
        && entry?.label === KEYPAD_LABEL
        && entry?.enabled === true
        && typeof entry?.element_token === 'string');
      if (buttons.length !== 1) return false;

      await call(executable, 'click', { pid, element_token: buttons[0].element_token });

      const after = await call(executable, 'get_window_state', {
        pid,
        window_id: windowId,
        include_screenshot: false,
      });
      const afterElements = Array.isArray(after?.elements) ? after.elements : [];
      return afterElements.some((entry) => isDialField(entry));
    } catch {
      return false;
    }
  }

  return Object.freeze({ tryOpenKeypad });
}

module.exports = {
  LocalConciergeCuaKeypadError,
  createCuaKeypadOpener,
};
