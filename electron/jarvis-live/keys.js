'use strict';

// "cmd+shift+t" -> what the driver presses.
const NAMED_KEYS = new Set(['return', 'tab', 'space', 'escape', 'delete', 'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown',
  ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`)]);
const ALIASES = { command: 'cmd', control: 'ctrl', option: 'alt', opt: 'alt', enter: 'return', esc: 'escape', backspace: 'delete' };
const MODIFIERS = new Set(['cmd', 'shift', 'alt', 'ctrl']);
// Locking the screen or logging out would strand the user.
const BLOCKED = new Set(['cmd+ctrl+q', 'cmd+shift+q', 'alt+cmd+shift+q', 'alt+ctrl+delete']);

function parseKey(combo, platform = process.platform) {
  const parts = String(combo).toLowerCase().split('+').map((part) => part.trim()).map((part) => ALIASES[part] || part);
  const key = parts.pop();
  if (platform === 'win32') {
    for (let index = 0; index < parts.length; index += 1) if (parts[index] === 'cmd') parts[index] = 'ctrl';
  }
  const modifiers = [...new Set(parts)];
  if (!(NAMED_KEYS.has(key) || /^[a-z0-9]$/.test(key)) || !modifiers.every((part) => MODIFIERS.has(part))) {
    throw new Error(`Unknown key "${combo}". Use a letter, digit, return, tab, space, escape, delete, an arrow, home, end, pageup, pagedown or f1-f12, optionally after cmd+, shift+, alt+ or ctrl+.`);
  }
  if (BLOCKED.has([...modifiers].sort().concat(key).join('+'))) throw new Error('Refused: that shortcut locks the screen, logs out or opens a secure system surface.');
  return { key, modifiers };
}

module.exports = { parseKey };
