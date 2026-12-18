#!/usr/bin/env node
/**
 * Computer-control MCP server (stdio).
 *
 * Exposes mouse / keyboard / screen tools so a CLI agent (Claude or Codex) can
 * drive the local desktop — the same capability Claude Desktop gets from an MCP
 * connector, but registered at CLI scope so it's reachable by headless runs too.
 *
 * Every input/screen tool can run on one of two backends, chosen per call via the
 * `backend` argument so the agent picks the best tool for the job:
 *   - "nutjs" (default): native, fast, no extra process.
 *   - "pyautogui": Python's PyAutoGUI, driven through a long-lived helper daemon
 *     (scripts/computer-mcp/pyautogui_daemon.py). Cross-platform and handy when nut.js
 *     misbehaves for a given app, but heavier.
 * Screenshots on the nut.js path shell out to the OS-native capture tool
 * (macOS screencapture, Windows PowerShell/System.Drawing); the pyautogui path
 * uses PyAutoGUI/Pillow.
 *
 * Either way, requires the spawning app to hold macOS Accessibility (input) and
 * Screen Recording (screenshot) permissions — without them the calls run but do
 * nothing / return a black frame.
 *
 * Registered per-spawn by the engines (see lib/computer-control.ts), so it
 * isn't loaded unless the current session opted into computer control.
 */
import '../action-log/tap.mjs';
import { patchRecordingStep } from './recording-patch.mjs';
import { announceTool } from './computer-caption.mjs';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';
import { execFile, spawn } from 'child_process';

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

import { mouse, keyboard, screen, Point, Button, Key, clipboard, getActiveWindow } from '@nut-tree-fork/nut-js';
import {
  MODIFIERS,
  getActiveApplicationName,
  openApplication,
  platformDetails,
  takeScreenshot,
} from './platform.mjs';
import { resolveCuaCapability } from './cua-capability.mjs';
import { createScreenshotGate, screenshotKey } from './screenshot-gate.mjs';
import { readCache, ensurePublisher, frameIsFresh } from './screen-stream-cache.mjs';
import { SCREEN_LOOP_RULES } from './loop-rules.mjs';
import { resolveDeadlineMs, withToolDeadline } from './tool-deadline.mjs';
import { appendChainedLine, elapsedMs } from './audit-chain.mjs';
import { GUARD_RUNNING, guardRefusalMessage, readGuardState } from './guard-state.mjs';
import { describeReplayFailure, formatReplayFailure } from './replay-heal.mjs';
import { resolveCuaTool, isMutatingCuaAction } from './cua-schema.mjs';
import { providerCanMutateCua } from './cua-policy.mjs';
import { handleCuaTool } from './cua-bridge.mjs';

// Snappy, but not instant — a little delay keeps synthesized input reliable.
mouse.config.autoDelayMs = 2;
keyboard.config.autoDelayMs = 2;

const BUTTONS = { left: Button.LEFT, right: Button.RIGHT, middle: Button.MIDDLE };
// Change-gated screenshots (PLAN.md step 2): repeat captures of identical
// pixels answer with a short marker instead of the full image.
const screenshotGate = createScreenshotGate();

// Voice-turn smoothness (Skydive-style stream): full-screen captures prefer
// the warm frame from the shared screen stream instead of paying ~400 ms
// for a fresh screencapture. Region/display captures bypass the stream.
// The publisher is ensured lazily and best-effort; any failure falls back
// to a direct capture.
// A warm frame is only trustworthy if it was captured after the last input the
// agent sent. The publisher runs at ~2 fps, so right after a click or key press
// the cached frame usually still shows the old screen. Frame mtime is when the
// write finished, so allow for the capture itself before trusting it.
let lastMutationAt = 0;

function readWarmScreenshot(args) {
  if (args?.region != null || args?.display != null) return null;
  // The warm frame is a plain full-size capture; explicit format/size asks go direct.
  if (args?.format === 'png' || args?.maxWidth != null) return null;
  try {
    ensurePublisher();
    const cached = readCache();
    if (!cached || !frameIsFresh(cached, lastMutationAt)) return null;
    return cached.bytes.toString('base64');
  } catch {
    return null;
  }
}

function gatedScreenshotResult(data, args) {
  const key = screenshotKey({ display: args?.display, region: args?.region });
  if (!screenshotGate.check(key, Buffer.from(data, 'base64')).changed) {
    return { content: [{ type: 'text', text: JSON.stringify({ unchanged: true }) }] };
  }
  // base64 of a JPEG always starts "/9j/"; everything else is PNG.
  return { content: [{ type: 'image', data, mimeType: data.startsWith('/9j/') ? 'image/jpeg' : 'image/png' }] };
}
const MAX_WAIT_MS = 10_000;
const STUCK_INPUT_RELEASE_MS = 30_000;
const STOP_FILE_MAX_AGE_MS = 10 * 60 * 1000;
const RATE_LIMIT_SECOND = 10;
const RATE_LIMIT_MINUTE = 300;
const SESSION_ID = process.env.CC_SESSION_ID || 'unscoped';
const LOG_DIR = process.env.CC_LOG_DIR || path.join(os.homedir(), '.cortex', 'logs');
const STOP_FILE = process.env.CC_STOP_FILE || path.join(os.homedir(), '.cortex', 'computer-control.stop');
const RECORDINGS_DIR = process.env.CC_RECORDINGS_DIR || path.join(os.homedir(), '.cortex', 'recordings');
const ACTION_PROXY_URL = process.env.CC_ACTION_PROXY_URL || '';
const CUA_AVAILABLE = resolveCuaCapability();
const CUA_IMAGE_POLICY = process.env.CC_IMAGE_POLICY || 'ax-only';
const CUA_BRIDGE_TOKEN = process.env.CC_CUA_BRIDGE_TOKEN || '';
// Stage F: flag-gated off by default; every layer between here and the
// Electron loopback bridge re-checks this independently rather than trusting
// a single upstream flag (see cua-policy.mjs / cua-driver-protocol.js).
const CUA_MUTATION_ENABLED = process.env.CC_CUA_MUTATION_ENABLED === '1';
const CUA_PROVIDER = process.env.CC_PROVIDER || '';
const CUA_PROVIDER_CAN_MUTATE = providerCanMutateCua(CUA_PROVIDER);
const CUA_TOOL = resolveCuaTool({ mutationEnabled: CUA_MUTATION_ENABLED, providerCanMutate: CUA_PROVIDER_CAN_MUTATE });
const RECORDER_STATE_FILE = path.join(RECORDINGS_DIR, '.recorder-state.json');
const RECORDER_STOP_FILE = path.join(RECORDINGS_DIR, '.recorder-stop');
const RECORDER_LOG_FILE = path.join(RECORDINGS_DIR, '.recorder.log');
const MACRO_LIVE_FILE = path.join(RECORDINGS_DIR, '.macro-live.json');
const REPLAY_STATE_FILE = path.join(RECORDINGS_DIR, '.replay-state.json');

const MUTATING_TOOLS = new Set([
  'move_mouse',
  'click',
  'double_click',
  'drag',
  'scroll',
  'type_text',
  'press_key',
  'mouse_down',
  'mouse_up',
  'hold_key',
  'write_clipboard',
  'open_application',
  'start_recording',
  'stop_recording',
  'replay_recording',
  'rename_recording',
  'patch_recording_step',
  'delete_recording',
]);

const mutateTimestamps = [];

// Named keys the agent can press, plus the modifier tokens used in combos like
// "cmd+shift+4". Anything else is treated as a literal single character.
const KEYS = {
  enter: Key.Enter, return: Key.Enter, tab: Key.Tab, escape: Key.Escape, esc: Key.Escape,
  space: Key.Space, backspace: Key.Backspace, delete: Key.Delete, up: Key.Up, down: Key.Down,
  left: Key.Left, right: Key.Right, home: Key.Home, end: Key.End, pageup: Key.PageUp,
  pagedown: Key.PageDown, insert: Key.Insert, printscreen: Key.Print, print: Key.Print,
  menu: Key.Menu,
};
for (let i = 1; i <= 12; i += 1) KEYS[`f${i}`] = Key[`F${i}`];
for (const letter of 'abcdefghijklmnopqrstuvwxyz') KEYS[letter] = Key[letter.toUpperCase()];
for (let i = 0; i <= 9; i += 1) KEYS[String(i)] = Key[`Num${i}`];
Object.assign(KEYS, {
  '`': Key.Grave,
  '-': Key.Minus,
  '=': Key.Equal,
  '[': Key.LeftBracket,
  ']': Key.RightBracket,
  '\\': Key.Backslash,
  ';': Key.Semicolon,
  "'": Key.Quote,
  ',': Key.Comma,
  '.': Key.Period,
  '/': Key.Slash,
});

