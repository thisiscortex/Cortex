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
import { createHash } from 'node:crypto';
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
const DESKTOP_TOOLS = new Set(['click', 'drag', 'scroll', 'type_text', 'press_key', 'hotkey', 'bring_to_front', 'list_windows', 'invoke_menu']);
export const CORTEX_AGENT_CURSOR_PROFILE = Object.freeze({
  themeId: 'cua.default',
  reducedMotion: 'auto',
  glideDurationMs: 110,
  dwellAfterClickMs: 240,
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
// v0.76.8 driver's `tools/list` response (not guessed). Cortex's own action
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
 * (`check_permissions.prompt` and `click.action`). Omit them on Windows instead
 * of depending on how the driver treats undocumented arguments.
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
    case 'list_windows':
      if (process.platform !== 'darwin') return {};
      return {
        ...(validated.pid !== undefined ? { pid: validated.pid } : {}),
        ...(validated.onScreenOnly === true ? { on_screen_only: true } : {}),
      };
    case 'capture':
      // mode 'ax' is a text-only walk: skipping the grab is not just a
      // token saving, it is what keeps the AX payload inside the response
      // budget at all. `get_window_state` otherwise returns a full-resolution
      // window PNG as an MCP image block, and that base64 is serialized ahead
      // of the tree by the response shaper one layer up.
      // 0.76.8 omits elements (including private action tokens) by default.
      return validated.mode === 'ax'
        ? { ...target, full_output: true, include_screenshot: false }
        : { ...target, full_output: true, max_dimension: VISION_SCREENSHOT_MAX_LONG_EDGE };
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
        ...scrollNotches(validated),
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

function scrollNotches(validated) {
  const amount = clampScrollAmount(validated.amount);
  // macOS 0.76.8 uses 120 px per line and 600 px per page on its wheel
  // path. Preserve exact distance and never remap native AX button presses.
  if (process.platform === 'darwin' && !validated.elementToken && amount >= 10 && amount % 5 === 0) {
    return { by: 'page', amount: amount / 5 };
  }
  return { amount };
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

// The pinned driver resizes before encoding. Its screenshot pixels are
// already the input coordinate space for click, scroll and drag.
const VISION_SCREENSHOT_MAX_LONG_EDGE = 1280;

async function fileExists(filePath) {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

// Verify the actual PNG rather than trusting the requested size or metadata.
function pngDimensions(buffer) {
  if (buffer.length < 24 || buffer.readBigUInt64BE(0) !== 0x89504e470d0a1a0an
    || buffer.toString('ascii', 12, 16) !== 'IHDR') {
    throw driverError('Invalid driver screenshot.', 'invalid_screenshot');
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!width || !height || Math.max(width, height) > VISION_SCREENSHOT_MAX_LONG_EDGE) {
    throw driverError('Unexpected driver screenshot size.', 'invalid_screenshot');
  }
  return { width, height };
}

async function captureViaFile(client, toolName, callArgs) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cua-driver-capture-'));
  const filePath = path.join(directory, 'frame.png');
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
    const buffer = await fs.readFile(filePath);
    const { width, height } = pngDimensions(buffer);
    const structuredContent = {
      ...result.structuredContent,
      screenshot_png_b64: buffer.toString('base64'),
      screenshot_mime_type: 'image/png',
      cortex_screenshot_width: width,
      cortex_screenshot_height: height,
      cortex_coordinate_scale_x: 1,
      cortex_coordinate_scale_y: 1,
    };
    delete structuredContent.screenshot_out_file;
    delete structuredContent.screenshot_file_path;
    // Keep just the validated file image in the IPC payload.
    const content = Array.isArray(result?.content) ? result.content.filter((block) => block?.type !== 'image') : result?.content;
    return { ...result, content, structuredContent };
  } finally {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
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
      key, action: rawAction, mode: rawMode, timeoutMs, pid, windowId, onScreenOnly, deliveryMode,
      x, y, elementToken, button, count, text, keyCombo, amount, axis,
      fromX, fromY, toX, toY, durationMs, steps,
    } = payload || {};
    if (typeof key !== 'string' || key.length === 0 || key.length > 512) {
      throw driverError('The cua-driver session key is invalid.', 'invalid_session_key');
    }
    assertBoundedJsonSize(payload, MAX_CALL_REQUEST_BYTES, 'call_request');
    const validated = validateCallRequest(
      {
        action: rawAction, mode: rawMode, timeoutMs, pid, windowId, onScreenOnly, deliveryMode,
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
      // 0.76.8 resolves screenshot pixels against the calling session's
      // latest frame. A capture in the default session cannot ground a
      // named cursor's click or drag. Reads must not focus or show a cursor.
      ...(action === 'capture' || CURSOR_ACTIONS.has(action) ? { session: cursorSession } : {}),
    };
    const viaFile = action === 'capture' && callArgs.include_screenshot !== false;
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

  // Jarvis Live acts on the main screen itself, not on a chosen window. No
  // capture is ever taken in this session, so x and y stay true screen pixels.
  async function handleDesktop({ key, tool, args = {} }) {
    if (!mutationEnabled) throw driverError('Computer input is disabled.', 'mutation_disabled');
    if (!DESKTOP_TOOLS.has(tool)) throw driverError('Unsupported desktop tool.', 'action_not_allowed');
    assertBoundedJsonSize(args, MAX_CALL_REQUEST_BYTES, 'call_request');
    log({ event: 'cua_desktop', tool });
    if (tool === 'list_windows') {
      const listed = await registry.call(String(key), (client) => client.transport.callTool(tool, { on_screen_only: true }));
      // App names and places only: window titles stay in this process.
      return { windows: (listed?.structuredContent?.windows || [])
        .filter((window) => window.app_name && window.bounds?.width > 1 && window.bounds?.height > 1 && (window.layer ?? 0) === 0)
        // Front first.
        .sort((a, b) => (b.z_index ?? 0) - (a.z_index ?? 0))
        .map((window) => ({ app: window.app_name, bounds: window.bounds, pid: window.pid, window_id: window.window_id })) };
    }
    if (tool === 'invoke_menu') {
      // One label only: this opens a menu on the menu bar and can never press an item in it.
      if (!Array.isArray(args.path) || args.path.length !== 1) throw driverError('Only a menu bar menu can be opened.', 'action_not_allowed');
      const opened = await registry.call(String(key), (client) => client.transport.callTool(
        tool, { pid: args.pid, window_id: args.window_id, path: [String(args.path[0])], delivery_mode: 'foreground' },
      ));
      if (opened?.isError) throw driverError('CuaDriver could not open that menu.', 'driver_action_rejected');
      return {};
    }
    const front = tool === 'bring_to_front';
    const result = await registry.call(String(key), (client) => client.transport.callTool(
      tool,
      front ? { pid: args.pid, window_id: args.window_id } : { ...args, scope: 'desktop', session: client.cursorSession },
    ));
    if (front) {
      if (!targetFocusWasVerified(result, args.pid, args.window_id)) throw driverError('The window could not be brought to the front.', 'target_focus_failed');
      return {};
    }
    if (!result?.isError) return {};
    // The driver will not move the pointer onto an app that is not in front.
    // Report which window so the caller can raise it, check it and retry.
    const text = (result.content || []).map((block) => block?.text || '').join(' ');
    const target = result.structuredContent?.code === 'background_unavailable'
      && /pid:? ?(\d+),? window(?:_id:)? ?(\d+)/.exec(text);
    if (!target) throw driverError('CuaDriver rejected the requested action.', 'driver_action_rejected');
    return { behind: { pid: Number(target[1]), window_id: Number(target[2]) } };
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
      if (type === 'desktop') {
        return { requestId, ok: true, result: await handleDesktop(message) };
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
    // EmbeddedHost rejects DO_NOT_TRACK in its allowlist. Set it on the CLI only.
    const sanitizedEnv = { ...buildSanitizedDriverEnv(process.env), DO_NOT_TRACK: '1' };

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
          callTool: async (name, args) => {
            // Bound the actual MCP request so a stalled frame cannot occupy
            // this session's queue for the SDK's default 60 seconds.
            if (name !== 'get_window_state' || !args.screenshot_out_file || process.platform !== 'darwin') {
              return client.callTool({ name, arguments: args });
            }
            try {
              return await client.callTool({ name, arguments: args }, undefined, { timeout: 6500 });
            } catch (error) {
              if (error?.code === -32001) {
                throw driverError('Window capture timed out. Use mode=ax for fresh text and controls.', 'cua_capture_timeout');
              }
              throw error;
            }
          },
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
