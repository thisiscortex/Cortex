import type { RemoteControlErrorCode } from './types';

/**
 * Pure interpretation of `claude remote-control` terminal output.
 *
 * The CLI draws an interactive TUI, so its stream is cursor movement and
 * redraws rather than lines. Cursor/erase sequences are treated as line breaks,
 * which turns each redraw into a fresh line; the interpreter then reads only
 * the markers it needs. Kept free of I/O so the verifier can drive it with
 * recorded output.
 */

// eslint-disable-next-line no-control-regex
const OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
// eslint-disable-next-line no-control-regex
const SGR = /\u001b\[[0-9;:]*m/g;
// eslint-disable-next-line no-control-regex
const CURSOR_FORWARD = /\u001b\[[0-9]*C/g;
// eslint-disable-next-line no-control-regex
const CURSOR_COLUMN = /\u001b\[[0-9]*G/g;
// eslint-disable-next-line no-control-regex
const CSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
// eslint-disable-next-line no-control-regex
const OTHER_ESCAPE = /\u001b[@-Z\\-_]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

const PROMPT_LINE = /(\((?:y\/n)\)|\[(?:y\/N|Y\/n|y\/n)\])\s*:?\s*$/i;
/** "Ready" while idle; "Connected" once a session is attached. */
const READY_LINE = /\b(?:Ready|Connected)\s+·\s+(.+?)\s*$/;
const CONNECTING_LINE = /\b(?:Re)?[Cc]onnecting\b/;
const ENVIRONMENT_URL = /https:\/\/claude\.ai\/code\?environment=[A-Za-z0-9_-]+/;
const CAPACITY_LINE = /\bCapacity:\s*(\d+\/\d+)/;
const NOT_LOGGED_IN = /must be logged in to use Remote Control/i;
const SUBSCRIPTION_REQUIRED = /only available with claude\.ai subscriptions/i;
const ERROR_LINE = /^Error:\s*(.+)$/;

/** Lines of context shown with a yes/no question. */
const PROMPT_CONTEXT_LINES = 6;

/** Converts a raw pty chunk to display lines. Email addresses are redacted. */
export function terminalChunkToLines(raw: string): string[] {
  const text = raw
    .replace(OSC, '')
    // Colour changes sit inside a line, and the TUI spaces words with
    // cursor-forward; only the remaining cursor/erase moves start a new line.
    .replace(SGR, '')
    .replace(CURSOR_FORWARD, ' ')
    // The interactive TUI positions each word with cursor-to-column.
    .replace(CURSOR_COLUMN, ' ')
    .replace(CSI, '\n')
    .replace(OTHER_ESCAPE, '')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL, '');
  return text
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim().replace(EMAIL, '<email>'))
    .filter((line) => line.length > 0);
}

export interface RemoteControlSignals {
  /** Present when the most recent state marker is the Ready line. */
  readyLabel?: string;
  /** True when the most recent state marker is a (re)connecting line. */
  connecting?: boolean;
  environmentUrl?: string;
  capacity?: string;
  /** The open yes/no question with its context, when the last line asks one. */
  prompt?: string[];
  error?: { code: RemoteControlErrorCode; message: string };
}

/**
 * Reads the signals in `lines` (oldest first). State markers are resolved by
 * recency: a later Ready line supersedes an earlier Connecting line and vice
 * versa. A question counts as open only while it is the last line, because the
 * CLI prints new output as soon as it is answered.
 */
export function interpretRemoteControlLines(lines: readonly string[]): RemoteControlSignals {
  const signals: RemoteControlSignals = {};
  let lastState: 'ready' | 'connecting' | null = null;

  for (const line of lines) {
    const ready = READY_LINE.exec(line);
    if (ready) {
      lastState = 'ready';
      signals.readyLabel = ready[1];
    } else if (CONNECTING_LINE.test(line)) {
      lastState = 'connecting';
    }
    const url = ENVIRONMENT_URL.exec(line);
    if (url) signals.environmentUrl = url[0];
    const capacity = CAPACITY_LINE.exec(line);
    if (capacity) signals.capacity = capacity[1];

    if (NOT_LOGGED_IN.test(line)) {
      signals.error = { code: 'not_logged_in', message: line };
    } else if (SUBSCRIPTION_REQUIRED.test(line) && signals.error?.code !== 'not_logged_in') {
      signals.error = { code: 'subscription_required', message: line };
    } else {
      const generic = ERROR_LINE.exec(line);
      if (generic && !signals.error) signals.error = { code: 'exited', message: generic[1] };
    }
  }

  if (lastState === 'ready') signals.connecting = false;
  else if (lastState === 'connecting') {
    signals.connecting = true;
    delete signals.readyLabel;
  }

  const last = lines[lines.length - 1];
  if (last && PROMPT_LINE.test(last)) {
    signals.prompt = lines.slice(-PROMPT_CONTEXT_LINES);
  }
  return signals;
}

/** Arguments for the CLI. Kept here so the verifier can pin them. */
export function remoteControlArgs(options: { spawnMode: string; permissionMode: string }): string[] {
  // --spawn is always passed: without it the CLI stops at an interactive
  // "Choose [1/2]" spawn-mode question on first run in a folder.
  return ['remote-control', '--spawn', options.spawnMode, '--permission-mode', options.permissionMode];
}

// ── Per-session Remote Control (`claude --resume <id> --remote-control`) ────

const SESSION_ACTIVE_LINE = /\/remote-control is active\b.*?(https:\/\/claude\.ai\/code\/session_[A-Za-z0-9_-]+)/;
const SESSION_CONNECTING_LINE = /^connecting…?$|^connecting\.\.\.$/i;
const SESSION_NAME_LIMIT = 60;

/** An arrow-key menu the TUI is waiting on (e.g. folder trust), with its options in display order. */
export interface SessionMenu {
  lines: string[];
  options: { label: string; selected: boolean }[];
}

export interface SessionRemoteControlSignals {
  /** claude.ai/code link of this session, once Remote Control is active. */
  sessionUrl?: string;
  connecting?: boolean;
  prompt?: string[];
  menu?: SessionMenu;
  error?: { code: RemoteControlErrorCode; message: string };
}

/** Reads the interactive TUI's Remote Control markers from cleaned lines (oldest first). */
export function interpretSessionRemoteControlLines(lines: readonly string[]): SessionRemoteControlSignals {
  const base = interpretRemoteControlLines(lines);
  const signals: SessionRemoteControlSignals = {};
  for (const line of lines) {
    const active = SESSION_ACTIVE_LINE.exec(line);
    if (active) {
      signals.sessionUrl = active[1];
      signals.connecting = false;
    } else if (SESSION_CONNECTING_LINE.test(line)) {
      signals.connecting = true;
    }
  }
  if (base.prompt) signals.prompt = base.prompt;
  const menu = interpretSessionMenu(lines);
  if (menu) signals.menu = menu;
  if (base.error && base.error.code !== 'exited') signals.error = base.error;
  return signals;
}

const MENU_FOOTER = /\bEnter to confirm\b/i;
const MENU_OPTION = /^(❯\s*)?(?:\d+\.\s*)?((?:Yes|No)\b.*)$/;
const MENU_CONTEXT_LINES = 14;

/**
 * Reads an open Yes/No menu such as the folder-trust dialog
 * ("❯ No, exit / Yes, I trust this folder · Enter to confirm"). Open only
 * while its footer is among the last lines, since the TUI redraws once answered.
 */
export function interpretSessionMenu(lines: readonly string[]): SessionMenu | undefined {
  // The footer must be the last real line: the TUI prints new content as soon
  // as the menu is answered. Escape-sequence residue such as "[>0q" is skipped.
  let footer = lines.length - 1;
  while (footer >= 0 && isTerminalResidue(lines[footer])) footer -= 1;
  if (footer < 0 || !MENU_FOOTER.test(lines[footer])) return undefined;
  const start = Math.max(0, footer - MENU_CONTEXT_LINES);
  const options: SessionMenu['options'] = [];
  const context: string[] = [];
  for (const line of lines.slice(start, footer + 1)) {
    if (/^[─━-]{8,}$/.test(line)) { context.length = 0; options.length = 0; continue; }
    const option = MENU_OPTION.exec(line);
    if (option) options.push({ label: option[2], selected: !!option[1] });
    context.push(line);
  }
  if (!options.some((option) => /^yes\b/i.test(option.label)) || !options.some((option) => /^no\b/i.test(option.label))) return undefined;
  return { lines: context, options };
}

function isTerminalResidue(line: string): boolean {
  return (line.match(/\p{L}/gu) ?? []).length <= 1;
}

/** Keys that move the menu selection to the Yes or No option and confirm it. */
export function sessionMenuAnswerKeys(menu: SessionMenu, yes: boolean): string {
  const target = menu.options.findIndex((option) => (yes ? /^yes\b/i : /^no\b/i).test(option.label));
  const current = Math.max(0, menu.options.findIndex((option) => option.selected));
  const step = target > current ? '\u001b[B' : '\u001b[A';
  return step.repeat(Math.abs(target - current)) + '\r';
}

/** Arguments that resume one Cortex session with Remote Control enabled. */
export function sessionRemoteControlArgs(sessionId: string, name: string): string[] {
  const label = name.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, SESSION_NAME_LIMIT) || 'Cortex session';
  return ['--resume', sessionId, '--remote-control', label];
}

/**
 * Text typed into the TUI composer. Bracketed paste keeps a multi-line message
 * as one prompt (a bare newline would submit early); the carriage return after
 * it submits.
 */
export function sessionComposerInput(text: string): { paste: string; submit: string } {
  // Strip the paste terminators so a message cannot end the paste early.
  // eslint-disable-next-line no-control-regex
  const safe = text.replace(/\u001b\[20[01]~/g, '');
  return { paste: `\u001b[200~${safe}\u001b[201~`, submit: '\r' };
}