function resolveKeyToken(token) {
  const t = String(token).trim().toLowerCase();
  if (t in MODIFIERS) return MODIFIERS[t];
  if (t in KEYS) return KEYS[t];
  // Single printable char (a, 1, /) — nut.js types these via keyboard.type.
  return null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

function normalizeButtonName(value) {
  const name = String(value || 'left').toLowerCase();
  if (name === 'left' || name === 'right' || name === 'middle') return name;
  throw new Error(`Unknown mouse button: "${value}"`);
}

function clickCount(value) {
  return Math.max(1, Math.min(5, Math.round(Number(value ?? 1) || 1)));
}

function delayMs(value, fallback, max = 10_000) {
  return Math.max(0, Math.min(max, Number(value ?? fallback) || 0));
}

function stepsCount(value) {
  return Math.max(2, Math.min(200, Math.round(Number(value ?? 20) || 20)));
}

function hasXY(args, xKey = 'x', yKey = 'y') {
  return typeof args[xKey] === 'number' && typeof args[yKey] === 'number';
}

function requireXYPair(args, xKey, yKey) {
  if ((typeof args[xKey] === 'number') !== (typeof args[yKey] === 'number')) {
    throw new Error(`${xKey} and ${yKey} must be provided together`);
  }
}

function requiredKeyToken(key) {
  const token = String(key || '').trim();
  if (!token) throw new Error('key is required');
  const resolved = resolveKeyToken(token);
  if (resolved === null) throw new Error(`Unknown key token for hold_key: "${token}"`);
  return { token: token.toLowerCase(), resolved };
}

function redactArgs(name, args) {
  const out = { ...(args || {}) };
  for (const key of ['text']) {
    if (typeof out[key] === 'string') {
      out[key] = out[key].length > 20 ? `${out[key].slice(0, 20)}...` : out[key];
      out[`${key}Length`] = String(args[key]).length;
    }
  }
  if (name === 'type_text' || name === 'write_clipboard') {
    out.redacted = true;
  }
  if (name === 'computer_use') {
    if (typeof out.text === 'string') { out.textLength = out.text.length; delete out.text; }
    for (const key of ['label', 'ax', 'title', 'keyCombo']) {
      if (typeof out[key] === 'string') { out[`${key}Length`] = out[key].length; delete out[key]; }
    }
  }
  return out;
}

function appendAuditLine(name, args, outcome) {
  const entry = {
    ts: new Date().toISOString(),
    session: SESSION_ID,
    tool: name,
    backend: args?.backend || 'nutjs',
    args: redactArgs(name, args),
    ...outcome,
  };
  try {
    appendChainedLine(path.join(LOG_DIR, 'computer-control.jsonl'), entry);
  } catch (err) {
    process.stderr.write(`[computer-control] audit log failed: ${err.message}\n`);
  }
}

function stopFileActive() {
  try {
    const stat = fs.statSync(STOP_FILE);
    return Date.now() - stat.mtimeMs <= STOP_FILE_MAX_AGE_MS;
  } catch {
    return false;
  }
}

function writeStopFile(reason) {
  try {
    fs.mkdirSync(path.dirname(STOP_FILE), { recursive: true });
    fs.writeFileSync(STOP_FILE, JSON.stringify({
      ts: new Date().toISOString(),
      session: SESSION_ID,
      reason,
    }, null, 2));
  } catch (err) {
    process.stderr.write(`[computer-control] stop file write failed: ${err.message}\n`);
  }
}

function checkRateLimit() {
  const now = Date.now();
  while (mutateTimestamps.length && now - mutateTimestamps[0] > 60_000) mutateTimestamps.shift();
  const lastSecond = mutateTimestamps.filter((ts) => now - ts <= 1000).length;
  if (lastSecond >= RATE_LIMIT_SECOND || mutateTimestamps.length >= RATE_LIMIT_MINUTE) {
    throw new Error('computer-control mutating action rate limit exceeded');
  }
  mutateTimestamps.push(now);
}

async function checkFailsafeCorner() {
  try {
    const pos = await mouse.getPosition();
    if (pos.x <= 0 && pos.y <= 0) {
      writeStopFile('failsafe corner');
      throw new Error('user aborted via failsafe corner');
    }
  } catch (err) {
    if (err?.message === 'user aborted via failsafe corner') throw err;
    // Cursor reads can fail before OS permissions are granted; do not convert
    // that preflight failure into a hard block for unrelated tool calls.
  }
}

async function guardMutatingTool(_name, args = {}) {
  const guard = readGuardState(STOP_FILE, STOP_FILE_MAX_AGE_MS);
  if (guard.state !== GUARD_RUNNING) throw new Error(guardRefusalMessage(guard));
  checkRateLimit();
  if (ACTION_PROXY_URL && args.backend !== 'pyautogui') return;
  await checkFailsafeCorner();
}

const TOOLS = [
  {
    name: 'get_screen_size',
    description: 'Get the primary screen size in pixels.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_cursor_position',
    description: 'Get the current mouse cursor position in pixels.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'screenshot',
    description: `Capture the screen and return it as an image (JPEG on macOS, PNG elsewhere) so you can see the desktop. Optional region crops to x/y/width/height; maxWidth downsizes (click coordinates then scale by the same factor); format "png" forces lossless. A repeat capture can answer unchanged instead of the image. ${SCREEN_LOOP_RULES}`,
    inputSchema: {
      type: 'object',
      properties: {
        region: {
          type: 'object',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            width: { type: 'number' },
            height: { type: 'number' },
          },
          required: ['x', 'y', 'width', 'height'],
        },
        display: { type: 'number', description: 'Optional display id where supported.' },
        format: { type: 'string', enum: ['jpeg', 'png'], description: 'macOS only. Default jpeg (much smaller); png is lossless.' },
        maxWidth: { type: 'number', description: 'macOS only. Downsize to this pixel width (200-8000) to cut image size.' },
      },
    },
  },
  {
    name: 'batch',
    description: 'Run several computer tools in ONE call (one model turn instead of many). steps run in order and stop at the first error; each step is {tool, args}. Only the last image produced is returned, plus one short text line per step. Set screenshotAfter to append a final screenshot. Prefer this for known sequences such as click, type_text, press_key. Do not nest batch or use recording tools.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: {
            type: 'object',
            properties: {
              tool: { type: 'string', description: 'Any computer tool name except batch and recording tools.' },
              args: { type: 'object' },
            },
            required: ['tool'],
          },
        },
        screenshotAfter: { type: 'boolean', description: 'Append a final screenshot after the last step.' },
      },
      required: ['steps'],
    },
  },
  {
    name: 'move_mouse',
    description: 'Move the mouse cursor to absolute screen coordinates (pixels).',
    inputSchema: {
      type: 'object',
      properties: { x: { type: 'number' }, y: { type: 'number' } },
      required: ['x', 'y'],
    },
  },
  {
    name: 'click',
    description: 'Click a mouse button at the current position (optionally move there first).',
    inputSchema: {
      type: 'object',
      properties: {
        button: { type: 'string', enum: ['left', 'right', 'middle'], default: 'left' },
        x: { type: 'number', description: 'Optional: move here before clicking.' },
        y: { type: 'number', description: 'Optional: move here before clicking.' },
        count: { type: 'number', default: 1, description: 'Number of clicks, e.g. 2 for double-click or 3 for triple-click.' },
      },
    },
  },
  {
    name: 'double_click',
    description: 'Double-click the left mouse button (optionally move there first).',
    inputSchema: {
      type: 'object',
      properties: { x: { type: 'number' }, y: { type: 'number' } },
    },
  },
  {
    name: 'drag',
    description: 'Smoothly drag from the current position or optional fromX/fromY to the target coordinates.',
    inputSchema: {
      type: 'object',
      properties: {
        fromX: { type: 'number', description: 'Optional: move here before starting the drag.' },
        fromY: { type: 'number', description: 'Optional: move here before starting the drag.' },
        x: { type: 'number' },
        y: { type: 'number' },
        durationMs: { type: 'number', default: 300 },
        steps: { type: 'number', default: 20 },
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'scroll',
    description: 'Scroll at the current cursor position, or move to x/y first. Positive amount = down/right, negative = up/left.',
    inputSchema: {
      type: 'object',
      properties: {
        amount: { type: 'number', default: 3 },
        axis: { type: 'string', enum: ['vertical', 'horizontal'], default: 'vertical' },
        x: { type: 'number', description: 'Optional: move here before scrolling.' },
        y: { type: 'number', description: 'Optional: move here before scrolling.' },
      },
      required: ['amount'],
    },
  },
  {
    name: 'type_text',
    description: 'Type a string at the current keyboard focus.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        perCharDelayMs: { type: 'number', description: 'Optional delay between characters for apps that drop fast input.' },
      },
      required: ['text'],
    },
  },
  {
    name: 'press_key',
    description:
      'Press a key or combo, e.g. "enter", "escape", "cmd+c", "ctrl+a", "win". Modifiers: cmd/meta (macOS), win (Windows), super (Linux), ctrl, alt/option, shift.',
    inputSchema: {
      type: 'object',
      properties: { key: { type: 'string' } },
      required: ['key'],
    },
  },
  {
    name: 'mouse_down',
    description: 'Press and hold a mouse button, optionally moving to x/y first. Held buttons auto-release after 30 seconds.',
    inputSchema: {
      type: 'object',
      properties: {
        button: { type: 'string', enum: ['left', 'right', 'middle'], default: 'left' },
        x: { type: 'number' },
        y: { type: 'number' },
      },
    },
  },
  {
    name: 'mouse_up',
    description: 'Release a held mouse button, optionally moving to x/y first.',
    inputSchema: {
      type: 'object',
      properties: {
        button: { type: 'string', enum: ['left', 'right', 'middle'], default: 'left' },
        x: { type: 'number' },
        y: { type: 'number' },
      },
    },
  },
  {
    name: 'hold_key',
    description: 'Press or release a single held key. Held keys auto-release after 30 seconds.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string' },
        action: { type: 'string', enum: ['down', 'up'] },
      },
      required: ['key', 'action'],
    },
  },
  {
    name: 'read_clipboard',
    description: 'Read current text content from the system clipboard.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'write_clipboard',
    description: 'Write text to the system clipboard.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
    },
  },
  {
    name: 'open_application',
    description: 'Open or activate an application by name.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    },
  },
  {
    name: 'get_active_window',
    description: 'Get the active window title and bounds when available.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'wait',
    description: 'Wait for animations or app launches. Capped at 10000 ms.',
    inputSchema: {
      type: 'object',
      properties: { ms: { type: 'number' } },
      required: ['ms'],
    },
  },
  {
    name: 'list_displays',
    description: 'List known displays. Phase 2 currently reports the primary display.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'start_recording',
    description:
      'Start recording the USER\'s own mouse/keyboard actions into a named, replayable recording. ' +
      'Runs as a detached background recorder that keeps capturing after your turn ends — start it, ' +
      'then tell the user to perform their actions and ask you to stop when done. ' +
      'Auto-stops after maxMinutes (default 15).',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Optional recording name (slugified). Defaults to a timestamp.' },
        maxMinutes: { type: 'number', description: 'Auto-stop after this many minutes (1-60, default 15).' },
      },
    },
  },
  {
    name: 'stop_recording',
    description:
      'Stop the active action recording and save it. The tail may contain the actions the user took ' +
      'to come back and ask you to stop — mention that they can be skipped on replay with fromStep/toStep.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Optional: rename the recording when saving.' },
      },
    },
  },
  {
    name: 'list_recordings',
    description: 'List saved action recordings with step counts and durations.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_recording',
    description:
      'Get a saved recording as JSON. Steps are computer-control tool calls ' +
      '({ delayMs, tool, args }) — you can replay them literally with replay_recording, or read them ' +
      'and re-execute/adapt individual steps with the normal tools if the screen state has changed.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    },
  },
  {
    name: 'replay_recording',
    description:
      'Replay a saved recording by synthesizing its steps in order with their recorded timing. ' +
      'Aborts on the first failing step (the error includes the step number so you can adapt via get_recording). ' +
      'The screen must be in a similar state as when recorded — coordinates are absolute.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        speed: { type: 'number', default: 1, description: 'Timing multiplier 0.25-4. 2 = twice as fast.' },
        fromStep: { type: 'number', description: '1-based first step to replay (default 1).' },
        toStep: { type: 'number', description: '1-based last step to replay (default last).' },
      },
      required: ['name'],
    },
  },
  {
    name: 'delete_recording',
    description: 'Delete a saved action recording.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    },
  },
  {
    name: 'rename_recording',
    description: 'Rename a saved action recording. Updates both the file slug and the recording name used by replay_recording.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Current recording name.' },
        newName: { type: 'string', description: 'New recording name. It will be slugified.' },
      },
      required: ['name', 'newName'],
    },
  },
  {
    name: 'patch_recording_step',
    description: 'Edit one recorded step in place (1-based step number): shallow-merge new args into the step args and stamp edited provenance. Use after a failed replay to fix the step instead of re-recording.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Recording name.' },
        step: { type: 'number', description: '1-based step number to patch (see get_recording).' },
        args: { type: 'object', description: 'New args, shallow-merged into the step args.' },
        note: { type: 'string', description: 'Why this step was edited (stored as edited.note).' },
      },
      required: ['name', 'step'],
    },
  },
];

