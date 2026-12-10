// The cua-driver Electron service body (Stage C). Runs as an Electron
// utilityProcess (no `app`, no `BrowserWindow` -- crash isolation per
// plans/cortex-chat-hud/08-cua-driver-integration.md §5.2/Stage C). Owns
// long-lived `cua-driver mcp --direct` client connections, one per verified
// session identity, through the pure CuaSessionRegistry in
// electron/cua-driver-protocol.js.
//
// `createCuaDriverService` is dependency-injected (`createTransport`) so its
// message-handling logic is unit-testable with a fake driver, independent of
// real Electron utilityProcess plumbing or a real installed binary. The
// bottom of this file wires it to the real world only when actually run
// inside an Electron utility process.

import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const {
  CUA_READ_ACTIONS,
  MAX_CALL_REQUEST_BYTES,
  MAX_CALL_RESPONSE_BYTES,
  validateCallRequest,
  assertBoundedJsonSize,
  redactForLog,
  CuaSessionRegistry,
  CuaDriverProtocolError,
} = require('./cua-driver-protocol.js');

const CURSOR_ACTIONS = new Set(['click', 'type', 'key', 'scroll', 'drag']);
export const CORTEX_AGENT_CURSOR_PROFILE = Object.freeze({
  themeId: 'cua.default',
  reducedMotion: 'auto',
  glideDurationMs: 280,
  dwellAfterClickMs: 700,
  // Keep the cursor visible across a live computer-use sequence. This matches
  // the registry's idle-session backstop instead of hiding between adjacent
  // model actions; normal toggle-off/release still ends the cursor immediately.
  idleHideMs: 15 * 60_000,
});

/** CuaDriver renders this public label below its synthetic pointer. Keep it
 * stable per provider session without exposing the project slug/session id. */
export function agentCursorSessionForKey(key) {
  return `cortex-${createHash('sha256').update(String(key)).digest('hex').slice(0, 12)}`;
}

async function callCursorTool(client, name, args) {
  const result = await client.callTool(name, args);
  if (result?.isError) throw new Error(`${name} returned an error`);
  return result;
}

async function initializeAgentCursor(client, session) {
  await callCursorTool(client, 'start_session', {
    session,
    capture_scope: 'window',
    cursor_theme: {
      theme_id: CORTEX_AGENT_CURSOR_PROFILE.themeId,
      reduced_motion: CORTEX_AGENT_CURSOR_PROFILE.reducedMotion,
    },
  });
  await callCursorTool(client, 'set_agent_cursor_motion', {
    session,
    glide_duration_ms: CORTEX_AGENT_CURSOR_PROFILE.glideDurationMs,
    dwell_after_click_ms: CORTEX_AGENT_CURSOR_PROFILE.dwellAfterClickMs,
    idle_hide_ms: CORTEX_AGENT_CURSOR_PROFILE.idleHideMs,
  });
  // Do not expose the overlay over whichever app happened to be frontmost
  // while the cursor session was configured. The action path focuses and
  // verifies its exact target window before making this cursor visible.
  await callCursorTool(client, 'set_agent_cursor_enabled', { session, enabled: false });
}

/** Chrome can place a tiny auxiliary widget window ahead of its focused
 * browser window in WindowServer order. `bring_to_front` then returns a
 * partial error even though independent AX/workspace readbacks agree that the
 * exact requested window is focused and the process is frontmost. Accept only
 * that fully-evidenced partial; every other partial remains a hard failure. */
export function targetFocusWasVerified(result, pid, windowId) {
  const sc = result?.structuredContent;
  if (sc?.activated === true || sc?.exact_window_effect?.verified === true) return true;
  if (sc && sc.status === 'partial') {
    return sc.request_accepted === true
      && sc.process_activated === true
      && sc.pid === pid
      && sc.window_id === windowId
      && sc.exact_window_effect?.focused === true
      && sc.exact_window_effect?.target_visible_ordinary === true
      && sc.observed?.focused_window_id === windowId
      && sc.observed?.front_process_matches_target === true
      && sc.observed?.frontmost_pid === pid;
  }
  return result?.isError !== true && sc?.verified !== false;
}

