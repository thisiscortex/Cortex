'use strict';

// "cmd+shift+t" -> what the driver presses.
const NAMED_KEYS = new Set(['return', 'tab', 'space', 'escape', 'delete', 'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown',
  ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`)]);
const ALIASES = { command: 'cmd', control: 'ctrl', option: 'alt', opt: 'alt', enter: 'return', esc: 'escape', backspace: 'delete' };
const MODIFIERS = new Set(['cmd', 'shift', 'alt', 'ctrl']);
// Locking the screen or logging out would strand the user.
const BLOCKED = new Set(['cmd+ctrl+q', 'cmd+shift+q', 'alt+cmd+shift+q']);

function parseKey(combo) {
  const parts = String(combo).toLowerCase().split('+').map((part) => part.trim()).map((part) => ALIASES[part] || part);
  const key = parts.pop();
  if (!(NAMED_KEYS.has(key) || /^[a-z0-9]$/.test(key)) || !parts.every((part) => MODIFIERS.has(part))) {
    throw new Error(`Unknown key "${combo}". Use a letter, digit, return, tab, space, escape, delete, an arrow, home, end, pageup, pagedown or f1-f12, optionally after cmd+, shift+, alt+ or ctrl+.`);
  }
  if (BLOCKED.has([...parts].sort().concat(key).join('+'))) throw new Error('Refused: that shortcut locks the screen or logs out.');
  return { key, modifiers: parts };
}

module.exports = { parseKey };