// Every tool accepts an optional `backend` so the agent can pick the best tool
// per call. Inject it once rather than repeating it in each schema above.
const BACKEND_PROP = {
  type: 'string',
  enum: ['nutjs', 'pyautogui'],
  default: 'nutjs',
  description:
    'Which backend to use. "nutjs" (default) is native and fast; "pyautogui" routes through Python PyAutoGUI — try it when nut.js misbehaves for a given app.',
};
for (const tool of TOOLS) {
  tool.inputSchema.properties = { ...tool.inputSchema.properties, backend: BACKEND_PROP };
}

async function pressCombo(spec) {
  const tokens = String(spec).split('+').map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) throw new Error('Empty key spec');

  // A single literal character (no modifiers) → just type it.
  if (tokens.length === 1 && resolveKeyToken(tokens[0]) === null) {
    await keyboard.type(tokens[0]);
    return;
  }

  const modifierKeys = [];
  const keyKeys = [];
  for (const token of tokens) {
    const key = resolveKeyToken(token);
    if (key === null) throw new Error(`Unknown key token: "${token}"`);
    if (token.toLowerCase() in MODIFIERS) modifierKeys.push(key);
    else keyKeys.push(key);
  }

  if (keyKeys.length === 0) {
    await keyboard.pressKey(...modifierKeys);
    await sleep(90);
    await keyboard.releaseKey(...modifierKeys.reverse());
    return;
  }
  if (keyKeys.length > 1) throw new Error(`Key combo must contain one non-modifier key: "${spec}"`);

  if (modifierKeys.length > 0) await keyboard.pressKey(...modifierKeys);
  try {
    await keyboard.pressKey(keyKeys[0]);
    await keyboard.releaseKey(keyKeys[0]);
  } finally {
    if (modifierKeys.length > 0) await keyboard.releaseKey(...modifierKeys.reverse());
  }
}

// ---------------------------------------------------------------------------
// PyAutoGUI backend — a long-lived Python helper spoken to over newline-JSON.
// Started lazily on first use; respawned automatically if it dies.
// ---------------------------------------------------------------------------
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PY_DAEMON = path.join(HERE, 'pyautogui_daemon.py');
const PY_VENV_BIN = process.platform === 'win32'
  ? path.join(HERE, '.venv', 'Scripts', 'python.exe')
  : path.join(HERE, '.venv', 'bin', 'python3');

function canExecute(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function resolvePyBin() {
  if (process.env.PYAUTOGUI_PYTHON) return process.env.PYAUTOGUI_PYTHON;
  if (canExecute(PY_VENV_BIN)) return PY_VENV_BIN;
  return process.platform === 'win32' ? 'python' : 'python3';
}

const PY_BIN = resolvePyBin();
const PY_REQUEST_TIMEOUT_MS = 30_000;

let pyProc = null;
let pyBuf = '';
let pySeq = 0;
const pyPending = new Map(); // id -> { resolve, reject, timer }

function rejectAllPending(err) {
  for (const { reject, timer } of pyPending.values()) {
    clearTimeout(timer);
    reject(err);
  }
  pyPending.clear();
}

function ensurePyProc() {
  if (pyProc) return pyProc;
  const bin = PY_BIN;
  pyProc = spawn(bin, [PY_DAEMON], { stdio: ['pipe', 'pipe', 'pipe'] });

  pyProc.stdout.on('data', (chunk) => {
    pyBuf += chunk.toString('utf8');
    let nl;
    while ((nl = pyBuf.indexOf('\n')) >= 0) {
      const line = pyBuf.slice(0, nl);
      pyBuf = pyBuf.slice(nl + 1);
      if (!line.trim()) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue; // ignore non-JSON noise
      }
      const pending = pyPending.get(msg.id);
      if (!pending) continue;
      clearTimeout(pending.timer);
      pyPending.delete(msg.id);
      if (msg.ok) pending.resolve(msg.result ?? {});
      else pending.reject(new Error(msg.error || 'pyautogui error'));
    }
  });

  // Surface daemon stderr (e.g. a missing pyautogui) without crashing the server.
  pyProc.stderr.on('data', (chunk) => {
    process.stderr.write(`[pyautogui] ${chunk}`);
  });

  const onGone = (info) => {
    pyProc = null;
    pyBuf = '';
    rejectAllPending(new Error(`pyautogui backend exited (${info})`));
  };
  pyProc.on('exit', (code) => onGone(`code ${code}`));
  pyProc.on('error', (err) => onGone(err.message));

  return pyProc;
}

function pyCall(action, payload = {}) {
  const proc = ensurePyProc();
  const id = ++pySeq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pyPending.delete(id);
      reject(new Error(`pyautogui ${action} timed out`));
    }, PY_REQUEST_TIMEOUT_MS);
    pyPending.set(id, { resolve, reject, timer });
    try {
      proc.stdin.write(JSON.stringify({ id, action, ...payload }) + '\n');
    } catch (e) {
      clearTimeout(timer);
      pyPending.delete(id);
      reject(e);
    }
  });
}

const SHARED_TOOLS = new Set([
  'read_clipboard',
  'write_clipboard',
  'open_application',
  'get_active_window',
  'wait',
  'list_displays',
]);

const pressedButtons = new Map();
const pressedKeys = new Map();
let stuckReleaseTimer = null;

function armStuckInputTimer() {
  if (stuckReleaseTimer) clearTimeout(stuckReleaseTimer);
  if (pressedButtons.size === 0 && pressedKeys.size === 0) {
    stuckReleaseTimer = null;
    return;
  }
  stuckReleaseTimer = setTimeout(() => {
    releaseAllPressed('timeout').catch((err) => {
      process.stderr.write(`[computer-control] failed to release stuck input: ${err.message}\n`);
    });
  }, STUCK_INPUT_RELEASE_MS);
  stuckReleaseTimer.unref?.();
}

function pressedId(backend, value) {
  return `${backend}:${String(value).toLowerCase()}`;
}

async function releaseTrackedButton(entry) {
  if (entry.backend === 'pyautogui') {
    await pyCall('mouse_up', { button: entry.button });
    return;
  }
  await mouse.releaseButton(BUTTONS[entry.button]);
}

async function releaseTrackedKey(entry) {
  if (entry.backend === 'pyautogui') {
    await pyCall('hold_key', { key: entry.key, action: 'up' });
    return;
  }
  const { resolved } = requiredKeyToken(entry.key);
  await keyboard.releaseKey(resolved);
}

async function releaseAllPressed(_reason = 'cleanup') {
  const buttons = [...pressedButtons.values()];
  const keys = [...pressedKeys.values()];
  pressedButtons.clear();
  pressedKeys.clear();
  if (stuckReleaseTimer) clearTimeout(stuckReleaseTimer);
  stuckReleaseTimer = null;
  await Promise.allSettled([
    ...buttons.map((entry) => releaseTrackedButton(entry)),
    ...keys.map((entry) => releaseTrackedKey(entry)),
  ]);
}

function trackButton(backend, button) {
  pressedButtons.set(pressedId(backend, button), { backend, button });
  armStuckInputTimer();
}

function untrackButton(backend, button) {
  pressedButtons.delete(pressedId(backend, button));
  armStuckInputTimer();
}

function trackKey(backend, key) {
  pressedKeys.set(pressedId(backend, key), { backend, key });
  armStuckInputTimer();
}

function untrackKey(backend, key) {
  pressedKeys.delete(pressedId(backend, key));
  armStuckInputTimer();
}

function touchStuckInputTimer() {
  if (pressedButtons.size || pressedKeys.size) armStuckInputTimer();
}

async function handleSharedTool(name, args) {
  switch (name) {
    case 'read_clipboard': {
      const text = await clipboard.getContent();
      return { content: [{ type: 'text', text: JSON.stringify({ text }) }] };
    }
    case 'write_clipboard': {
      await clipboard.setContent(String(args.text ?? ''));
      return { content: [{ type: 'text', text: `Wrote ${String(args.text ?? '').length} chars to clipboard` }] };
    }
    case 'open_application': {
      await openApplication(args.name);
      return { content: [{ type: 'text', text: `Opened ${args.name}` }] };
    }
    case 'get_active_window': {
      const win = await getActiveWindow();
      const [title, region, appName] = await Promise.all([
        win.getTitle(),
        win.getRegion(),
        getActiveApplicationName(),
      ]);
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            title,
            appName,
            bounds: region ? {
              x: region.left,
              y: region.top,
              width: region.width,
              height: region.height,
            } : null,
            ...platformDetails(),
          }),
        }],
      };
    }
    case 'wait': {
      const ms = delayMs(args.ms, 0, MAX_WAIT_MS);
      await sleep(ms);
      return { content: [{ type: 'text', text: `Waited ${ms} ms` }] };
    }
    case 'list_displays': {
      const [width, height] = await Promise.all([screen.width(), screen.height()]);
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            displays: [{
              id: 0,
              bounds: { x: 0, y: 0, width, height },
              scaleFactor: 1,
              isPrimary: true,
            }],
            primaryOnly: true,
            ...platformDetails(),
          }),
        }],
      };
    }
    default:
      throw new Error(`Unknown shared tool: ${name}`);
  }
}

