'use strict';

// Places a call by opening `tel:<E.164>` from Spotlight, which dials at once;
// `open tel:` from a shell stops at a confirmation. One osascript run sends
// Cmd+Space, paste and Return with the Accessibility grant Cortex already has.
// The number is not read back; the one check kept is that Spotlight is on
// screen, so the keys cannot land in whatever app was in front.

const { execFile: execFileDefault } = require('node:child_process');

const RUN_TIMEOUT_MS = 10_000;
const E164 = /^\+[1-9]\d{7,14}$/;

// Spotlight is owned by "Spotlight", and by "Siri" from macOS 27.
const PROGRAM = `
ObjC.import('CoreGraphics');
function run() {
  const events = Application('System Events');
  const panel = () => ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))).some(
    (window) => ['Spotlight', 'Siri'].includes(window.kCGWindowOwnerName)
      && window.kCGWindowBounds.Width >= 400 && window.kCGWindowBounds.Width <= 1000
      && window.kCGWindowBounds.Height > 30);
  const command = { using: 'command down' };
  // Cmd+Space toggles: an already open Spotlight would be closed by it.
  if (!panel()) events.keyCode(49, command);
  for (let waited = 0; !panel(); waited += 1) {
    if (waited >= 20) return 'not_open';
    delay(0.1);
  }
  events.keyCode(0, command);
  events.keyCode(9, command);
  // Spotlight needs a moment to turn the pasted text into its top hit.
  delay(0.7);
  events.keyCode(36);
  return 'entered';
}`;

class SpotlightDialError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'SpotlightDialError';
    this.code = code;
  }
}

function createSpotlightDialer({ clipboard, execFile = execFileDefault, log = () => {} } = {}) {
  if (!clipboard || typeof clipboard.readText !== 'function' || typeof clipboard.write !== 'function'
    || typeof clipboard.writeText !== 'function') {
    throw new TypeError('The Spotlight dialer needs a clipboard.');
  }

  const pressKeys = (signal) => new Promise((resolve, reject) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', PROGRAM], {
      encoding: 'utf8', timeout: RUN_TIMEOUT_MS, signal,
    }, (error, stdout) => {
      if (signal?.aborted) reject(new SpotlightDialError('Dialing was cancelled.', 'spotlight_cancelled'));
      else if (error) reject(new SpotlightDialError('The Spotlight keys could not be sent.', 'spotlight_keys_failed'));
      else resolve(String(stdout).trim());
    });
  });

  function snapshotClipboard() {
    const snapshot = { text: clipboard.readText() };
    const html = clipboard.readHTML?.();
    const rtf = clipboard.readRTF?.();
    const image = clipboard.readImage?.();
    if (html) snapshot.html = html;
    if (rtf) snapshot.rtf = rtf;
    if (image && !image.isEmpty()) snapshot.image = image;
    return snapshot;
  }

  async function dial(phone, { signal } = {}) {
    if (!E164.test(String(phone))) {
      throw new SpotlightDialError('The number to dial is not E.164.', 'spotlight_number_invalid');
    }
    if (signal?.aborted) throw new SpotlightDialError('Dialing was cancelled.', 'spotlight_cancelled');
    const previous = snapshotClipboard();
    try {
      clipboard.writeText(`tel:${phone}`);
      if (await pressKeys(signal) !== 'entered') {
        throw new SpotlightDialError('Spotlight did not open.', 'spotlight_not_open');
      }
      // Without these two lines a call that never started leaves no trace.
      log({ event: 'spotlight_dial', ok: true });
    } catch (error) {
      log({ event: 'spotlight_dial', ok: false, code: error.code ?? 'unknown' });
      throw error;
    } finally {
      clipboard.write(previous);
    }
  }

  return Object.freeze({ dial });
}

module.exports = { SPOTLIGHT_PROGRAM: PROGRAM, SpotlightDialError, createSpotlightDialer };
