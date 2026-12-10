#!/usr/bin/env node
/**
 * Action recorder for the computer-control MCP server.
 *
 * Captures global mouse/keyboard input via uiohook-napi and coalesces the raw
 * event stream into high-level steps in the exact shape of the server's own
 * tools ({ tool: 'click' | 'drag' | 'type_text' | 'press_key' | 'scroll' |
 * 'hold_key', args, delayMs }). A recording is therefore both literally
 * replayable (server replay_recording) and readable by the agent, which can
 * re-execute or adapt individual steps with its normal tools.
 *
 * Runs as a standalone, detached process so it survives the per-turn MCP
 * server: start_recording spawns it, the user acts, and a later turn's
 * stop_recording ends it via the stop sentinel file.
 *
 * Usage: node recorder.mjs --dir <recordingsDir> [--name <slug>] [--max-minutes N]
 *
 * Files inside --dir:
 *   .recorder-state.json  liveness + result handshake with the server
 *   .recorder-stop        created by the server (or user) to request finalize
 *   <name>.json           the finished recording
 *
 * macOS requires Accessibility + Input Monitoring permissions on the process
 * that spawned this (same grants the MCP server itself needs).
 */
import fs from 'fs';
import path from 'path';
import { execFile, execFileSync } from 'child_process';
import { uIOhook, UiohookKey, WheelDirection } from 'uiohook-napi';

const options = parseArgs(process.argv.slice(2));
if (!options.dir) {
  process.stderr.write('recorder: --dir is required\n');
  process.exit(2);
}

const DIR = path.resolve(options.dir);
const NAME = slugify(options.name) || defaultName();
const MAX_DURATION_MS = Math.min(60, Math.max(1, Number(options.maxMinutes) || 15)) * 60_000;
const MAX_STEPS = 5000;
const STATE_FILE = path.join(DIR, '.recorder-state.json');
const STOP_FILE = path.join(DIR, '.recorder-stop');
const OUTPUT_FILE = path.join(DIR, `${NAME}.json`);
const LIVE_FILE = path.join(DIR, '.macro-live.json');
const HUD_BOUNDS_FILE = path.join(DIR, '.macro-hud-bounds.json');

const CLICK_DRAG_THRESHOLD_PX = 6;
const FAST_CLICK_MAX_MS = 180;
const FAST_CLICK_MAX_RELEASE_DISTANCE_PX = 120;
const MULTI_CLICK_GAP_MS = 400;
const WHEEL_FLUSH_GAP_MS = 400;
const WHEEL_FLUSH_MOVE_PX = 40;
const MAX_STEP_DELAY_MS = 30_000;
const LIVE_WRITE_MIN_GAP_MS = 90;
const LIVE_IDLE_AFTER_MS = 1500;
const COORDINATE_SPACE = process.platform === 'win32'
  ? windowsCoordinateSpace()
  : { rawInput: 'logical', savedActions: 'logical', scaleX: 1, scaleY: 1 };
if (process.platform === 'win32') COORDINATE_SPACE.windowBounds = 'logical';

// ---------------------------------------------------------------------------
// Keycode → token tables (US layout). Tokens must resolve in the server's
// resolveKeyToken (see server.mjs KEYS/MODIFIERS).
// ---------------------------------------------------------------------------
const MODIFIER_CODES = new Map([
  [UiohookKey.Ctrl, 'ctrl'],
  [UiohookKey.CtrlRight, 'ctrl'],
  [UiohookKey.Alt, 'alt'],
  [UiohookKey.AltRight, 'alt'],
  [UiohookKey.Shift, 'shift'],
  [UiohookKey.ShiftRight, 'shift'],
  [UiohookKey.Meta, metaToken()],
  [UiohookKey.MetaRight, metaToken()],
]);

function metaToken() {
  if (process.platform === 'darwin') return 'cmd';
  if (process.platform === 'win32') return 'win';
  return 'super';
}