// Run a tool through the PyAutoGUI backend, returning MCP content identical in
// shape to the nut.js path so the two are interchangeable to the caller.
async function handlePyautogui(name, args) {
  switch (name) {
    case 'get_screen_size': {
      const { width, height } = await pyCall('get_screen_size');
      return { content: [{ type: 'text', text: JSON.stringify({ width, height, ...platformDetails() }) }] };
    }
    case 'get_cursor_position': {
      const { x, y } = await pyCall('get_cursor_position');
      return { content: [{ type: 'text', text: JSON.stringify({ x, y }) }] };
    }
    case 'screenshot': {
      const { data } = await withChatHudCaptureGuard(() => pyCall('screenshot', { region: args.region, display: args.display }));
      return gatedScreenshotResult(data, args);
    }
    case 'move_mouse':
      await pyCall('move_mouse', { x: args.x, y: args.y });
      return { content: [{ type: 'text', text: `Moved to (${args.x}, ${args.y})` }] };
    case 'click':
      await pyCall('click', { button: normalizeButtonName(args.button), x: args.x, y: args.y, count: clickCount(args.count) });
      return { content: [{ type: 'text', text: `Clicked ${normalizeButtonName(args.button)}` }] };
    case 'double_click':
      await pyCall('double_click', { x: args.x, y: args.y });
      return { content: [{ type: 'text', text: 'Double-clicked' }] };
    case 'drag':
      requireXYPair(args, 'fromX', 'fromY');
      await pyCall('drag', {
        fromX: args.fromX,
        fromY: args.fromY,
        x: args.x,
        y: args.y,
        durationMs: delayMs(args.durationMs, 500),
      });
      return { content: [{ type: 'text', text: `Dragged to (${args.x}, ${args.y})` }] };
    case 'scroll':
      await pyCall('scroll', { amount: args.amount, axis: args.axis || 'vertical', x: args.x, y: args.y });
      return { content: [{ type: 'text', text: `Scrolled ${args.amount}` }] };
    case 'type_text':
      await pyCall('type_text', { text: args.text, perCharDelayMs: args.perCharDelayMs });
      return { content: [{ type: 'text', text: `Typed ${args.text.length} chars` }] };
    case 'press_key':
      await pyCall('press_key', { key: args.key });
      return { content: [{ type: 'text', text: `Pressed ${args.key}` }] };
    case 'mouse_down': {
      const button = normalizeButtonName(args.button);
      await pyCall('mouse_down', { button, x: args.x, y: args.y });
      trackButton('pyautogui', button);
      return { content: [{ type: 'text', text: `Mouse ${button} down` }] };
    }
    case 'mouse_up': {
      const button = normalizeButtonName(args.button);
      await pyCall('mouse_up', { button, x: args.x, y: args.y });
      untrackButton('pyautogui', button);
      return { content: [{ type: 'text', text: `Mouse ${button} up` }] };
    }
    case 'hold_key': {
      const { token } = requiredKeyToken(args.key);
      if (args.action === 'down') {
        await pyCall('hold_key', { key: token, action: 'down' });
        trackKey('pyautogui', token);
        return { content: [{ type: 'text', text: `Held ${token}` }] };
      }
      if (args.action === 'up') {
        await pyCall('hold_key', { key: token, action: 'up' });
        untrackKey('pyautogui', token);
        return { content: [{ type: 'text', text: `Released ${token}` }] };
      }
      throw new Error('hold_key action must be "down" or "up"');
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// ---------------------------------------------------------------------------
// Action recording — a detached recorder.mjs process captures the user's own
// input and saves it as steps in this server's tool-call shape; replay feeds
// those steps back through handleTool. See recorder.mjs for the file protocol
// (.recorder-state.json handshake + .recorder-stop sentinel).
// ---------------------------------------------------------------------------
const RECORDER_PATH = path.join(HERE, 'recorder.mjs');
const RECORDING_NAME_RE = /^[a-z0-9][a-z0-9-_]*$/;
const REPLAYABLE_TOOLS = new Set([
  'open_application', 'move_mouse', 'click', 'double_click', 'drag', 'scroll',
  'type_text', 'press_key', 'mouse_down', 'mouse_up', 'hold_key', 'wait',
]);

function slugifyRecordingName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

function recordingPath(name) {
  const slug = slugifyRecordingName(name);
  if (!slug || !RECORDING_NAME_RE.test(slug)) throw new Error(`Invalid recording name: "${name}"`);
  return { slug, file: path.join(RECORDINGS_DIR, `${slug}.json`) };
}

function readRecorderState() {
  try {
    return JSON.parse(fs.readFileSync(RECORDER_STATE_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForState(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = readRecorderState();
    if (state && predicate(state)) return state;
    if (Date.now() >= deadline) return state;
    await sleep(150);
  }
}

function recorderLogTail() {
  try {
    const text = fs.readFileSync(RECORDER_LOG_FILE, 'utf8').trim();
    return text ? ` Recorder log: ${text.slice(-500)}` : '';
  } catch {
    return '';
  }
}

async function startRecording(args) {
  fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
  const existing = readRecorderState();
  if (existing?.status === 'recording' && pidAlive(existing.pid)) {
    throw new Error(`A recording ("${existing.name}") is already in progress — stop it first with stop_recording.`);
  }
  try {
    fs.unlinkSync(RECORDER_STOP_FILE); // a stale sentinel would stop the new recorder instantly
  } catch {}
  try {
    fs.unlinkSync(RECORDER_STATE_FILE); // don't let waitForState read the previous run's state
  } catch {}
  try {
    fs.unlinkSync(MACRO_LIVE_FILE);
  } catch {}
  try {
    fs.unlinkSync(REPLAY_STATE_FILE);
  } catch {}

  const spawnArgs = [RECORDER_PATH, '--dir', RECORDINGS_DIR];
  if (args.name) spawnArgs.push('--name', slugifyRecordingName(args.name));
  if (args.maxMinutes) spawnArgs.push('--max-minutes', String(args.maxMinutes));

  const logFd = fs.openSync(RECORDER_LOG_FILE, 'w');
  let child;
  try {
    child = spawn(process.execPath, spawnArgs, {
      detached: true,
      stdio: ['ignore', logFd, logFd],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      windowsHide: true,
    });
    child.unref();
  } finally {
    fs.closeSync(logFd);
  }

  const state = await waitForState((s) => s.pid === child.pid && s.status !== undefined, 3000);
  if (!state || state.pid !== child.pid) {
    throw new Error(`Recorder failed to start.${recorderLogTail()}`);
  }
  if (state.status === 'error') {
    throw new Error(`Recorder failed to start: ${state.error || 'unknown error'}.${recorderLogTail()}`);
  }
  return {
    content: [{
      type: 'text',
      text:
        `Recording "${state.name}" started. It keeps capturing the user's mouse and keyboard after this turn ends — ` +
        'tell the user to perform their actions now and to ask you to stop the recording when they are done.',
    }],
  };
}

async function stopRecording(args) {
  let state = readRecorderState();
  if (!state) throw new Error('No recording found — start one with start_recording.');

  if (state.status === 'recording') {
    if (!pidAlive(state.pid)) {
      throw new Error(`The recorder process died before saving.${recorderLogTail()}`);
    }
    fs.writeFileSync(RECORDER_STOP_FILE, JSON.stringify({ ts: new Date().toISOString(), session: SESSION_ID }));
    state = await waitForState((s) => s.status !== 'recording', 7000);
    if (state?.status === 'recording') {
      try {
        process.kill(state.pid, 'SIGTERM');
      } catch {}
      state = await waitForState((s) => s.status !== 'recording', 2000);
    }
  }
  if (!state || state.status !== 'done') {
    throw new Error(`Recording did not finalize: ${state?.error || state?.status || 'unknown state'}.${recorderLogTail()}`);
  }

  let { name, file } = state;
  if (args.name) {
    const target = recordingPath(args.name);
    if (target.file !== file) {
      const recording = JSON.parse(fs.readFileSync(file, 'utf8'));
      recording.name = target.slug;
      fs.writeFileSync(target.file, JSON.stringify(recording, null, 2));
      fs.unlinkSync(file);
      name = target.slug;
      file = target.file;
    }
  }

  return {
    content: [{
      type: 'text',
      text: JSON.stringify({
        name,
        stepCount: state.stepCount,
        durationMs: state.durationMs,
        stopReason: state.stopReason,
        note: 'The last steps may be the user returning here to ask for the stop — check with get_recording and skip them on replay via toStep if so.',
      }),
    }],
  };
}

function listRecordings() {
  let entries = [];
  try {
    entries = fs.readdirSync(RECORDINGS_DIR).filter((f) => f.endsWith('.json') && !f.startsWith('.'));
  } catch {}
  const recordings = [];
  for (const entry of entries) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(RECORDINGS_DIR, entry), 'utf8'));
      recordings.push({
        name: data.name || entry.replace(/\.json$/, ''),
        createdAt: data.createdAt,
        durationMs: data.durationMs,
        stepCount: Array.isArray(data.steps) ? data.steps.length : 0,
        stopReason: data.stopReason,
      });
    } catch {
      recordings.push({ name: entry.replace(/\.json$/, ''), error: 'unreadable' });
    }
  }
  const active = readRecorderState();
  return {
    content: [{
      type: 'text',
      text: JSON.stringify({
        recordings,
        activeRecording: active?.status === 'recording' && pidAlive(active.pid) ? active.name : null,
      }),
    }],
  };
}

function loadRecording(name) {
  const { slug, file } = recordingPath(name);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    throw new Error(`No recording named "${slug}" — see list_recordings.`);
  }
  const recording = JSON.parse(raw);
  if (!Array.isArray(recording.steps)) throw new Error(`Recording "${slug}" has no steps array.`);
  return { slug, file, recording, raw };
}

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

function writeReplayState(state) {
  try {
    fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
    writeJsonAtomic(REPLAY_STATE_FILE, {
      pid: process.pid,
      updatedAt: Date.now(),
      ...state,
    });
  } catch {}
}

function writeLiveStatus(status) {
  try {
    fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
    writeJsonAtomic(MACRO_LIVE_FILE, {
      mode: 'replaying',
      updatedAt: Date.now(),
      ...status,
    });
  } catch {}
}

function clearLiveStatus() {
  try {
    fs.unlinkSync(MACRO_LIVE_FILE);
  } catch {}
}

function pointLabel(x, y) {
  return `(${Math.round(Number(x) || 0)},${Math.round(Number(y) || 0)})`;
}

function previewText(value, max = 28) {
  const clean = String(value || '').replace(/\s+/g, ' ');
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 3))}...`;
}

function describeStepForHud(step) {
  const args = step?.args || {};
  switch (step?.tool) {
    case 'click': {
      const count = Number(args.count) || 1;
      const kind = count > 1 ? 'double_click' : 'click';
      const button = args.button && args.button !== 'left' ? `${args.button} ` : '';
      return {
        kind,
        label: `${count > 1 ? 'Double-click' : 'Click'} ${button}${pointLabel(args.x, args.y)}`,
        x: args.x,
        y: args.y,
      };
    }
    case 'double_click':
      return { kind: 'double_click', label: `Double-click ${pointLabel(args.x, args.y)}`, x: args.x, y: args.y };
    case 'drag':
      return {
        kind: 'drag',
        label: `Drag ${pointLabel(args.fromX, args.fromY)} -> ${pointLabel(args.x, args.y)}`,
        x: args.fromX,
        y: args.fromY,
        x2: args.x,
        y2: args.y,
      };
    case 'scroll':
      return {
        kind: 'scroll',
        label: `${args.axis === 'horizontal' ? 'Horizontal scroll' : 'Scroll'} ${Number(args.amount) || 0}`,
        x: args.x,
        y: args.y,
      };
    case 'type_text':
      return { kind: 'type_text', label: `Type "${previewText(args.text)}"` };
    case 'press_key':
      return { kind: 'press_key', label: `Press ${args.key || 'key'}` };
    case 'hold_key':
      return { kind: 'hold_key', label: `${args.action === 'up' ? 'Release' : 'Hold'} ${args.key || 'key'}` };
    case 'mouse_down':
      return { kind: 'click', label: `Mouse down ${pointLabel(args.x, args.y)}`, x: args.x, y: args.y };
    case 'mouse_up':
      return { kind: 'click', label: `Mouse up ${pointLabel(args.x, args.y)}`, x: args.x, y: args.y };
    case 'move_mouse':
      return { kind: 'idle', label: `Move mouse ${pointLabel(args.x, args.y)}`, x: args.x, y: args.y };
    case 'open_application':
      return { kind: 'idle', label: `Open ${args.name || 'application'}` };
    case 'wait':
      return { kind: 'idle', label: `Wait ${Math.round(Number(args.ms) || 0)}ms` };
    default:
      return { kind: 'idle', label: String(step?.tool || 'Replay step') };
  }
}

function execPowerShellJson(script, timeoutMs = 3000) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    }, (err, stdout) => {
      if (err) return resolve(null);
      const raw = String(stdout || '').trim();
      if (!raw) return resolve(null);
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve(null);
      }
    });
  });
}

function windowPowerShellPrelude() {
  return `