// Real cua-driver-rs tool names, verified against the actual installed
// v0.19.3 driver's `tools/list` response (not guessed). Cortex's own action
// vocabulary (CUA_READ_ACTIONS) is intentionally smaller and more stable than
// the driver's native surface; this is the one place that maps between them.
//
// Every mapping below -- read and mutating alike -- is now asserted against a
// real installed driver by `node scripts/verify-cua-driver-tools.mjs`, which
// launches the daemon exactly the way electron/cua-driver-main.js does and
// diffs these tool names and their argument keys against `tools/list`. Re-run
// it whenever the pinned driver version in addons/cua-driver moves.
/**
 * The driver's tool schemas are not identical across platforms, and two of the
 * arguments Cortex sends exist only in the non-Windows builds
 * (`check_permissions.prompt` and `click.action`). Both are tolerated rather
 * than rejected by the Windows driver today -- verified against a real
 * installed v0.19.3 -- but relying on that tolerance means depending on
 * undocumented behaviour, so they are simply not sent there.
 *
 * scripts/verify-cua-driver-tools.mjs asserts this against the running
 * platform's live `tools/list`, so a future driver that adds or removes either
 * argument shows up as a contract diff rather than a silent runtime surprise.
 */
const WINDOWS_DRIVER = process.platform === 'win32';

export function mapCuaActionToDriverCall(action, mode) {
  switch (action) {
    case 'status':
    case 'doctor':
      return { toolName: 'health_report', args: {} };
    case 'permissions':
      // Read-only probe of the driver's permission state. Never set prompt:
      // true here: only an explicit user action may open macOS permission UI.
      //
      // `prompt` is a macOS-shaped argument. The Windows build's
      // check_permissions declares no arguments at all (it reports process
      // integrity level and UIA availability, none of which can be prompted
      // for), so sending it there would rely on the driver ignoring an
      // undocumented key rather than on its published schema.
      return { toolName: 'check_permissions', args: WINDOWS_DRIVER ? {} : { prompt: false } };
    case 'list_apps':
      return { toolName: 'list_apps', args: {} };
    case 'list_windows':
      return { toolName: 'list_windows', args: {} };
    case 'capture':
      // All three modes are window-scoped. `vision` discards AX metadata at
      // the adapter layer but uses the same exact pid/window capture instead
      // of exposing the whole desktop through get_desktop_state.
      // 'ax' and 'som' resolve to the driver's structured AX walk; the
      // provider-facing shaping (image vs text-only) happens one layer up in
      // scripts/computer-mcp/cua-bridge.mjs, never here.
      return { toolName: 'get_window_state', args: {} };
    case 'wait':
      // No driver round-trip: a bounded local sleep, handled by the caller.
      return null;
    case 'click':
      return { toolName: 'click', args: {} };
    case 'type':
      return { toolName: 'type_text', args: {} };
    case 'key':
      return { toolName: 'press_key', args: {} };
    case 'scroll':
      return { toolName: 'scroll', args: {} };
    case 'drag':
      return { toolName: 'drag', args: {} };
    default:
      throw new CuaDriverProtocolError(`Unsupported cua-driver action: ${action}`, 'action_not_allowed');
  }
}

/** Per-action driver-call args, split out of the validated request so the
 * mapping above never has to know the action vocabulary's arg shapes. */
