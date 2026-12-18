'use strict';
const path = require('node:path');

// macOS virtual key codes (Carbon Events.h). Only shortcuts and key holds
// use physical keys. Free text stays on the Unicode string input path.
const Key = Object.freeze({
  A: 0, S: 1, D: 2, F: 3, H: 4, G: 5, Z: 6, X: 7, C: 8, V: 9, B: 11,
  Q: 12, W: 13, E: 14, R: 15, Y: 16, T: 17,
  Num1: 18, Num2: 19, Num3: 20, Num4: 21, Num6: 22, Num5: 23, Equal: 24,
  Num9: 25, Num7: 26, Minus: 27, Num8: 28, Num0: 29, RightBracket: 30,
  O: 31, U: 32, LeftBracket: 33, I: 34, P: 35, Enter: 36, L: 37, J: 38,
  Quote: 39, K: 40, Semicolon: 41, Backslash: 42, Comma: 43, Slash: 44,
  N: 45, M: 46, Period: 47, Tab: 48, Space: 49, Grave: 50, Backspace: 51,
  Escape: 53, LeftCmd: 55, LeftWin: 55, LeftSuper: 55, LeftShift: 56,
  LeftAlt: 58, LeftControl: 59, F1: 122, F2: 120, F3: 99, F4: 118,
  F5: 96, F6: 97, F7: 98, F8: 100, F9: 101, F10: 109, F11: 103, F12: 111,
  Insert: 114, Home: 115, PageUp: 116, Delete: 117, End: 119, PageDown: 121,
  Left: 123, Right: 124, Down: 125, Up: 126,
});
const masks = new Map([[55, 1 << 20], [56, 1 << 17], [58, 1 << 19], [59, 1 << 18]]);
let native;
function post(code, down, flags) {
  if (!native) {
    const base = require('electron').app.isPackaged
      ? process.resourcesPath : path.join(__dirname, '../native/mac-keyboard/build');
    native = require(path.join(base, 'mac-keyboard.node'));
  }
  native.toggle(code, down, flags);
}

function createKeyboard(toggle = post) {
  let flags = 0;
  function send(code, down) {
    if (!Number.isInteger(code)) throw new Error('Unsupported macOS key');
    const mask = masks.get(code) || 0;
    const next = down ? flags | mask : flags & ~mask;
    toggle(code, down, next);
    flags = next;
  }
  return {
    pressKey(...codes) {
      const pressed = [];
      try {
        for (const code of codes) {
          send(code, true);
          pressed.push(code);
        }
      } catch (error) {
        for (const code of pressed.reverse()) send(code, false);
        throw error;
      }
    },
    releaseKey(...codes) {
      for (const code of codes) send(code, false);
    },
  };
}
module.exports = { Key, keyboard: createKeyboard(), createKeyboard };