$ProgressPreference = 'SilentlyContinue'
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class CortexWinApi {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
}
"@
function Get-CortexWindowInfo([IntPtr]$h) {
  if ($h -eq [IntPtr]::Zero) { return $null }
  $sb = New-Object System.Text.StringBuilder 512
  [void][CortexWinApi]::GetWindowText($h, $sb, $sb.Capacity)
  $pidValue = 0
  [void][CortexWinApi]::GetWindowThreadProcessId($h, [ref]$pidValue)
  $rect = New-Object CortexWinApi+RECT
  [void][CortexWinApi]::GetWindowRect($h, [ref]$rect)
  $proc = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
  $foreground = [CortexWinApi]::GetForegroundWindow()
  [pscustomobject]@{
    handle = $h.ToInt64()
    title = $sb.ToString()
    pid = [int]$pidValue
    processName = if ($proc) { $proc.ProcessName } else { $null }
    path = if ($proc) { $proc.Path } else { $null }
    foreground = $h -eq $foreground
    bounds = @{
      x = $rect.Left
      y = $rect.Top
      width = $rect.Right - $rect.Left
      height = $rect.Bottom - $rect.Top
    }
  }
}
function Get-CortexForegroundWindow {
  Get-CortexWindowInfo ([CortexWinApi]::GetForegroundWindow())
}
function Get-CortexTopLevelWindows {
  $items = New-Object System.Collections.ArrayList
  $callback = [CortexWinApi+EnumWindowsProc]{
    param([IntPtr]$h, [IntPtr]$lParam)
    if ([CortexWinApi]::IsWindowVisible($h) -and -not [CortexWinApi]::IsIconic($h)) {
      $w = Get-CortexWindowInfo $h
      if ($w -and $w.title -and $w.bounds.width -gt 100 -and $w.bounds.height -gt 100) {
        [void]$items.Add($w)
      }
    }
    return $true
  }
  [void][CortexWinApi]::EnumWindows($callback, [IntPtr]::Zero)
  return $items
}
`;
}

async function focusRecordedWindow(recordedWindow) {
  if (process.platform !== 'win32' || !recordedWindow?.processName) return null;
  const encoded = Buffer.from(JSON.stringify(recordedWindow), 'utf8').toString('base64');
  const script = `
${windowPowerShellPrelude()}
$target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}')) | ConvertFrom-Json
$matches = @()
foreach ($p in Get-Process) {
  $pPath = $null
  try { $pPath = $p.Path } catch {}
  if ($target.path -and $pPath -and [string]::Equals($pPath, $target.path, [StringComparison]::OrdinalIgnoreCase)) {
    $matches += $p
  }
}
if ($matches.Count -eq 0 -and $target.processName) {
  $matches = @(Get-Process -Name $target.processName -ErrorAction SilentlyContinue)
}
if ($matches.Count -eq 0 -and $target.path -and (Test-Path -LiteralPath $target.path)) {
  try {
    $started = Start-Process -FilePath $target.path -PassThru
    Start-Sleep -Milliseconds 800
    if ($started) { $matches = @($started) }
  } catch {}
}
if ($matches.Count -gt 0) {
  $candidate = $matches | Sort-Object StartTime -Descending | Select-Object -First 1
  try {
    $shell = New-Object -ComObject WScript.Shell
    [void]$shell.AppActivate([int]$candidate.Id)
    Start-Sleep -Milliseconds 180
  } catch {}
}
$current = Get-CortexForegroundWindow
if ($current) { $current | ConvertTo-Json -Compress -Depth 4 }
`;
  return execPowerShellJson(script, 5000);
}

function sameRecordedWindow(recordedWindow, currentWindow) {
  if (!recordedWindow || !currentWindow) return false;
  const recordedName = String(recordedWindow.processName || '').toLowerCase();
  const currentName = String(currentWindow.processName || '').toLowerCase();
  if (recordedName && currentName && recordedName === currentName) return true;
  const recordedPath = String(recordedWindow.path || '').toLowerCase();
  const currentPath = String(currentWindow.path || '').toLowerCase();
  return !!recordedPath && recordedPath === currentPath;
}

let displayScaleCache = null;

async function currentDisplayScale() {
  if (process.platform !== 'win32') return { scaleX: 1, scaleY: 1 };
  if (displayScaleCache && Date.now() - displayScaleCache.updatedAt < 5000) return displayScaleCache;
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
  scaleX = if ($bounds.Width -gt 0) { $physicalWidth / $bounds.Width } else { 1 }
  scaleY = if ($bounds.Height -gt 0) { $physicalHeight / $bounds.Height } else { 1 }
} | ConvertTo-Json -Compress
`;
  const parsed = await execPowerShellJson(script, 3000);
  const scaleX = Number(parsed?.scaleX);
  const scaleY = Number(parsed?.scaleY);
  displayScaleCache = {
    updatedAt: Date.now(),
    scaleX: Number.isFinite(scaleX) && scaleX > 0 ? scaleX : 1,
    scaleY: Number.isFinite(scaleY) && scaleY > 0 ? scaleY : 1,
  };
  return displayScaleCache;
}

function hasCoordinateArgs(args) {
  return ['x', 'y', 'fromX', 'fromY'].some((key) => typeof args?.[key] === 'number');
}

function shouldNormalizeLegacyCoordinates(recording, args) {
  return process.platform === 'win32' &&
    !recording?.meta?.coordinateSpace &&
    !args?.windowRelative &&
    hasCoordinateArgs(args);
}

function normalizeLegacyCoordinateArgs(args, scale) {
  const scaleX = Number(scale?.scaleX) || 1;
  const scaleY = Number(scale?.scaleY) || 1;
  if (Math.abs(scaleX - 1) < 0.01 && Math.abs(scaleY - 1) < 0.01) return args;
  const next = { ...args };
  for (const key of ['x', 'fromX']) {
    if (typeof next[key] === 'number') next[key] = Math.round(next[key] / scaleX);
  }
  for (const key of ['y', 'fromY']) {
    if (typeof next[key] === 'number') next[key] = Math.round(next[key] / scaleY);
  }
  return next;
}

function absoluteScreenCoordinateArgs(args) {
  return { ...args, backend: 'win32-screen' };
}