function driverArgsFor(validated) {
  const target = validated.pid === undefined ? {} : { pid: validated.pid, window_id: validated.windowId };
  const delivery = validated.deliveryMode ? { delivery_mode: validated.deliveryMode } : {};
  switch (validated.action) {
    case 'capture':
      // mode 'ax' is a text-only walk: skipping the grab is not just a
      // token saving, it is what keeps the AX payload inside the response
      // budget at all. `get_window_state` otherwise returns a full-resolution
      // window PNG as an MCP image block, and that base64 is serialized ahead
      // of the tree by the response shaper one layer up.
      return validated.mode === 'ax' ? { ...target, include_screenshot: false } : target;
    case 'click':
      // `action: 'press'` names the AX action to invoke on the resolved
      // element. The Windows click tool has no such argument -- its UIA path
      // presses the element it resolves -- so it is omitted there (see
      // WINDOWS_DRIVER above).
      return validated.elementToken
        ? { ...target, ...delivery, element_token: validated.elementToken, ...(WINDOWS_DRIVER ? {} : { action: 'press' }) }
        : { ...target, ...delivery, x: validated.x, y: validated.y, button: validated.button, count: validated.count };
    case 'scroll':
      // The driver's `amount` is an integer notch/repetition count bounded to
      // 1..50; the caller-facing `amount` is a signed magnitude whose sign
      // only picks the direction. Clamp rather than forward verbatim, or an
      // ordinary fractional or large scroll is rejected by schema validation.
      return {
        ...target, ...delivery,
        ...(validated.elementToken ? { element_token: validated.elementToken } : { x: validated.x, y: validated.y }),
        amount: clampScrollAmount(validated.amount),
        direction: validated.axis === 'horizontal' ? (validated.amount >= 0 ? 'right' : 'left') : (validated.amount >= 0 ? 'down' : 'up'),
      };
    case 'type':
      return { ...target, ...delivery, ...(validated.elementToken ? { element_token: validated.elementToken } : {}), text: validated.text };
    case 'key':
      return { ...target, ...delivery, ...(validated.elementToken ? { element_token: validated.elementToken } : {}), ...driverKeyArgs(validated.keyCombo) };
    case 'drag':
      return {
        ...target, ...delivery,
        from_x: validated.fromX, from_y: validated.fromY,
        to_x: validated.toX, to_y: validated.toY,
        duration_ms: validated.durationMs, steps: validated.steps,
        button: validated.button,
      };
    default:
      return {};
  }
}

const DRIVER_SCROLL_MIN_AMOUNT = 1;
const DRIVER_SCROLL_MAX_AMOUNT = 50;

function clampScrollAmount(amount) {
  const magnitude = Math.round(Math.abs(amount));
  return Math.min(DRIVER_SCROLL_MAX_AMOUNT, Math.max(DRIVER_SCROLL_MIN_AMOUNT, magnitude));
}

function driverKeyArgs(keyCombo) {
  const aliases = { command: 'cmd', control: 'ctrl', option: 'alt' };
  const tokens = String(keyCombo).toLowerCase().split('+').map((token) => aliases[token.trim()] || token.trim()).filter(Boolean);
  const key = tokens.pop();
  if (!key) throw driverError('The cua-driver key combo is invalid.', 'invalid_request');
  return { key, modifiers: tokens };
}

function driverError(message, code) {
  const error = new CuaDriverProtocolError(message, code);
  return error;
}

// Doc §12's "screenshots ≤1280 px long edge, ≤1.5 MB PNG" cap. Verified
// against a real installed driver: `get_desktop_state`'s inline base64
// response is the full native-resolution PNG (3840x2160 / ~3.7 MB base64 on
// a Retina display), which blows past both this cap and the IPC round
// trip's own MAX_CALL_RESPONSE_BYTES -- every real vision capture failed
// with `call_response_too_large` before this existed. `get_window_state`
// (mode 'som') has the same problem at a smaller scale: a 2x window PNG
// measured ~300 KB base64 on an ordinary window and scales with window size.
const VISION_SCREENSHOT_MAX_LONG_EDGE = 1280;

/** Tools whose screenshot must be routed to a file and downscaled before its
 * bytes may enter the IPC channel. Both accept `screenshot_out_file`. */
const FILE_CAPTURE_TOOLS = new Set(['get_desktop_state', 'get_window_state']);

