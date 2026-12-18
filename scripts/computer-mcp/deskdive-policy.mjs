import { isDestructiveKeyCombo, isDestructiveTypedText } from './cua-policy.mjs';

// Cortex-side policy for DeskDive's `desktop_act`. DeskDive's own Confirm gate
// needs a planner model that Cortex does not configure (Phase 0 measured a
// close-button click passing unconfirmed), so these checks are the gate.

export const ACT_KINDS = ['arrow', 'box', 'circle', 'click', 'drag', 'inspect', 'key', 'label', 'move', 'scroll', 'text', 'wait'];
// Pure overlay / read / delay actions never move the pointer or press keys.
const PASSIVE_KINDS = new Set(['arrow', 'box', 'circle', 'inspect', 'label', 'wait']);
const EXTRA_BLOCKED_COMBOS = new Set(['cmd+q', 'ctrl+q', 'alt+ctrl+delete', 'ctrl+delete+option']);
const MAX_TEXT = 4096;

export class DeskDivePolicyError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/** The single action key of a desktop_act argument, or null when malformed. */
export function actionKind(args) {
  const action = args?.action;
  if (!action || typeof action !== 'object' || Array.isArray(action)) return null;
  const keys = Object.keys(action);
  return keys.length === 1 && ACT_KINDS.includes(keys[0]) ? keys[0] : null;
}

export function isMutatingDeskDiveAction(args) {
  const kind = actionKind(args);
  return kind === null || !PASSIVE_KINDS.has(kind);
}

const KEY_ALIASES = { command: 'cmd', meta: 'cmd', super: 'cmd', '⌘': 'cmd', control: 'ctrl', '⌃': 'ctrl', del: 'delete' };

function chordString(chord) {
  return Array.isArray(chord)
    ? chord.map((part) => { const key = String(part).trim().toLowerCase(); return KEY_ALIASES[key] || key; }).join('+')
    : '';
}

/**
 * Throws DeskDivePolicyError for anything Cortex refuses outright. `update`
 * (semantic scene updates) is not an agent capability here.
 */
export function assertDeskDiveActAllowed(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new DeskDivePolicyError('desktop_act arguments are invalid.', 'invalid_request');
  if (args.update !== undefined) throw new DeskDivePolicyError('desktop_act update is not available; send one action.', 'update_not_allowed');
  const kind = actionKind(args);
  if (!kind) throw new DeskDivePolicyError('desktop_act needs exactly one action key.', 'invalid_action');
  if (kind === 'key') {
    const combo = chordString(args.action.key?.chord);
    if (!combo) throw new DeskDivePolicyError('desktop_act key needs a chord.', 'invalid_action');
    const sorted = combo.split('+').sort().join('+');
    if (isDestructiveKeyCombo(combo) || EXTRA_BLOCKED_COMBOS.has(sorted)) {
      throw new DeskDivePolicyError(`desktop_act refuses the destructive key combo "${combo}".`, 'destructive_key_blocked');
    }
  }
  if (kind === 'text') {
    const text = args.action.text;
    if (typeof text !== 'string' || text.length === 0) throw new DeskDivePolicyError('desktop_act text must be a non-empty string.', 'invalid_action');
    if (text.length > MAX_TEXT) throw new DeskDivePolicyError(`desktop_act text is limited to ${MAX_TEXT} characters.`, 'text_too_long');
    if (isDestructiveTypedText(text)) throw new DeskDivePolicyError('desktop_act refuses to type text matching a destructive command pattern.', 'destructive_text_blocked');
  }
}

/**
 * Keystrokes must not land in Cortex itself (the agent would type into its own
 * chat or settings). DeskDive's `active_window` is unreliable, so the caller
 * supplies the OS-reported frontmost app name.
 */
export function assertFrontAppAllowed(args, frontName, protectedApps) {
  const kind = actionKind(args);
  if (kind !== 'key' && kind !== 'text') return;
  if (!frontName) return;
  const front = String(frontName).trim().toLowerCase();
  if (protectedApps.some((name) => name.trim().toLowerCase() === front)) {
    throw new DeskDivePolicyError(`Keyboard input is blocked while ${frontName} is the front app. Click the target app first, then retry.`, 'front_app_protected');
  }
}

/** Redacted audit shape: never the typed text, only its length. */
export function auditShape(args) {
  const kind = actionKind(args);
  const detail = kind ? args.action[kind] : undefined;
  return {
    kind,
    textLength: kind === 'text' && typeof detail === 'string' ? detail.length : undefined,
    chordLength: kind === 'key' && Array.isArray(detail?.chord) ? detail.chord.length : undefined,
    commandId: typeof args?.envelope?.command_id === 'string' ? args.envelope.command_id.slice(0, 64) : undefined,
  };
}