function relativePointFromRecordedWindow(args, bounds) {
  const originX = Number(bounds?.x);
  const originY = Number(bounds?.y);
  const width = Number(bounds?.width);
  const height = Number(bounds?.height);
  if (![originX, originY, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  if (typeof args?.x !== 'number' || typeof args?.y !== 'number') return null;
  const x = args.x - originX;
  const y = args.y - originY;
  return {
    x,
    y,
    xRatio: x / width,
    yRatio: y / height,
    bounds: { width, height },
  };
}

function coordinateScaleForRecording(recording, fallbackScale = null) {
  const meta = recording?.meta?.coordinateSpace;
  const scaleX = Number(meta?.scaleX ?? fallbackScale?.scaleX) || 1;
  const scaleY = Number(meta?.scaleY ?? fallbackScale?.scaleY) || 1;
  return {
    scaleX: Number.isFinite(scaleX) && scaleX > 0 ? scaleX : 1,
    scaleY: Number.isFinite(scaleY) && scaleY > 0 ? scaleY : 1,
  };
}

function normalizeWindowForReplay(win, recording, scale) {
  if (process.platform !== 'win32' || !win?.bounds) return win;
  const meta = recording?.meta?.coordinateSpace;
  // New recordings declare logical window bounds. Older recordings in this
  // branch saved logical mouse points but physical Win32 window bounds.
  if (meta?.windowBounds === 'logical') return win;
  const scaleX = Number(scale?.scaleX) || 1;
  const scaleY = Number(scale?.scaleY) || 1;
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

function normalizeCurrentWindowBounds(win, scale) {
  if (process.platform !== 'win32' || !win?.bounds) return win;
  const scaleX = Number(scale?.scaleX) || 1;
  const scaleY = Number(scale?.scaleY) || 1;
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

function translateCoordinateArgs(args, recordedWindow, currentWindow) {
  const recordedBounds = recordedWindow?.bounds;
  const currentBounds = currentWindow?.bounds;
  if (!recordedBounds || !currentBounds || !sameRecordedWindow(recordedWindow, currentWindow)) return args;
  const relative = args?.windowRelative;
  if (relative && typeof relative === 'object') {
    const next = { ...args };
    applyRelativePoint(next, relative, currentBounds, 'x', 'y', 'xRatio', 'yRatio');
    applyRelativePoint(next, relative, currentBounds, 'fromX', 'fromY', 'fromXRatio', 'fromYRatio');
    delete next.windowRelative;
    return next;
  }
  const dx = Number(currentBounds.x) - Number(recordedBounds.x);
  const dy = Number(currentBounds.y) - Number(recordedBounds.y);
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return args;
  const next = { ...args };
  for (const key of ['x', 'fromX']) {
    if (typeof next[key] === 'number') next[key] = Math.round(next[key] + dx);
  }
  for (const key of ['y', 'fromY']) {
    if (typeof next[key] === 'number') next[key] = Math.round(next[key] + dy);
  }
  return next;
}

function applyRelativePoint(args, relative, currentBounds, xKey, yKey, xRatioKey, yRatioKey) {
  if (typeof relative[xKey] !== 'number' || typeof relative[yKey] !== 'number') return;
  const currentWidth = Number(currentBounds.width);
  const currentHeight = Number(currentBounds.height);
  const recordedWidth = Number(relative.bounds?.width);
  const recordedHeight = Number(relative.bounds?.height);
  const useRatio = (
    Number.isFinite(currentWidth) &&
    Number.isFinite(currentHeight) &&
    Number.isFinite(recordedWidth) &&
    Number.isFinite(recordedHeight) &&
    recordedWidth > 0 &&
    recordedHeight > 0 &&
    (Math.abs(currentWidth - recordedWidth) / recordedWidth > 0.05 ||
      Math.abs(currentHeight - recordedHeight) / recordedHeight > 0.05) &&
    typeof relative[xRatioKey] === 'number' &&
    typeof relative[yRatioKey] === 'number'
  );
  args[xKey] = Math.round(Number(currentBounds.x) + (useRatio ? relative[xRatioKey] * currentWidth : relative[xKey]));
  args[yKey] = Math.round(Number(currentBounds.y) + (useRatio ? relative[yRatioKey] * currentHeight : relative[yKey]));
}

async function prepareRecordedStepArgs(step, previousWindowKey, recording) {
  let stepArgs = { ...(step?.args || {}) };
  let replayScale = coordinateScaleForRecording(recording);
  const hasMixedWindowBounds = process.platform === 'win32' &&
    !!recording?.meta?.coordinateSpace &&
    recording.meta.coordinateSpace.windowBounds !== 'logical';
  if (process.platform === 'win32' && (!recording?.meta?.coordinateSpace || hasMixedWindowBounds)) {
    replayScale = coordinateScaleForRecording(recording, await currentDisplayScale());
  }
  if (shouldNormalizeLegacyCoordinates(recording, stepArgs)) {
    stepArgs = normalizeLegacyCoordinateArgs(stepArgs, replayScale);
  }
  if (hasMixedWindowBounds && stepArgs.windowRelative) {
    stepArgs = { ...stepArgs };
    delete stepArgs.windowRelative;
  }
  const recordedWindow = normalizeWindowForReplay(step?.window, recording, replayScale);
  if (process.platform !== 'win32' || !recordedWindow?.processName) {
    return { args: stepArgs, windowKey: previousWindowKey };
  }
  if (step.tool === 'press_key' && isShellLauncherKey(stepArgs?.key)) {
    return { args: stepArgs, windowKey: previousWindowKey };
  }
  const windowKey = `${recordedWindow.processName || ''}\n${recordedWindow.path || ''}\n${recordedWindow.title || ''}`;
  const shouldFocus = ['click', 'double_click', 'drag', 'scroll', 'mouse_down', 'mouse_up'].includes(step.tool);
  const currentWindow = shouldFocus ? normalizeCurrentWindowBounds(await focusRecordedWindow(recordedWindow), replayScale) : null;
  return {
    args: translateCoordinateArgs(stepArgs, recordedWindow, currentWindow),
    windowKey,
  };
}

async function currentForegroundWindow() {
  if (process.platform !== 'win32') return null;
  const script = `
${windowPowerShellPrelude()}
$current = Get-CortexForegroundWindow
if ($current) { $current | ConvertTo-Json -Compress -Depth 4 }
`;
  return execPowerShellJson(script, 3000);
}

async function waitForForegroundBrowserWindow(timeoutMs = 2500) {
  const deadline = Date.now() + timeoutMs;
  let lastWindow = null;
  while (Date.now() <= deadline) {
    const win = await currentForegroundWindow();
    if (win) {
      lastWindow = win;
      if (isBrowserProcessName(win.processName)) return win;
    }
    await sleep(100);
  }
  return lastWindow;
}

async function findTopLevelBrowserWindow() {
  const windows = await topLevelBrowserWindows();
  return windows.find((win) => win.foreground) || windows[0] || null;
}

async function topLevelBrowserWindows() {
  if (process.platform !== 'win32') return [];
  const script = `
${windowPowerShellPrelude()}
$windows = @(Get-CortexTopLevelWindows | Where-Object {
  $_.processName -match '^(chrome|msedge|firefox)$'
})
if ($windows.Count -gt 0) { $windows | ConvertTo-Json -Compress -Depth 4 }
`;
  const parsed = await execPowerShellJson(script, 4000);
  if (!parsed) return [];
  return Array.isArray(parsed) ? parsed : [parsed];
}

function recordedBrowserLaunchWindow(recording, stepNumber) {
  const steps = Array.isArray(recording?.steps) ? recording.steps : [];
  const currentIndex = stepNumber - 1;
  for (let i = currentIndex - 1; i >= Math.max(0, currentIndex - 12); i -= 1) {
    const prior = steps[i];
    if (!prior) continue;
    if (prior.tool === 'click' || prior.tool === 'double_click' || prior.tool === 'drag') break;
    if (prior.window?.bounds && isBrowserProcessName(prior.window?.processName)) return prior.window;
    if (prior.tool === 'press_key' && isShellLauncherKey(prior.args?.key)) break;
  }
  return null;
}

function recordedProfileClickWindow(step) {
  return step?.window?.capture === 'point-sync' && step.window?.bounds ? step.window : null;
}

function normalizeTitle(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function isGenericBrowserLaunchTitle(title, processName) {
  const normalized = normalizeTitle(title);
  const process = String(processName || '').toLowerCase();
  if (process === 'chrome') return normalized === 'google chrome';
  if (process === 'msedge') return normalized === 'microsoft edge';
  if (process === 'firefox') return normalized === 'firefox';
  return false;
}

function browserLaunchWindowScore(win, referenceWindow) {
  if (!win?.bounds || !isBrowserProcessName(win.processName)) return -Infinity;
  if (!referenceWindow?.bounds) return win.foreground ? 20 : 0;

  let score = 0;
  const processName = String(win.processName || '').toLowerCase();
  const referenceProcess = String(referenceWindow.processName || '').toLowerCase();
  if (referenceProcess && processName === referenceProcess) score += 40;
  else if (referenceProcess) score -= 40;

  const title = normalizeTitle(win.title);
  const referenceTitle = normalizeTitle(referenceWindow.title);
  if (referenceTitle) {
    if (title === referenceTitle) score += 90;
    else if (title.includes(referenceTitle) || referenceTitle.includes(title)) score += 8;
    if (isGenericBrowserLaunchTitle(referenceTitle, referenceProcess) && title !== referenceTitle) score -= 120;
  }

  const width = Number(win.bounds.width);
  const height = Number(win.bounds.height);
  const refWidth = Number(referenceWindow.bounds.width);
  const refHeight = Number(referenceWindow.bounds.height);
  if ([width, height, refWidth, refHeight].every(Number.isFinite) && refWidth > 0 && refHeight > 0) {
    const widthDelta = Math.abs(width - refWidth) / refWidth;
    const heightDelta = Math.abs(height - refHeight) / refHeight;
    score += Math.max(0, 35 - Math.round((widthDelta + heightDelta) * 60));
  }

  if (win.foreground) score += 25;
  return score;
}

function browserLaunchWindowReady(win, referenceWindow, score) {
  if (!win) return false;
  const referenceTitle = normalizeTitle(referenceWindow?.title);
  const referenceProcess = String(referenceWindow?.processName || '').toLowerCase();
  if (isGenericBrowserLaunchTitle(referenceTitle, referenceProcess)) {
    return normalizeTitle(win.title) === referenceTitle && score >= 100;
  }
  return score >= 55;
}

async function waitForBrowserLaunchWindow(referenceWindow, recording, timeoutMs = 5000) {
  const scale = coordinateScaleForRecording(recording);
  const deadline = Date.now() + timeoutMs;
  let best = null;
  let bestScore = -Infinity;

  while (Date.now() <= deadline) {
    const windows = (await topLevelBrowserWindows())
      .map((win) => normalizeCurrentWindowBounds(win, scale))
      .filter((win) => win?.bounds && isBrowserProcessName(win.processName));
    for (const win of windows) {
      const score = browserLaunchWindowScore(win, referenceWindow);
      if (score > bestScore) {
        best = win;
        bestScore = score;
      }
      if (browserLaunchWindowReady(win, referenceWindow, score)) return win;
    }
    await sleep(150);
  }
  const referenceTitle = normalizeTitle(referenceWindow?.title);
  const referenceProcess = String(referenceWindow?.processName || '').toLowerCase();
  return isGenericBrowserLaunchTitle(referenceTitle, referenceProcess) ? null : best;
}

async function focusTopLevelWindow(win) {
  const handle = Number(win?.handle);
  if (process.platform !== 'win32' || !Number.isFinite(handle) || handle <= 0) return win;
  const script = `
${windowPowerShellPrelude()}
$h = [IntPtr]${Math.trunc(handle)}
[void][CortexWinApi]::ShowWindow($h, 9)
[void][CortexWinApi]::SetForegroundWindow($h)
Start-Sleep -Milliseconds 180
$current = Get-CortexWindowInfo $h
if ($current) { $current | ConvertTo-Json -Compress -Depth 4 }
`;
  return (await execPowerShellJson(script, 3000)) || win;
}

async function prepareBrowserLaunchScreenClick(step, recording, stepNumber) {
  const args = { x: step.args?.x, y: step.args?.y, button: step.args?.button, count: step.args?.count };
  const referenceWindow = recordedBrowserLaunchWindow(recording, stepNumber) || recordedProfileClickWindow(step);
  const relative = relativePointFromRecordedWindow(step.args, referenceWindow?.bounds);
  if (relative) {
    const targetWindow = await waitForBrowserLaunchWindow(referenceWindow, recording);
    if (targetWindow?.bounds) {
      const scale = coordinateScaleForRecording(recording);
      const focusedWindow = normalizeCurrentWindowBounds(await focusTopLevelWindow(targetWindow), scale) || targetWindow;
      applyRelativePoint(args, relative, focusedWindow.bounds || targetWindow.bounds, 'x', 'y', 'xRatio', 'yRatio');
      delete args.windowRelative;
      return { ...step, window: null, args: absoluteScreenCoordinateArgs(args) };
    }
    if (isGenericBrowserLaunchTitle(referenceWindow?.title, referenceWindow?.processName)) {
      throw new Error(`Expected ${referenceWindow.title || 'browser'} launch window before replaying the recorded profile click, but it was not found`);
    }
  }

  const recordedWidth = Number(recording?.meta?.coordinateSpace?.logicalWidth);
  const recordedHeight = Number(recording?.meta?.coordinateSpace?.logicalHeight);
  if (
    Number.isFinite(recordedWidth) && recordedWidth > 0 &&
    Number.isFinite(recordedHeight) && recordedHeight > 0 &&
    typeof args.x === 'number' && typeof args.y === 'number'
  ) {
    const [currentWidth, currentHeight] = await Promise.all([screen.width(), screen.height()]);
    if (Number.isFinite(currentWidth) && currentWidth > 0 && Number.isFinite(currentHeight) && currentHeight > 0) {
      args.x = Math.round((args.x / recordedWidth) * currentWidth);
      args.y = Math.round((args.y / recordedHeight) * currentHeight);
    }
  }
  delete args.windowRelative;
  return { ...step, window: null, args: absoluteScreenCoordinateArgs(args) };
}

function isShellLauncherKey(value) {
  const key = String(value || '').trim().toLowerCase();
  return key === 'win' || key === 'windows' || key === 'super' || key === 'cmd' || key === 'command' || key === 'meta';
}

function isBrowserProcessName(value) {
  const name = String(value || '').toLowerCase();
  return name === 'chrome' || name === 'msedge' || name === 'firefox';
}

function isBrowserLaunchText(value) {
  return /\b(chrome|msedge|edge|firefox)\b/i.test(String(value || ''));
}

function browserLaunchTextFromSteps(steps, fromIndex, toIndex) {
  let text = '';
  for (let i = fromIndex; i < toIndex; i += 1) {
    const step = steps[i];
    if (!step) continue;
    if (step.tool === 'type_text') {
      text += String(step.args?.text || '');
      continue;
    }
    if (step.tool !== 'press_key') continue;
    const key = String(step.args?.key || '').toLowerCase();
    if (key === 'backspace') text = text.slice(0, -1);
    else if (key === 'delete') text = '';
  }
  return text;
}

function followsWindowsSearchBrowserLaunch(recording, stepNumber) {
  if (process.platform !== 'win32') return false;
  const steps = Array.isArray(recording?.steps) ? recording.steps : [];
  const currentIndex = stepNumber - 1;
  if (currentIndex <= 0) return false;
  const previous = steps[currentIndex - 1];
  if (previous?.tool !== 'press_key' || String(previous.args?.key || '').toLowerCase() !== 'enter') return false;

  let launcherIndex = -1;
  for (let i = currentIndex - 2; i >= Math.max(0, currentIndex - 12); i -= 1) {
    const prior = steps[i];
    if (!prior) continue;
    if (['click', 'double_click', 'drag', 'mouse_down', 'mouse_up'].includes(prior.tool)) break;
    if (prior.tool === 'press_key' && isShellLauncherKey(prior.args?.key)) {
      launcherIndex = i;
      break;
    }
  }
  if (launcherIndex < 0) return false;
  return isBrowserLaunchText(browserLaunchTextFromSteps(steps, launcherIndex + 1, currentIndex));
}

function shouldReplayBrowserLaunchClickLiterally(step, nextStep, recording, stepNumber) {
  if (process.platform !== 'win32') return false;
  if (step?.tool !== 'click') return false;
  const processName = String(step.window?.processName || '').toLowerCase();
  const title = String(step.window?.title || '').toLowerCase();
  if (!isBrowserProcessName(processName)) return false;
  const relY = Number(step.args?.windowRelative?.y);
  // When launching a browser through Windows Search, the profile picker can be
  // clicked before our async window snapshot resolves; the saved window may say
  // "New Tab" even though the click actually selected a profile. Replaying this
  // literally avoids focusing an already-open browser and missing the picker.
  const profilePickerLikeClick = !Number.isFinite(relY) || relY > 120;
  return profilePickerLikeClick &&
    ((nextStep?.tool === 'type_text' && title.includes('new tab')) ||
      followsWindowsSearchBrowserLaunch(recording, stepNumber));
}

async function replayRecording(args) {
  const { slug, recording } = loadRecording(args.name);
  const speed = Math.min(4, Math.max(0.25, Number(args.speed) || 1));
  const from = Math.max(1, Math.round(Number(args.fromStep) || 1));
  const to = Math.min(recording.steps.length, Math.round(Number(args.toStep) || recording.steps.length));
  if (from > to) throw new Error(`fromStep ${from} is beyond toStep ${to} (recording has ${recording.steps.length} steps).`);

  const recordingName = recording.name || slug;
  const startedAt = new Date().toISOString();
  let previousWindowKey = '';
  let currentStepIndex = from - 1;
  let focusBrowserAddressBeforeText = false;

  writeReplayState({
    status: 'replaying',
    recordingName,
    startedAt,
    stepIndex: from,
    stepCount: recording.steps.length,
  });

  try {
    for (let i = from; i <= to; i += 1) {
      currentStepIndex = i;
      const step = recording.steps[i - 1];
      const stepLabel = `step ${i}/${recording.steps.length} (${step?.tool})`;
      const hudAction = describeStepForHud(step);
      writeReplayState({
        status: 'replaying',
        recordingName,
        startedAt,
        stepIndex: i,
        stepCount: recording.steps.length,
      });
      writeLiveStatus({
        action: {
          ...hudAction,
          label: `Replaying step ${i}/${recording.steps.length}: ${hudAction.label}`,
        },
        stepIndex: i,
        stepCount: recording.steps.length,
        recordingName,
      });
      if (!step || !REPLAYABLE_TOOLS.has(step.tool)) {
        throw new Error(`Replay of "${slug}" aborted at ${stepLabel}: tool is not replayable.`);
      }
      if (stopFileActive()) {
        await releaseAllPressed('replay stopped');
        throw new Error(`Replay of "${slug}" stopped by the user at ${stepLabel}.`);
      }
      if (!ACTION_PROXY_URL) await checkFailsafeCorner();
      await sleep(Math.min(MAX_WAIT_MS, (Number(step.delayMs) || 0) / speed));
      try {
        const isBrowserLaunchClick = shouldReplayBrowserLaunchClickLiterally(step, recording.steps[i], recording, i);
        const replayStep = isBrowserLaunchClick ? await prepareBrowserLaunchScreenClick(step, recording, i) : step;
        if (focusBrowserAddressBeforeText && replayStep.tool === 'type_text') {
          await sleep(700);
          await handleTool('press_key', { key: 'ctrl+l' });
          focusBrowserAddressBeforeText = false;
        } else if (focusBrowserAddressBeforeText && replayStep.tool !== 'wait') {
          focusBrowserAddressBeforeText = false;
        }
        const prepared = await prepareRecordedStepArgs(replayStep, previousWindowKey, recording);
        previousWindowKey = prepared.windowKey;
        await handleTool(replayStep.tool, prepared.args);
        if (isBrowserLaunchClick) focusBrowserAddressBeforeText = true;
      } catch (err) {
        throw new Error(formatReplayFailure(describeReplayFailure({
          slug,
          stepLabel,
          stepIndex: i,
          stepCount: recording.steps.length,
          reason: err.message,
          failedStep: recording.steps[i] ?? null,
        })));
      }
    }
    writeReplayState({
      status: 'done',
      recordingName,
      startedAt,
      endedAt: new Date().toISOString(),
      stepIndex: to,
      stepCount: recording.steps.length,
    });
    clearLiveStatus();
    return {
      content: [{
        type: 'text',
        text: `Replayed ${to - from + 1} steps of "${slug}" (steps ${from}-${to}, speed ${speed}x).`,
      }],
    };
  } catch (err) {
    writeReplayState({
      status: 'error',
      recordingName,
      startedAt,
      endedAt: new Date().toISOString(),
      stepIndex: currentStepIndex,
      stepCount: recording.steps.length,
      error: err?.message || String(err),
    });
    clearLiveStatus();
    throw err;
  }
}

function deleteRecording(args) {
  const { slug, file } = recordingPath(args.name);
  try {
    fs.unlinkSync(file);
  } catch {
    throw new Error(`No recording named "${slug}".`);
  }
  const state = readRecorderState();
  if (state?.name === slug) {
    try {
      fs.unlinkSync(RECORDER_STATE_FILE);
    } catch {}
  }
  return { content: [{ type: 'text', text: `Deleted recording "${slug}".` }] };
}

function renameRecording(args) {
  const { slug, file } = recordingPath(args.name);
  if (!fs.existsSync(file)) throw new Error(`No recording named "${slug}".`);
  const target = recordingPath(args.newName);
  if (target.slug !== slug && fs.existsSync(target.file)) {
    throw new Error(`A recording named "${target.slug}" already exists.`);
  }

  const recording = JSON.parse(fs.readFileSync(file, 'utf8'));
  const previousName = typeof recording.name === 'string' && recording.name ? recording.name : slug;
  recording.name = target.slug;
  fs.writeFileSync(file, JSON.stringify(recording, null, 2));
  if (target.slug !== slug) fs.renameSync(file, target.file);

  const state = readRecorderState();
  if (state?.name === previousName || state?.name === slug) {
    try {
      fs.writeFileSync(RECORDER_STATE_FILE, JSON.stringify({ ...state, name: target.slug }, null, 2));
    } catch {}
  }

  return { content: [{ type: 'text', text: `Renamed recording "${previousName}" to "${target.slug}".` }] };
}

function patchStoredRecordingStep(args) {
  const { slug, file, recording } = loadRecording(args.name);
  const updated = patchRecordingStep(recording, args.step, { args: args.args, note: args.note });
  fs.writeFileSync(file, JSON.stringify(updated, null, 2));
  return { content: [{ type: 'text', text: `Patched step ${args.step} of recording \"${slug}\".` }] };
}

async function handleRecordingTool(name, args) {
  switch (name) {
    case 'start_recording': return startRecording(args);
    case 'stop_recording': return stopRecording(args);
    case 'list_recordings': return listRecordings();
    case 'get_recording': return { content: [{ type: 'text', text: loadRecording(args.name).raw }] };
    case 'replay_recording': return replayRecording(args);
    case 'rename_recording': return renameRecording(args);
    case 'patch_recording_step': return patchStoredRecordingStep(args);
    case 'delete_recording': return deleteRecording(args);
    default: throw new Error(`Unknown recording tool: ${name}`);
  }
}

const RECORDING_TOOLS = new Set([
  'start_recording', 'stop_recording', 'list_recordings',
  'get_recording', 'replay_recording', 'rename_recording', 'patch_recording_step', 'delete_recording',
]);

const ACTION_PROXY_TOOLS = new Set([
  ...REPLAYABLE_TOOLS,
  'get_screen_size',
  'get_cursor_position',
  'open_application',
]);

async function proxyAction(name, args) {
  const res = await fetch(ACTION_PROXY_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, args }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || `action proxy failed with HTTP ${res.status}`);
  }
  return payload;
}

/**
 * Brackets a screenshot with the chat HUD's screen-capture exclusion
 * (plans/cortex-chat-hud/03-target-architecture.md §9), so a capture never
 * contains the agent's own transcript. Unlike click/mouse actions, a
 * screenshot always runs in this process (never proxied to Electron — see
 * the `screenshot` cases below), so this process must reach back into
 * Electron itself rather than the guard living entirely on the proxy side.
 *
 * Best-effort: if the bridge call itself fails (unrelated to whether the HUD
 * exists), the capture still proceeds rather than blocking the agent on a
 * guard that only protects against a feature most sessions have off.
 */
async function withChatHudCaptureGuard(takeCapture) {
  if (!ACTION_PROXY_URL) return takeCapture();
  let prepared = false;
  try {
    const result = await proxyAction('chat_hud_prepare_capture', {});
    prepared = !!result?.hidden;
  } catch {
    // Best-effort — see doc comment above.
  }
  try {
    return await takeCapture();
  } finally {
    if (prepared) {
      try {
        await proxyAction('chat_hud_restore_capture', {});
      } catch {
        // Best-effort — see doc comment above; nothing more this process can do.
      }
    }
  }
}

function win32MouseButtonFlags(button) {
  const name = normalizeButtonName(button);
  if (name === 'right') return { down: 0x0008, up: 0x0010, name };
  if (name === 'middle') return { down: 0x0020, up: 0x0040, name };
  return { down: 0x0002, up: 0x0004, name: 'left' };
}

async function handleWin32Screen(name, args) {
  if (process.platform !== 'win32') throw new Error('win32-screen backend is only available on Windows');
  if (name !== 'click') throw new Error(`win32-screen backend does not support ${name}`);
  if (typeof args.x !== 'number' || typeof args.y !== 'number') throw new Error('win32-screen click requires x and y');
  const button = win32MouseButtonFlags(args.button);
  const count = clickCount(args.count);
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CortexScreenClick {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
}
"@
[void][CortexScreenClick]::SetCursorPos(${Math.round(args.x)}, ${Math.round(args.y)})
Start-Sleep -Milliseconds 40
for ($i = 0; $i -lt ${count}; $i++) {
  [CortexScreenClick]::mouse_event(${button.down}, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 35
  [CortexScreenClick]::mouse_event(${button.up}, 0, 0, 0, [UIntPtr]::Zero)
  if ($i -lt ${count - 1}) { Start-Sleep -Milliseconds 70 }
}
`;
  await new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
    }, (err) => (err ? reject(err) : resolve()));
  });
  return { content: [{ type: 'text', text: `Screen-clicked ${button.name} at (${Math.round(args.x)}, ${Math.round(args.y)})` }] };
}

async function handleTool(name, args) {
  touchStuckInputTimer();
  announceTool(name, args);
  if (name === 'computer_use') {
    if (!CUA_AVAILABLE) throw new Error('computer_use is unavailable because the CuaDriver installation is not eligible.');
    return handleCuaTool(args, {
      imagePolicy: CUA_IMAGE_POLICY,
      bridgeUrl: ACTION_PROXY_URL,
      bridgeToken: CUA_BRIDGE_TOKEN,
      sessionKey: process.env.CC_SESSION_KEY || '',
      mutationEnabled: CUA_MUTATION_ENABLED,
      provider: CUA_PROVIDER,
      withCaptureGuard: withChatHudCaptureGuard,
    });
  }
  if (RECORDING_TOOLS.has(name)) return handleRecordingTool(name, args);
  if (SHARED_TOOLS.has(name)) return handleSharedTool(name, args);
  if (args.backend === 'win32-screen') return handleWin32Screen(name, args);
  if (ACTION_PROXY_URL && args.backend !== 'pyautogui' && ACTION_PROXY_TOOLS.has(name)) {
    return proxyAction(name, args);
  }
  if (args.backend === 'pyautogui') return handlePyautogui(name, args);
  switch (name) {
    case 'get_screen_size': {
      const [width, height] = await Promise.all([screen.width(), screen.height()]);
      return { content: [{ type: 'text', text: JSON.stringify({ width, height, ...platformDetails() }) }] };
    }
    case 'get_cursor_position': {
      const pos = await mouse.getPosition();
      return { content: [{ type: 'text', text: JSON.stringify({ x: pos.x, y: pos.y }) }] };
    }
    case 'screenshot': {
      const data = readWarmScreenshot(args)
        ?? await withChatHudCaptureGuard(() => takeScreenshot({
          region: args.region, display: args.display, format: args.format, maxWidth: args.maxWidth,
        }));
      return gatedScreenshotResult(data, args);
    }
    case 'move_mouse': {
      await mouse.setPosition(new Point(args.x, args.y));
      return { content: [{ type: 'text', text: `Moved to (${args.x}, ${args.y})` }] };
    }
    case 'click': {
      if (typeof args.x === 'number' && typeof args.y === 'number') {
        await mouse.setPosition(new Point(args.x, args.y));
      }
      const buttonName = normalizeButtonName(args.button);
      const button = BUTTONS[buttonName] ?? Button.LEFT;
      const count = clickCount(args.count);
      for (let i = 0; i < count; i += 1) {
        await mouse.click(button);
        if (i < count - 1) await sleep(70);
      }
      return { content: [{ type: 'text', text: `Clicked ${buttonName}${count > 1 ? ` x${count}` : ''}` }] };
    }
    case 'double_click': {
      if (typeof args.x === 'number' && typeof args.y === 'number') {
        await mouse.setPosition(new Point(args.x, args.y));
      }
      await mouse.doubleClick(Button.LEFT);
      return { content: [{ type: 'text', text: 'Double-clicked' }] };
    }
    case 'drag': {
      requireXYPair(args, 'fromX', 'fromY');
      if (hasXY(args, 'fromX', 'fromY')) {
        await mouse.setPosition(new Point(args.fromX, args.fromY));
      }
      const from = await mouse.getPosition();
      await mouse.pressButton(Button.LEFT);
      try {
        await sleep(80);
        const steps = stepsCount(args.steps);
        const duration = delayMs(args.durationMs, 300);
        for (let i = 1; i <= steps; i += 1) {
          await mouse.setPosition(new Point(
            Math.round(from.x + ((args.x - from.x) * i) / steps),
            Math.round(from.y + ((args.y - from.y) * i) / steps),
          ));
          await sleep(duration / steps);
        }
        await sleep(80);
      } finally {
        await mouse.releaseButton(Button.LEFT);
      }
      return { content: [{ type: 'text', text: `Dragged to (${args.x}, ${args.y})` }] };
    }
    case 'scroll': {
      if (typeof args.x === 'number' && typeof args.y === 'number') {
        await mouse.setPosition(new Point(args.x, args.y));
      }
      const amount = Math.abs(args.amount);
      if ((args.axis || 'vertical') === 'horizontal') {
        if (args.amount >= 0) await mouse.scrollRight(amount);
        else await mouse.scrollLeft(amount);
      } else if (args.amount >= 0) await mouse.scrollDown(amount);
      else await mouse.scrollUp(amount);
      return { content: [{ type: 'text', text: `Scrolled ${args.amount}` }] };
    }
    case 'type_text': {
      const text = String(args.text ?? '');
      const perCharDelay = delayMs(args.perCharDelayMs, 0, 2_000);
      if (perCharDelay > 0) {
        for (const ch of Array.from(text)) {
          await keyboard.type(ch);
          await sleep(perCharDelay);
        }
      } else {
        await keyboard.type(text);
      }
      return { content: [{ type: 'text', text: `Typed ${text.length} chars` }] };
    }
    case 'press_key': {
      await pressCombo(args.key);
      return { content: [{ type: 'text', text: `Pressed ${args.key}` }] };
    }
    case 'mouse_down': {
      const buttonName = normalizeButtonName(args.button);
      if (typeof args.x === 'number' && typeof args.y === 'number') {
        await mouse.setPosition(new Point(args.x, args.y));
      }
      await mouse.pressButton(BUTTONS[buttonName]);
      trackButton('nutjs', buttonName);
      return { content: [{ type: 'text', text: `Mouse ${buttonName} down` }] };
    }
    case 'mouse_up': {
      const buttonName = normalizeButtonName(args.button);
      if (typeof args.x === 'number' && typeof args.y === 'number') {
        await mouse.setPosition(new Point(args.x, args.y));
      }
      await mouse.releaseButton(BUTTONS[buttonName]);
      untrackButton('nutjs', buttonName);
      return { content: [{ type: 'text', text: `Mouse ${buttonName} up` }] };
    }
    case 'hold_key': {
      const { token, resolved } = requiredKeyToken(args.key);
      if (args.action === 'down') {
        await keyboard.pressKey(resolved);
        trackKey('nutjs', token);
        return { content: [{ type: 'text', text: `Held ${token}` }] };
      }
      if (args.action === 'up') {
        await keyboard.releaseKey(resolved);
        untrackKey('nutjs', token);
        return { content: [{ type: 'text', text: `Released ${token}` }] };
      }
      throw new Error('hold_key action must be "down" or "up"');
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

const server = new Server(
  { name: 'computer-control', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: CUA_AVAILABLE ? [...TOOLS, CUA_TOOL] : TOOLS }));

const BATCH_FORBIDDEN = new Set(['batch', 'start_recording', 'stop_recording', 'replay_recording', 'rename_recording', 'patch_recording_step', 'delete_recording']);

async function runTool(name, args) {
  const mutating = MUTATING_TOOLS.has(name) || (name === 'computer_use' && isMutatingCuaAction(args?.action));
  const startedAt = Date.now();
  try {
    if (mutating) await guardMutatingTool(name, args);
    const result = await withToolDeadline(
      name,
      () => handleTool(name, args),
      resolveDeadlineMs(args, { envMs: process.env.CC_TOOL_DEADLINE_MS }),
    );
    if (mutating) { lastMutationAt = Date.now(); appendAuditLine(name, args, { ok: true, durationMs: elapsedMs(startedAt) }); }
    return result;
  } catch (e) {
    if (mutating) lastMutationAt = Date.now();
    await releaseAllPressed('tool error');
    if (mutating) appendAuditLine(name, args, { ok: false, error: e.message || String(e), durationMs: elapsedMs(startedAt) });
    // Report failures as tool errors (not protocol errors) so the model can react.
    return { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true };
  }
}

// One model turn for a known sequence. Every step still goes through runTool,
// so the guard, rate limit, per-tool deadline and audit line apply per step.
async function runBatch(args) {
  const steps = Array.isArray(args.steps) ? args.steps : [];
  if (steps.length === 0 || steps.length > 20) {
    return { content: [{ type: 'text', text: 'Error: batch needs 1-20 steps' }], isError: true };
  }
  const lines = [];
  let lastImage = null;
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i] ?? {};
    const name = String(step.tool ?? '');
    if (!name || BATCH_FORBIDDEN.has(name)) {
      lines.push(`[${i + 1}] ${name || '(missing tool)'}: not allowed in batch`);
      return { content: [{ type: 'text', text: lines.join('\n') }], isError: true };
    }
    const result = await runTool(name, step.args && typeof step.args === 'object' ? step.args : {});
    const text = (result.content ?? []).filter((part) => part.type === 'text').map((part) => part.text).join(' ');
    const image = (result.content ?? []).find((part) => part.type === 'image');
    if (image) lastImage = image;
    lines.push(`[${i + 1}] ${name}: ${result.isError ? text : (text || (image ? 'image' : 'ok'))}`);
    if (result.isError) {
      return { content: [{ type: 'text', text: lines.join('\n') }], isError: true };
    }
  }
  if (args.screenshotAfter === true) {
    const shot = await runTool('screenshot', {});
    const image = (shot.content ?? []).find((part) => part.type === 'image');
    if (image) lastImage = image;
    else lines.push(`[final] screenshot: ${(shot.content ?? []).map((part) => part.text ?? '').join(' ')}`);
  }
  return { content: [{ type: 'text', text: lines.join('\n') }, ...(lastImage ? [lastImage] : [])] };
}

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;
  if (name === 'batch') return runBatch(args);
  return runTool(name, args);
});

process.once('beforeExit', () => {
  releaseAllPressed('beforeExit').catch(() => {});
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await releaseAllPressed(signal);
    process.exit(signal === 'SIGINT' ? 130 : 143);
  });
}

const transport = new StdioServerTransport();
await server.connect(transport);