// Printable keys: unshifted / shifted character (typing buffer material).
const PRINTABLE = new Map();
for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
  PRINTABLE.set(UiohookKey[letter.toUpperCase()], [letter, letter.toUpperCase()]);
}
const DIGIT_SHIFT = { 1: '!', 2: '@', 3: '#', 4: '$', 5: '%', 6: '^', 7: '&', 8: '*', 9: '(', 0: ')' };
for (let i = 0; i <= 9; i += 1) {
  PRINTABLE.set(UiohookKey[String(i)], [String(i), DIGIT_SHIFT[i]]);
  PRINTABLE.set(UiohookKey[`Numpad${i}`], [String(i), String(i)]);
}
PRINTABLE.set(UiohookKey.Space, [' ', ' ']);
PRINTABLE.set(UiohookKey.Semicolon, [';', ':']);
PRINTABLE.set(UiohookKey.Equal, ['=', '+']);
PRINTABLE.set(UiohookKey.Comma, [',', '<']);
PRINTABLE.set(UiohookKey.Minus, ['-', '_']);
PRINTABLE.set(UiohookKey.Period, ['.', '>']);
PRINTABLE.set(UiohookKey.Slash, ['/', '?']);
PRINTABLE.set(UiohookKey.Backquote, ['`', '~']);
PRINTABLE.set(UiohookKey.BracketLeft, ['[', '{']);
PRINTABLE.set(UiohookKey.Backslash, ['\\', '|']);
PRINTABLE.set(UiohookKey.BracketRight, [']', '}']);
PRINTABLE.set(UiohookKey.Quote, ["'", '"']);
PRINTABLE.set(UiohookKey.NumpadMultiply, ['*', '*']);
PRINTABLE.set(UiohookKey.NumpadAdd, ['+', '+']);
PRINTABLE.set(UiohookKey.NumpadSubtract, ['-', '-']);
PRINTABLE.set(UiohookKey.NumpadDecimal, ['.', '.']);
PRINTABLE.set(UiohookKey.NumpadDivide, ['/', '/']);

// Non-printable keys that become press_key steps (alone or in combos).
const SPECIAL = new Map([
  [UiohookKey.Enter, 'enter'],
  [UiohookKey.NumpadEnter, 'enter'],
  [UiohookKey.Tab, 'tab'],
  [UiohookKey.Escape, 'escape'],
  [UiohookKey.Backspace, 'backspace'],
  [UiohookKey.Delete, 'delete'],
  [UiohookKey.ArrowUp, 'up'],
  [UiohookKey.ArrowDown, 'down'],
  [UiohookKey.ArrowLeft, 'left'],
  [UiohookKey.ArrowRight, 'right'],
  [UiohookKey.Home, 'home'],
  [UiohookKey.End, 'end'],
  [UiohookKey.PageUp, 'pageup'],
  [UiohookKey.PageDown, 'pagedown'],
  [UiohookKey.Insert, 'insert'],
  [UiohookKey.PrintScreen, 'printscreen'],
]);
for (let i = 1; i <= 12; i += 1) SPECIAL.set(UiohookKey[`F${i}`], `f${i}`);

// libuiohook button numbering.
const MOUSE_BUTTONS = { 1: 'left', 2: 'right', 3: 'middle' };

// ---------------------------------------------------------------------------
// Coalescing state machine
// ---------------------------------------------------------------------------
const startedAt = Date.now();
const steps = [];
const windowSamples = [];
const pendingWindowSnapshots = new Set();
let prevActionEnd = startedAt; // timestamp the previous step "finished" at
let finalized = false;

let typing = null; // { text, startTime, lastTime }
let wheel = null; // { axis, rotation, x, y, startTime, lastTime }
let mousePress = null; // { button, x, y, lastX, lastY, time, moved, maxDistance }
// modifier keycode → { token, downTime, emittedHold, usedInCombo }
const heldModifiers = new Map();

function pushStep(tool, args, startTime, endTime = startTime, windowSnapshotPromise = null) {
  if (finalized) return;
  const delayMs = Math.max(0, Math.min(MAX_STEP_DELAY_MS, startTime - prevActionEnd));
  const step = { delayMs, tool, args };
  steps.push(step);
  captureStepWindow(step, windowSnapshotPromise);
  prevActionEnd = endTime;
  if (steps.length >= MAX_STEPS) finalize('max steps reached');
}

function captureStepWindow(step, windowSnapshotPromise = null) {
  if (process.platform !== 'win32') return;
  const promise = (windowSnapshotPromise || Promise.resolve(null))
    .then((pointWindow) => pointWindow || snapshotActiveWindow())
    .then((activeWindow) => {
      if (!activeWindow || finalized) return;
      step.window = activeWindow;
      addWindowRelativeArgs(step, activeWindow);
      windowSamples.push(activeWindow);
    })
    .catch(() => undefined)
    .finally(() => pendingWindowSnapshots.delete(promise));
  pendingWindowSnapshots.add(promise);
}

