import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Skydive-style on-screen narration for the computer MCP servers: every
// computer action shows a short present-progressive title on screen while it
// runs (the `title` param of cua_repl's js tool). Implemented with the same
// mechanism Skydive uses (transparent click-through overlay): caption-daemon
// holds the text until the next action replaces it, `hide` clears it, or the
// user presses Esc. Best-effort everywhere: never throws, never blocks.
// Opt out with CORTEX_COMPUTER_CAPTIONS=0.
const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const CAPTION_BIN = path.join(ROOT, 'caption-daemon-bin');

function short(value, max = 40) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

// Never echo typed text: type_text routinely carries passwords and secrets.
export function captionForTool(name, args = {}) {
  switch (name) {
    case 'open_application': return args?.name ? `Opening ${short(args.name, 30)}` : 'Opening application';
    case 'press_key': return args?.key ? `Pressing ${short(args.key, 20)}` : 'Pressing key';
    case 'hold_key': return args?.key ? `Holding ${short(args.key, 20)}` : 'Holding key';
    case 'type_text': return 'Typing';
    case 'write_clipboard': return 'Copying to clipboard';
    case 'click': return 'Clicking';
    case 'double_click': return 'Double-clicking';
    case 'drag': return 'Dragging';
    case 'scroll': return args?.direction ? `Scrolling ${short(args.direction, 10)}` : 'Scrolling';
    case 'screenshot': return 'Reading the screen';
    case 'computer_use': {
      const action = args?.action;
      if (!action || typeof action !== 'string') return 'Working on your computer';
      const nested = captionForTool(action, args);
      return nested ?? `Running ${short(action, 20)}`;
    }
    case 'replay_recording': return args?.name ? `Replaying ${short(args.name, 30)}` : 'Replaying recording';
    case 'left':
    case 'computer-control':
      return null;
    default:
      return null;
  }
}

export function showCaption(text, { spawnFn = spawn } = {}) {
  if (process.env.CORTEX_COMPUTER_CAPTIONS === '0') return 'disabled';
  if (!text) return 'skipped';
  try {
    if (!fs.existsSync(CAPTION_BIN)) return 'unavailable';
    const child = spawnFn(CAPTION_BIN, ['show', text], { stdio: 'ignore' });
    if (child && typeof child.unref === 'function') child.unref();
    return 'shown';
  } catch {
    return 'failed';
  }
}

export function announceTool(name, args) {
  return showCaption(captionForTool(name, args));
}