async function fileExists(filePath) {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

function runSips(args) {
  return new Promise((resolve, reject) => {
    execFile('sips', args, (err, stdout, stderr) => {
      if (err) reject(new Error(stderr?.toString() || err.message));
      else resolve(stdout);
    });
  });
}

async function imageDimensions(filePath) {
  const stdout = String(await runSips(['-g', 'pixelWidth', '-g', 'pixelHeight', filePath]));
  const width = Number(stdout.match(/pixelWidth:\s*(\d+)/)?.[1]);
  const height = Number(stdout.match(/pixelHeight:\s*(\d+)/)?.[1]);
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
    ? { width, height }
    : null;
}

/**
 * Windows counterpart to `sips -Z`: shrink a PNG in place to fit within a
 * maximum long edge, preserving aspect ratio and never enlarging.
 *
 * PowerShell with System.Drawing is used for the same reason `sips` is used on
 * macOS -- it is in-box on every supported Windows version, so this adds no
 * dependency to a lane that deliberately ships no image library. The two
 * alternatives were both worse: the driver's own capture tools expose no
 * downscale argument (checked against a real v0.19.3 `tools/list` schema), and
 * Electron's `nativeImage` is not among the handful of modules available inside
 * a utility process, which is where this code runs.
 *
 * The file path travels in the environment rather than inside the script text.
 * Nothing about a `randomUUID` temp name needs escaping today, but a path
 * interpolated into a shell script is the kind of thing that stops being safe
 * quietly, and reading it from `$env:` costs nothing.
 */
const WINDOWS_DOWNSCALE_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$path = $env:CUA_DRIVER_CAPTURE_PATH
$max = [int]$env:CUA_DRIVER_CAPTURE_MAX_EDGE
$source = [System.Drawing.Image]::FromFile($path)
try {
  $longEdge = [Math]::Max($source.Width, $source.Height)
  if ($longEdge -le $max) { exit 0 }
  $ratio = $max / $longEdge
  $w = [Math]::Max(1, [int][Math]::Round($source.Width * $ratio))
  $h = [Math]::Max(1, [int][Math]::Round($source.Height * $ratio))
  $target = New-Object System.Drawing.Bitmap $w, $h
  try {
    $g = [System.Drawing.Graphics]::FromImage($target)
    try {
      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $g.DrawImage($source, 0, 0, $w, $h)
    } finally { $g.Dispose() }
    $source.Dispose()
    $target.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally { $target.Dispose() }
} finally { $source.Dispose() }
`;

function runWindowsDownscale(filePath, maxLongEdge) {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_DOWNSCALE_SCRIPT],
      {
        timeout: 20000,
        windowsHide: true,
        env: {
          ...buildSanitizedDriverEnv(process.env),
          CUA_DRIVER_CAPTURE_PATH: filePath,
          CUA_DRIVER_CAPTURE_MAX_EDGE: String(maxLongEdge),
        },
      },
      (err, stdout, stderr) => {
        if (err) reject(new Error(stderr?.toString() || err.message));
        else resolve(stdout);
      },
    );
  });
}

/**
 * `cua-driver describe --tool get_desktop_state` documents
 * `screenshot_out_file: "Write PNG here instead of base64."` for exactly
 * this problem: write the PNG to a file so Cortex can downscale it before
 * the bytes ever enter the IPC channel, instead of receiving (and rejecting)
 * the full native-resolution image inline. macOS-only today, matching the
 * current platform scope of the whole cua-driver bridge (see
 * electron/cua-driver-main.js's socketPath doc comment): `sips` ships with
 * every macOS install, so this adds no new dependency.
 *
 * The normalized `structuredContent.screenshot_png_b64` this produces is
 * Cortex's own field, not the driver's: verified against a real installed
 * v0.19.3, both tools return the image as an MCP *content* image block and
 * put only `screenshot_width`/`_height`/`_scale`/`_mime_type` in
 * `structuredContent`. Normalizing here is what gives the response shaper in
 * scripts/computer-mcp/cua-bridge.mjs a single, bounded place to read it
 * from -- and it drops the driver's own oversized content blocks on the way.
 */
async function captureViaFile(client, toolName, callArgs) {
  const filePath = path.join(os.tmpdir(), `cua-driver-capture-${randomUUID()}.png`);
  try {
    const result = await client.callTool(toolName, { ...callArgs, screenshot_out_file: filePath });
    if (result?.isError) return result;
    // A capture can legitimately fail while the rest of the response stays
    // useful: without Screen Recording consent, or when the driver cannot
    // prove the pixel frame matches the requested window, it reports
    // `screenshot_error`/`px_capture_unavailable` and writes no file. The AX
    // tree alongside it is still truthful and worth returning, so surface the
    // result as-is and let the response shaper report the missing image --
    // never turn it into a hard failure by reading a file that isn't there.
    if (!(await fileExists(filePath))) return result;
    const originalDimensions = process.platform === 'darwin' ? await imageDimensions(filePath) : null;
    if (process.platform === 'darwin') {
      // `-Z` fits within the given max dimension, preserving aspect ratio,
      // and only ever shrinks -- safe to run unconditionally rather than
      // checking the native size first.
      await runSips(['-Z', String(VISION_SCREENSHOT_MAX_LONG_EDGE), filePath]);
    } else if (process.platform === 'win32') {
      // Measured on a real Windows capture: desktop 2704x1696 / ~1.4 MB,
      // window captures ~1568 px. Both are over the 1280 px / 1.5 MB vision
      // cap above, and a larger display scales straight toward
      // MAX_CALL_RESPONSE_BYTES the way Retina already does on macOS.
      await runWindowsDownscale(filePath, VISION_SCREENSHOT_MAX_LONG_EDGE);
    }
    const deliveredDimensions = process.platform === 'darwin' ? await imageDimensions(filePath) : originalDimensions;
    const buffer = await fs.readFile(filePath);
    const structuredContent = { ...(result?.structuredContent || {}) };
    structuredContent.screenshot_png_b64 = buffer.toString('base64');
    structuredContent.screenshot_mime_type = 'image/png';
    // Pixel actions are expressed in the PNG Cortex actually hands to the
    // model. `sips` may have resized the driver's original PNG, so retain the
    // exact inverse transform for the MCP child to apply before calling the
    // driver. Without this, coordinates from a bounded capture drift on large
    // Retina windows (and can land on a neighbouring browser tab).
    if (originalDimensions && deliveredDimensions) {
      structuredContent.cortex_screenshot_width = deliveredDimensions.width;
      structuredContent.cortex_screenshot_height = deliveredDimensions.height;
      structuredContent.cortex_coordinate_scale_x = originalDimensions.width / deliveredDimensions.width;
      structuredContent.cortex_coordinate_scale_y = originalDimensions.height / deliveredDimensions.height;
    }
    delete structuredContent.screenshot_out_file;
    delete structuredContent.screenshot_file_path;
    // Drop the driver's own image content block: its bytes are the
    // pre-downscale original, and leaving it in would defeat both the long-edge
    // cap above and MAX_CALL_RESPONSE_BYTES.
    const content = Array.isArray(result?.content) ? result.content.filter((block) => block?.type !== 'image') : result?.content;
    return { ...result, content, structuredContent };
  } finally {
    await fs.unlink(filePath).catch(() => {});
  }
}

/**
 * @param {object} options
 * @param {(sessionKey: string) => Promise<{ callTool: (name: string, args: object) => Promise<unknown>, close: () => Promise<void> }>} options.createTransport
 * @param {(message: object) => void} [options.log]
 * @param {boolean} [options.mutationEnabled] Stage F flag, independently
 *   gated here (not merely trusted from the caller) -- see validateCallRequest.
 */
export function createCuaDriverService({ createTransport, log = () => {}, now = Date.now, mutationEnabled = false } = {}) {
  if (typeof createTransport !== 'function') {
    throw new TypeError('createCuaDriverService requires a createTransport(sessionKey) callback.');
  }
  const registry = new CuaSessionRegistry({
    createClient: async (key) => {
      const transport = await createTransport(key);
      const cursorSession = agentCursorSessionForKey(key);
      return { transport, cursorSession, cursorConfigurationAttempted: false };
    },
    disposeClient: async (client) => {
      await client.transport.callTool('end_session', { session: client.cursorSession }).catch(() => {});
      await client.transport.close();
    },
    now,
  });

  async function ensureAgentCursor(client) {
    if (client.cursorConfigurationAttempted) return;
    client.cursorConfigurationAttempted = true;
    try {
      await initializeAgentCursor(client.transport, client.cursorSession);
    } catch (error) {
      // Cursor UI is observational, not an authority boundary. Keep the
      // actual computer action available and still pass `session` below so
      // CuaDriver can auto-declare its default cursor if only customization
      // was unavailable on this platform/runtime.
      log({ event: 'cua_cursor_config_failed', error: error?.message || String(error) });
    }
  }

  async function showAgentCursorForAction(client) {
    await callCursorTool(client.transport, 'set_agent_cursor_enabled', {
      session: client.cursorSession,
      enabled: true,
    }).catch((error) => {
      log({ event: 'cua_cursor_show_failed', error: error?.message || String(error) });
    });
  }

  async function focusTargetForAction(client, validated) {
    const result = await client.transport.callTool('bring_to_front', {
      pid: validated.pid,
      window_id: validated.windowId,
    });
    if (!targetFocusWasVerified(result, validated.pid, validated.windowId)) {
      throw driverError('CuaDriver could not verify the target window as focused.', 'target_focus_failed');
    }
  }

  async function handleCall(payload) {
    const {
      key, action: rawAction, mode: rawMode, timeoutMs, pid, windowId, deliveryMode,
      x, y, elementToken, button, count, text, keyCombo, amount, axis,
      fromX, fromY, toX, toY, durationMs, steps,
    } = payload || {};
    if (typeof key !== 'string' || key.length === 0 || key.length > 512) {
      throw driverError('The cua-driver session key is invalid.', 'invalid_session_key');
    }
    assertBoundedJsonSize(payload, MAX_CALL_REQUEST_BYTES, 'call_request');
    const validated = validateCallRequest(
      {
        action: rawAction, mode: rawMode, timeoutMs, pid, windowId, deliveryMode,
        x, y, elementToken, button, count, text, keyCombo, amount, axis,
        fromX, fromY, toX, toY, durationMs, steps,
      },
      { mutationEnabled },
    );
    const { action, mode } = validated;
    log({ event: 'cua_call', ...redactForLog(action, driverArgsFor(validated)) });

    if (action === 'wait') {
      const waitMs = Math.min(timeoutMs ?? 0, 10_000);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      return { action, waitedMs: waitMs };
    }

    const mapped = mapCuaActionToDriverCall(action, mode);
    const cursorSession = agentCursorSessionForKey(key);
    const callArgs = {
      ...mapped.args,
      ...driverArgsFor(validated),
      ...(CURSOR_ACTIONS.has(action) ? { session: cursorSession } : {}),
    };
    const viaFile = FILE_CAPTURE_TOOLS.has(mapped.toolName) && callArgs.include_screenshot !== false;
    const result = await registry.call(key, async (client) => {
      const cursorAction = CURSOR_ACTIONS.has(action);
      if (cursorAction) {
        await ensureAgentCursor(client);
        // `bring_to_front(window_id)` independently verifies that this exact
        // ordinary macOS window is focused and first in WindowServer order.
        // Only then may the synthetic cursor become visible and the action run.
        await focusTargetForAction(client, validated);
        await showAgentCursorForAction(client);
      }
      return viaFile
        ? await captureViaFile(client.transport, mapped.toolName, callArgs)
        : await client.transport.callTool(mapped.toolName, callArgs);
    });
    if (result?.isError) throw driverError('CuaDriver rejected the requested action.', 'driver_action_rejected');
    assertBoundedJsonSize(result, MAX_CALL_RESPONSE_BYTES, 'call_response');
    return { action, mode, driverTool: mapped.toolName, result };
  }

  async function handleMessage(message) {
    if (!message || typeof message !== 'object') {
      return { ok: false, code: 'invalid_message', message: 'The cua-driver service received an invalid message.' };
    }
    const { type, requestId } = message;
    try {
      if (type === 'call') {
        const result = await handleCall(message);
        return { requestId, ok: true, result };
      }
      if (type === 'release') {
        const released = await registry.release(String(message.key || ''));
        return { requestId, ok: true, result: { released } };
      }
      if (type === 'status') {
        return { requestId, ok: true, result: { sessions: registry.size(), actions: CUA_READ_ACTIONS } };
      }
      if (type === 'shutdown') {
        await registry.releaseAll();
        return { requestId, ok: true, result: { stopped: true } };
      }
      return { requestId, ok: false, code: 'unknown_message_type', message: `Unsupported message type: ${type}` };
    } catch (error) {
      const code = error instanceof CuaDriverProtocolError ? error.code : 'cua_service_error';
      // Never echo the underlying error message upward -- it may embed
      // captured window titles or AX text. Log it locally only.
      log({ event: 'cua_call_error', code, message: error?.message ? '<redacted>' : undefined });
      return { requestId, ok: false, code, message: 'The computer-use driver call failed.' };
    }
  }

  return {
    handleMessage,
    releaseAll: () => registry.releaseAll(),
    sessionCount: () => registry.size(),
  };
}

// Allowlist-only environment for the spawned driver process, mirroring
// lib/cua-driver/process.ts's env sanitization (D2: independent copy, not a
// shared module -- this file cannot import that .ts module directly). Every
// `*_KEY`/`*_TOKEN`/`CORTEX_*`/provider-credential env var Electron's main
// process carries is dropped; only what a native GUI process needs survives.
const CUA_DRIVER_ALLOWED_ENV_KEYS = Object.freeze([
  'PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'USER',
  'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'XAUTHORITY',
  'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT',
]);

export function buildSanitizedDriverEnv(sourceEnv) {
  const sanitized = {};
  for (const key of CUA_DRIVER_ALLOWED_ENV_KEYS) {
    if (sourceEnv[key] !== undefined) sanitized[key] = sourceEnv[key];
  }
  return sanitized;
}

/**
 * Parses the embedded host's `EmbeddedDriverConnection.mcp` record out of the
 * environment. Its `environment` is an array of `{name, value}` records, not a
 * plain object. Returns null (and so falls back to `mcp --direct`) rather than
 * throwing on anything malformed: a broken connection descriptor must not take
 * the whole utility process down at import time.
 */
export function parseMcpConnection(raw) {
  if (!raw) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed?.command !== 'string' || !parsed.command || !Array.isArray(parsed.args)) return null;
  if (!parsed.args.every((arg) => typeof arg === 'string')) return null;
  const env = {};
  for (const entry of Array.isArray(parsed.environment) ? parsed.environment : []) {
    if (typeof entry?.name === 'string' && typeof entry?.value === 'string') env[entry.name] = entry.value;
  }
  return { command: parsed.command, args: parsed.args, env };
}

// --- Real Electron utility-process wiring ------------------------------
// Only executes when this module is actually loaded inside an Electron
// utilityProcess (process.parentPort exists). Plain `node --test` never hits
// this branch, so the pure logic above stays independently testable.
if (process.parentPort) {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');

  const driverExecutable = process.env.CUA_DRIVER_EXECUTABLE;
  // The MCP invocation reported by the embedded host that started the daemon
  // (`EmbeddedDriverConnection.mcp`: command, args, environment). Using it
  // verbatim means the client always speaks to the daemon the way that exact
  // driver build expects, instead of Cortex hard-coding a CLI line that can
  // drift when the pinned version moves. Absent only when no embedded host is
  // managed for this launch, in which case `mcp --direct` runs the driver
  // runtime inline under this process's own TCC identity.
  const mcpConnection = parseMcpConnection(process.env.CUA_DRIVER_MCP_CONNECTION);
  if (!driverExecutable) {
    process.parentPort.postMessage({ type: 'fatal', code: 'driver_executable_missing' });
  } else {
    const sanitizedEnv = buildSanitizedDriverEnv(process.env);

    const service = createCuaDriverService({
      log: (entry) => process.parentPort.postMessage({ type: 'log', entry }),
      mutationEnabled: process.env.CUA_DRIVER_MUTATION_ENABLED === '1',
      createTransport: async () => {
        const transport = new StdioClientTransport({
          command: mcpConnection ? mcpConnection.command : driverExecutable,
          args: mcpConnection ? mcpConnection.args : ['mcp', '--direct'],
          env: mcpConnection ? { ...sanitizedEnv, ...mcpConnection.env } : sanitizedEnv,
          stderr: 'ignore',
        });
        const client = new Client({ name: 'cortex-cua-driver-service', version: '1' }, { capabilities: {} });
        await client.connect(transport);
        return {
          callTool: async (name, args) => client.callTool({ name, arguments: args }),
          close: async () => { await client.close().catch(() => {}); },
        };
      },
    });

    process.parentPort.on('message', async (event) => {
      const response = await service.handleMessage(event.data);
      process.parentPort.postMessage(response);
    });

    process.on('exit', () => { void service.releaseAll(); });
  }
}