function addWindowRelativeArgs(step, activeWindow) {
  const bounds = activeWindow?.bounds;
  if (!bounds || !step?.args) return;
  const originX = Number(bounds.x);
  const originY = Number(bounds.y);
  const width = Number(bounds.width);
  const height = Number(bounds.height);
  if (![originX, originY, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return;

  const rel = {};
  if (typeof step.args.x === 'number' && typeof step.args.y === 'number') {
    rel.x = step.args.x - originX;
    rel.y = step.args.y - originY;
    rel.xRatio = rel.x / width;
    rel.yRatio = rel.y / height;
  }
  if (typeof step.args.fromX === 'number' && typeof step.args.fromY === 'number') {
    rel.fromX = step.args.fromX - originX;
    rel.fromY = step.args.fromY - originY;
    rel.fromXRatio = rel.fromX / width;
    rel.fromYRatio = rel.fromY / height;
  }
  if (Object.keys(rel).length > 0) {
    rel.bounds = { width, height };
    step.args.windowRelative = rel;
  }
}

function snapshotWindowAtPoint(rawX, rawY) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  const x = Math.round(Number(rawX) || 0);
  const y = Math.round(Number(rawY) || 0);
  const script = `
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class CortexWinApi {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint gaFlags);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
}
"@
$pt = New-Object CortexWinApi+POINT
$pt.X = ${x}
$pt.Y = ${y}
$h = [CortexWinApi]::WindowFromPoint($pt)
if ($h -eq [IntPtr]::Zero) { return }
$root = [CortexWinApi]::GetAncestor($h, 2)
if ($root -ne [IntPtr]::Zero) { $h = $root }
$sb = New-Object System.Text.StringBuilder 512
[void][CortexWinApi]::GetWindowText($h, $sb, $sb.Capacity)
$pidValue = 0
[void][CortexWinApi]::GetWindowThreadProcessId($h, [ref]$pidValue)
$rect = New-Object CortexWinApi+RECT
[void][CortexWinApi]::GetWindowRect($h, [ref]$rect)
$proc = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
[pscustomobject]@{
  title = $sb.ToString()
  pid = [int]$pidValue
  processName = if ($proc) { $proc.ProcessName } else { $null }
  path = if ($proc) { $proc.Path } else { $null }
  capture = 'point-sync'
  point = @{ x = ${x}; y = ${y} }
  bounds = @{
    x = $rect.Left
    y = $rect.Top
    width = $rect.Right - $rect.Left
    height = $rect.Bottom - $rect.Top
  }
} | ConvertTo-Json -Compress -Depth 4
`;
  try {
    const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      timeout: 1800,
      windowsHide: true,
    }).trim();
    if (!raw) return Promise.resolve(null);
    const win = JSON.parse(raw);
    return Promise.resolve(win && win.processName ? normalizeWindowSnapshot(win) : null);
  } catch {
    return Promise.resolve(null);
  }
}

function snapshotActiveWindow() {
  if (process.platform !== 'win32') return Promise.resolve(null);
  const script = `
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class CortexWinApi {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
}
"@
$h = [CortexWinApi]::GetForegroundWindow()
if ($h -eq [IntPtr]::Zero) { return }
$sb = New-Object System.Text.StringBuilder 512
[void][CortexWinApi]::GetWindowText($h, $sb, $sb.Capacity)
$pidValue = 0
[void][CortexWinApi]::GetWindowThreadProcessId($h, [ref]$pidValue)
$rect = New-Object CortexWinApi+RECT
[void][CortexWinApi]::GetWindowRect($h, [ref]$rect)
$proc = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
[pscustomobject]@{
  title = $sb.ToString()
  pid = [int]$pidValue
  processName = if ($proc) { $proc.ProcessName } else { $null }
  path = if ($proc) { $proc.Path } else { $null }
  bounds = @{
    x = $rect.Left
    y = $rect.Top
    width = $rect.Right - $rect.Left
    height = $rect.Bottom - $rect.Top
  }
} | ConvertTo-Json -Compress -Depth 4
`;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      timeout: 1500,
      windowsHide: true,
    }, (err, stdout) => {
      if (err) return resolve(null);
      const raw = String(stdout || '').trim();
      if (!raw) return resolve(null);
      try {
        const win = JSON.parse(raw);
        resolve(win && win.processName ? normalizeWindowSnapshot(win) : null);
      } catch {
        resolve(null);
      }
    });
  });
}

async function settleWindowSnapshots(timeoutMs = 1200) {
  if (pendingWindowSnapshots.size === 0) return;
  await Promise.race([
    Promise.allSettled([...pendingWindowSnapshots]),
    sleep(timeoutMs),
  ]).catch(() => undefined);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function primaryWindowSample() {
  const counts = new Map();
  for (const win of windowSamples) {
    const processName = String(win?.processName || '').toLowerCase();
    if (!processName || processName === 'explorer' || processName === 'searchhost' || processName === 'startmenuexperiencehost') {
      continue;
    }
    const key = `${processName}\n${win.path || ''}`;
    const entry = counts.get(key) || { count: 0, win };
    entry.count += 1;
    entry.win = win;
    counts.set(key, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count)[0]?.win || windowSamples[0] || null;
}

function flushTyping() {
  if (!typing) return;
  const { text, startTime, lastTime } = typing;
  typing = null;
  if (text) pushStep('type_text', { text }, startTime, lastTime);
}

function flushWheel() {
  if (!wheel) return;
  const { axis, rotation, x, y, startTime, lastTime } = wheel;
  wheel = null;
  const amount = Math.round(rotation);
  if (amount === 0) return;
  const args = { amount, x, y };
  if (axis === 'horizontal') args.axis = 'horizontal';
  pushStep('scroll', args, startTime, lastTime);
}

function flushAll() {
  flushTyping();
  flushWheel();
}

function comboTokens(event, keyToken) {
  const tokens = [];
  if (event.metaKey) tokens.push(metaToken());
  if (event.ctrlKey) tokens.push('ctrl');
  if (event.altKey) tokens.push('alt');
  if (event.shiftKey) tokens.push('shift');
  tokens.push(keyToken === ' ' ? 'space' : keyToken);
  return tokens.join('+');
}

function markComboModifiers() {
  for (const entry of heldModifiers.values()) entry.usedInCombo = true;
}

function emitHoldsForMouse(now) {
  for (const entry of heldModifiers.values()) {
    if (entry.emittedHold) continue;
    entry.emittedHold = true;
    pushStep('hold_key', { key: entry.token, action: 'down' }, now);
  }
}

function onKeyDown(event) {
  const now = Date.now();
  const modifierToken = MODIFIER_CODES.get(event.keycode);
  if (modifierToken) {
    if (!heldModifiers.has(event.keycode)) {
      heldModifiers.set(event.keycode, {
        token: modifierToken,
        downTime: now,
        emittedHold: false,
        usedInCombo: false,
      });
    }
    writeLiveStatus({ kind: 'hold_key', label: `Holding ${modifierToken}...` });
    return;
  }

  const hasComboModifier = event.metaKey || event.ctrlKey || event.altKey;
  const printable = PRINTABLE.get(event.keycode);
  const special = SPECIAL.get(event.keycode);

  if (hasComboModifier) {
    // cmd/ctrl/alt combo — never typing material.
    flushAll();
    const keyToken = special || (printable ? printable[0] : null);
    if (!keyToken) return; // unmapped key — skip rather than guess
    markComboModifiers();
    writeLiveStatus({ kind: 'press_key', label: `Pressing ${comboTokens(event, keyToken)}...` }, { force: true });
    pushStep('press_key', { key: comboTokens(event, keyToken) }, now);
    return;
  }

  if (printable) {
    flushWheel();
    const ch = event.shiftKey ? printable[1] : printable[0];
    if (typing) {
      typing.text += ch;
      typing.lastTime = now;
    } else {
      typing = { text: ch, startTime: now, lastTime: now };
    }
    writeLiveStatus({ kind: 'type_text', label: `Typing "${previewText(typing.text)}"...` });
    // Shift used for typing a character is part of the text, not a hold.
    return;
  }

  if (special) {
    flushAll();
    if (event.shiftKey) {
      // e.g. shift+arrows for selection.
      markComboModifiers();
      writeLiveStatus({ kind: 'press_key', label: `Pressing ${comboTokens(event, special)}...` }, { force: true });
      pushStep('press_key', { key: comboTokens(event, special) }, now);
    } else {
      writeLiveStatus({ kind: 'press_key', label: `Pressing ${special}...` }, { force: true });
      pushStep('press_key', { key: special }, now);
    }
    return;
  }
  // Unmapped keycode (IME, media keys, non-US layout extras) — skipped; the
  // recording notes the limitation in meta.skippedKeys.
  skippedKeycodes.add(event.keycode);
}

function onKeyUp(event) {
  const entry = heldModifiers.get(event.keycode);
  if (!entry) return;
  heldModifiers.delete(event.keycode);
  if (entry.emittedHold) {
    writeLiveStatus({ kind: 'hold_key', label: `Releasing ${entry.token}...` }, { force: true });
    pushStep('hold_key', { key: entry.token, action: 'up' }, Date.now());
  } else if (!entry.usedInCombo) {
    flushAll();
    writeLiveStatus({ kind: 'press_key', label: `Pressing ${entry.token}...` }, { force: true });
    pushStep('press_key', { key: entry.token }, entry.downTime, Date.now());
  }
}

function onMouseDown(event) {
  const now = Date.now();
  const point = toActionPoint(event);
  const rawPoint = toRawPoint(event);
  if (isHudStopClick(event, point)) {
    finalize('hud stop clicked');
    return;
  }
  flushAll();
  emitHoldsForMouse(now);
  mousePress = {
    button: MOUSE_BUTTONS[Number(event.button)] || 'left',
    x: point.x,
    y: point.y,
    lastX: point.x,
    lastY: point.y,
    time: now,
    moved: false,
    maxDistance: 0,
    rawX: rawPoint.x,
    rawY: rawPoint.y,
    windowSnapshot: process.platform === 'win32' ? snapshotWindowAtPoint(rawPoint.x, rawPoint.y) : null,
  };
  writeLiveStatus({
    kind: 'click',
    label: `Clicking ${pointLabel(point.x, point.y)}...`,
    x: point.x,
    y: point.y,
  }, { force: true });
}

function onMouseMove(event) {
  if (!mousePress) return;
  const point = toActionPoint(event);
  mousePress.lastX = point.x;
  mousePress.lastY = point.y;
  const dist = Math.hypot(point.x - mousePress.x, point.y - mousePress.y);
  mousePress.maxDistance = Math.max(mousePress.maxDistance || 0, dist);
  if (dist >= CLICK_DRAG_THRESHOLD_PX) {
    mousePress.moved = true;
    writeLiveStatus({
      kind: 'drag',
      label: `Drag ${pointLabel(mousePress.x, mousePress.y)} -> ${pointLabel(point.x, point.y)}...`,
      x: mousePress.x,
      y: mousePress.y,
      x2: point.x,
      y2: point.y,
    });
  }
}

function onMouseUp(event) {
  if (!mousePress) return;
  const now = Date.now();
  const point = toActionPoint(event);
  const press = mousePress;
  mousePress = null;
  const dist = Math.hypot(point.x - press.x, point.y - press.y);
  const durationMs = now - press.time;
  const maxDistance = Math.max(press.maxDistance || 0, dist);
  const fastClickWhileMoving = durationMs <= FAST_CLICK_MAX_MS && maxDistance <= FAST_CLICK_MAX_RELEASE_DISTANCE_PX;

  if ((press.moved || dist >= CLICK_DRAG_THRESHOLD_PX) && !fastClickWhileMoving) {
    writeLiveStatus({
      kind: 'drag',
      label: `Drag ${pointLabel(press.x, press.y)} -> ${pointLabel(point.x, point.y)}...`,
      x: press.x,
      y: press.y,
      x2: point.x,
      y2: point.y,
    }, { force: true });
    pushStep('drag', {
      fromX: press.x,
      fromY: press.y,
      x: point.x,
      y: point.y,
      durationMs: Math.min(5000, Math.max(100, durationMs)),
      downMs: durationMs,
      maxDistance: Math.round(maxDistance),
    }, press.time, now, press.windowSnapshot);
    return;
  }

  // Click. Merge rapid same-spot clicks into a count (double/triple click).
  // event.clicks carries the native click counter for real input, but
  // synthesized input doesn't increment it — so also merge on timing.
  const clicks = Number(event.clicks) || 1;
  const last = steps[steps.length - 1];
  const lastButton = last?.args?.button || 'left';
  if (
    last &&
    last.tool === 'click' &&
    lastButton === press.button &&
    Math.hypot(last.args.x - press.x, last.args.y - press.y) < CLICK_DRAG_THRESHOLD_PX &&
    (clicks > 1 || press.time - prevActionEnd < MULTI_CLICK_GAP_MS)
  ) {
    last.args.count = clicks > 1 ? clicks : (last.args.count || 1) + 1;
    prevActionEnd = now;
    return;
  }
  const args = { x: press.x, y: press.y };
  if (press.button !== 'left') args.button = press.button;
  if (durationMs > 40 || maxDistance >= CLICK_DRAG_THRESHOLD_PX) {
    args.downMs = durationMs;
    args.maxDistance = Math.round(maxDistance);
  }
  writeLiveStatus({
    kind: clicks > 1 ? 'double_click' : 'click',
    label: `${clicks > 1 ? 'Double-clicking' : 'Clicking'} ${pointLabel(press.x, press.y)}...`,
    x: press.x,
    y: press.y,
  }, { force: true });
  pushStep('click', args, press.time, now, press.windowSnapshot);
}

function onWheel(event) {
  const now = Date.now();
  const point = toActionPoint(event);
  flushTyping();
  const axis = event.direction === WheelDirection.HORIZONTAL ? 'horizontal' : 'vertical';
  // libuiohook splits wheel data into rotation (signed direction, usually ±1)
  // and amount (unsigned magnitude per notch); the effective delta is their
  // product. Sign convention: positive = down/right, matching the scroll tool.
  const rotation = (Number(event.rotation) || 0) * Math.max(1, Math.abs(Number(event.amount) || 1));
  if (
    wheel &&
    (wheel.axis !== axis ||
      now - wheel.lastTime > WHEEL_FLUSH_GAP_MS ||
      Math.hypot(point.x - wheel.x, point.y - wheel.y) > WHEEL_FLUSH_MOVE_PX)
  ) {
    flushWheel();
  }
  if (!wheel) {
    wheel = { axis, rotation: 0, x: point.x, y: point.y, startTime: now, lastTime: now };
  }
  wheel.rotation += rotation;
  wheel.lastTime = now;
  writeLiveStatus({
    kind: 'scroll',
    label: `${axis === 'horizontal' ? 'Horizontal scroll' : 'Scrolling'}...`,
    x: point.x,
    y: point.y,
  });
}

function toActionPoint(event) {
  const x = Number(event?.x) || 0;
  const y = Number(event?.y) || 0;
  const scaleX = Number(COORDINATE_SPACE.scaleX) || 1;
  const scaleY = Number(COORDINATE_SPACE.scaleY) || 1;
  return {
    x: Math.round(x / scaleX),
    y: Math.round(y / scaleY),
  };
}

function toRawPoint(event) {
  return {
    x: Math.round(Number(event?.x) || 0),
    y: Math.round(Number(event?.y) || 0),
  };
}

function windowsCoordinateSpace() {
  try {
    const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CortexDisplayMetrics {
  [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr hwnd, IntPtr hdc);
  [DllImport("gdi32.dll")] public static extern int GetDeviceCaps(IntPtr hdc, int index);
}
"@
$hdc = [CortexDisplayMetrics]::GetDC([IntPtr]::Zero)
try {
  $physicalWidth = [CortexDisplayMetrics]::GetDeviceCaps($hdc, 118)
  $physicalHeight = [CortexDisplayMetrics]::GetDeviceCaps($hdc, 117)
} finally {
  [void][CortexDisplayMetrics]::ReleaseDC([IntPtr]::Zero, $hdc)
}
$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
[pscustomobject]@{
  logicalWidth = $bounds.Width
  logicalHeight = $bounds.Height
  physicalWidth = $physicalWidth
  physicalHeight = $physicalHeight
  scaleX = if ($bounds.Width -gt 0) { $physicalWidth / $bounds.Width } else { 1 }
  scaleY = if ($bounds.Height -gt 0) { $physicalHeight / $bounds.Height } else { 1 }
} | ConvertTo-Json -Compress
`;
    const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      timeout: 2000,
      windowsHide: true,
    }).trim();
    const parsed = JSON.parse(raw);
    const scaleX = Number(parsed.scaleX);
    const scaleY = Number(parsed.scaleY);
    return {
      ...parsed,
      rawInput: 'physical',
      savedActions: 'logical',
      scaleX: Number.isFinite(scaleX) && scaleX > 0 ? scaleX : 1,
      scaleY: Number.isFinite(scaleY) && scaleY > 0 ? scaleY : 1,
    };
  } catch {
    return { rawInput: 'unknown', savedActions: 'logical', scaleX: 1, scaleY: 1 };
  }
}

const skippedKeycodes = new Set();
let lastLiveWriteAt = 0;
let liveIdleTimer = null;

function writeJsonAtomic(file, payload) {
  const text = JSON.stringify(payload);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (err) {
      if (process.platform === 'win32' && (err?.code === 'EPERM' || err?.code === 'EACCES')) {
        try {
          fs.rmSync(file, { force: true });
          fs.renameSync(tmp, file);
          return;
        } catch {}
      } else {
        throw err;
      }
    }
  }
  fs.writeFileSync(file, text);
  try {
    fs.rmSync(tmp, { force: true });
  } catch {}
}

function normalizeWindowSnapshot(win) {
  if (process.platform !== 'win32' || !win?.bounds) return win;
  const scaleX = Number(COORDINATE_SPACE.scaleX) || 1;
  const scaleY = Number(COORDINATE_SPACE.scaleY) || 1;
  if (Math.abs(scaleX - 1) < 0.01 && Math.abs(scaleY - 1) < 0.01) return win;
  return {
    ...win,
    bounds: {
      x: Math.round(Number(win.bounds.x) / scaleX),
      y: Math.round(Number(win.bounds.y) / scaleY),
      width: Math.round(Number(win.bounds.width) / scaleX),
      height: Math.round(Number(win.bounds.height) / scaleY),
    },
  };
}

function isHudStopClick(event, point) {
  if (process.platform !== 'win32') return false;
  const hud = readHudBounds();
  if (!hud) return false;
  const rawPoint = { x: Number(event?.x) || 0, y: Number(event?.y) || 0 };
  if (hud.stopBounds || hud.physicalStopBounds) {
    return pointInBounds(point, hud.stopBounds, 8) ||
      pointInBounds(rawPoint, hud.physicalStopBounds, 8);
  }
  return pointInBounds(point, hud.bounds, 8) ||
    pointInBounds(rawPoint, hud.physicalBounds, 8);
}

function readHudBounds() {
  try {
    const hud = JSON.parse(fs.readFileSync(HUD_BOUNDS_FILE, 'utf8'));
    if (!hud || typeof hud !== 'object') return null;
    if (typeof hud.updatedAt !== 'number' || Date.now() - hud.updatedAt > 5000) return null;
    return hud;
  } catch {
    return null;
  }
}

function pointInBounds(point, bounds, margin = 0) {
  const x = Number(point?.x);
  const y = Number(point?.y);
  const left = Number(bounds?.x) - margin;
  const top = Number(bounds?.y) - margin;
  const right = Number(bounds?.x) + Number(bounds?.width) + margin;
  const bottom = Number(bounds?.y) + Number(bounds?.height) + margin;
  if (![x, y, left, top, right, bottom].every(Number.isFinite)) return false;
  return x >= left && x <= right && y >= top && y <= bottom;
}

function scheduleLiveIdle() {
  if (liveIdleTimer) clearTimeout(liveIdleTimer);
  liveIdleTimer = setTimeout(() => {
    if (!finalized) writeLiveStatus({ kind: 'idle', label: 'Recording...' }, { force: true });
  }, LIVE_IDLE_AFTER_MS);
  liveIdleTimer.unref?.();
}

function writeLiveStatus(action, { force = false } = {}) {
  if (finalized) return;
  const now = Date.now();
  if (!force && now - lastLiveWriteAt < LIVE_WRITE_MIN_GAP_MS) {
    scheduleLiveIdle();
    return;
  }
  try {
    fs.mkdirSync(DIR, { recursive: true });
    writeJsonAtomic(LIVE_FILE, {
      mode: 'recording',
      updatedAt: now,
      action,
      recordingName: NAME,
    });
    lastLiveWriteAt = now;
  } catch (err) {
    process.stderr.write(`recorder: live status write failed: ${err.message}\n`);
  }
  scheduleLiveIdle();
}

function clearLiveStatus() {
  if (liveIdleTimer) clearTimeout(liveIdleTimer);
  liveIdleTimer = null;
  try {
    fs.unlinkSync(LIVE_FILE);
  } catch {}
}

function previewText(value, max = 28) {
  const clean = String(value || '').replace(/\s+/g, ' ');
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 3))}...`;
}

function pointLabel(x, y) {
  return `(${Math.round(Number(x) || 0)},${Math.round(Number(y) || 0)})`;
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------
function writeState(state) {
  const payload = {
    pid: process.pid,
    name: NAME,
    startedAt: new Date(startedAt).toISOString(),
    ...state,
  };
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(payload, null, 2));
  } catch (err) {
    process.stderr.write(`recorder: state write failed: ${err.message}\n`);
  }
}

let finalizing = false;
async function finalize(reason) {
  if (finalized || finalizing) return;
  finalizing = true;
  try {
    // Flush in-flight buffers first (their pushes must precede the flag).
    if (mousePress) {
      onMouseUp({ x: mousePress.lastX, y: mousePress.lastY, clicks: 1 });
    }
    flushAll();
    for (const entry of heldModifiers.values()) {
      if (entry.emittedHold) pushStep('hold_key', { key: entry.token, action: 'up' }, Date.now());
    }
    heldModifiers.clear();
    await settleWindowSnapshots();
    finalized = true;

    const endedAt = Date.now();
    const recording = {
      version: 1,
      name: NAME,
      createdAt: new Date(startedAt).toISOString(),
      endedAt: new Date(endedAt).toISOString(),
      durationMs: endedAt - startedAt,
      platform: process.platform,
      stopReason: reason,
      meta: {
      keyboardLayoutAssumed: 'US',
      skippedKeycodes: [...skippedKeycodes],
      primaryWindow: primaryWindowSample(),
      coordinateSpace: COORDINATE_SPACE,
      note: 'Steps are computer-control tool calls; the tail may include actions the user took to stop the recording.',
    },
      steps,
    };

    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(recording, null, 2));
    writeState({
      status: 'done',
      file: OUTPUT_FILE,
      stepCount: steps.length,
      durationMs: recording.durationMs,
      stopReason: reason,
      endedAt: recording.endedAt,
    });
  } catch (err) {
    finalized = true;
    writeState({ status: 'error', error: err.message });
  }

  clearLiveStatus();
  try {
    fs.unlinkSync(STOP_FILE);
  } catch {}
  // uIOhook.stop() can hang on macOS when Accessibility/Input Monitoring are
  // denied. This child exists only for one recording, and all state is already
  // persisted, so exit directly instead of risking a detached orphan process.
  process.exit(0);
}

function parseArgs(args) {
  const out = {};
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--dir') out.dir = args[++i];
    else if (args[i] === '--name') out.name = args[++i];
    else if (args[i] === '--max-minutes') out.maxMinutes = args[++i];
  }
  return out;
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

function defaultName() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `recording-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

fs.mkdirSync(DIR, { recursive: true });
try {
  fs.unlinkSync(STOP_FILE); // stale sentinel from a previous run must not stop us instantly
} catch {}
try {
  fs.unlinkSync(LIVE_FILE);
} catch {}

function crashState(err) {
  if (finalized) return;
  finalized = true;
  writeState({ status: 'error', error: err?.message || String(err || 'recorder crashed') });
  clearLiveStatus();
}

process.once('uncaughtException', (err) => {
  crashState(err);
  process.stderr.write(`recorder: uncaught exception: ${err?.stack || err}\n`);
  process.exit(1);
});
process.once('unhandledRejection', (err) => {
  crashState(err);
  process.stderr.write(`recorder: unhandled rejection: ${err?.stack || err}\n`);
  process.exit(1);
});

uIOhook.on('keydown', wrap(onKeyDown));
uIOhook.on('keyup', wrap(onKeyUp));
uIOhook.on('mousedown', wrap(onMouseDown));
uIOhook.on('mousemove', wrap(onMouseMove));
uIOhook.on('mouseup', wrap(onMouseUp));
uIOhook.on('wheel', wrap(onWheel));

function wrap(handler) {
  return (event) => {
    if (finalized) return;
    try {
      handler(event);
    } catch (err) {
      process.stderr.write(`recorder: handler error: ${err.message}\n`);
    }
  };
}

try {
  uIOhook.start();
} catch (err) {
  writeState({ status: 'error', error: `input hook failed to start: ${err.message}` });
  process.stderr.write(`recorder: ${err.message}\n`);
  process.exit(1);
}

writeState({ status: 'recording' });
writeLiveStatus({ kind: 'idle', label: 'Recording...' }, { force: true });

const watcher = setInterval(() => {
  if (fs.existsSync(STOP_FILE)) {
    clearInterval(watcher);
    finalize('stop requested');
    return;
  }
  if (Date.now() - startedAt >= MAX_DURATION_MS) {
    clearInterval(watcher);
    finalize('max duration reached');
  }
}, 150);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => finalize(signal));
}
