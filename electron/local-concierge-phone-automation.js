'use strict';

// Narrow macOS Phone accessibility runner used only by the reviewed Local
// Concierge adapter. The target is embedded in a JXA program written over the
// child's stdin, so the E.164 number never appears in argv, a URL, an Electron
// IPC payload, or the renderer. The script has no shell/network/file surface.

const { monitorCallEnd } = require('./local-concierge-call-audio-end');
const { spawn: spawnDefault, execFile: execFileDefault } = require('node:child_process');
const fsDefault = require('node:fs');
// Darwin 27 is macOS 27, whose call banner keeps its status on one known line.
const CALL_LINE_IS_AUTHORITATIVE = Number(require('node:os').release().split('.')[0]) >= 27;
const { createMacosSystemAudioRoute } = require('./local-concierge-system-audio-route');

const MAX_OUTPUT_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 45_000;
// The automated controller's enclosing dial command is 60 seconds. The
// fixed system-route prepare is bounded at nine seconds (six 1.5-second
// command-time slots), so leave a ten-second parent margin for it and JXA
// teardown.
const DIAL_TIMEOUT_MS = 50_000;
// Phone 26's iOS-hosted AX tree can take more than 20 seconds to traverse even
// after the Video menu has been read, and a cold-launched Phone's very first
// deep accessibility read has separately been measured occasionally taking
// several seconds beyond that on top. A single Apple Event read blocks this
// script's one thread for as long as it takes; nothing inside the script can
// bound that more tightly than giving it enough wall-clock room. Keep the
// read-only probe below the enclosing 60-second native controller budget
// (see probeTimeoutMs in electron/main.js), but do not misclassify a slow
// semantic End Call scan or a slow cold launch as missing Accessibility
// permission — see automatedReadiness()'s native_app_not_ready handling for
// the JXA-timeout-vs-real-permission-failure distinction this budget backs.
// wifiReadiness (≤5s) and the renderer media preflight (≤15s) both run
// before this JXA probe in the same enclosing 60-second controller budget
// (probeTimeoutMs in electron/main.js), so this cannot grow all the way to
// that ceiling without risking the outer timeout firing first on a slow day.
const PROBE_TIMEOUT_MS = 40_000;
// Physical Phone AX traversal has taken 20–26 seconds. Leave a small margin so
// an actual Call action is not marked unknown merely because End Call redraws
// after the first short AX snapshot.
const DIAL_TRANSITION_WINDOW_MS = 30_000;
// Press-only acceptance is already bound to the exact semantic Call AXPress.
// Give Phone a small redraw opportunity, then start muted Realtime promptly so
// it can hear the first answer instead of spending several more seconds in a
// post-press observation that cannot affect acceptance on this reviewed dev
// path.
const PRESS_ONLY_DIAL_SETTLE_MS = 500;
// Phone may asynchronously format a number after AXValue is set (for example
// as `+84 901 234 567`). Wait briefly for that field echo, but only accept a
// representation that retains the exact E.164 `+` and digits.
const DIAL_TARGET_ECHO_WINDOW_MS = 1_500;
// A cold-launched Phone can register its process with System Events well
// before it has actually created and populated its primary window — every
// caller reads process.windows[0] immediately after launchPhone() returns.
// Separately, a Phone process that is already running but whose person
// closed its window (without quitting the app) does not always reopen one
// just from setting frontmost; observed requiring the same Application(...)
// .activate() nudge a real Dock-icon click sends (NSApplication's
// reopen-with-no-visible-windows delegate call), tried once more if the
// window still is not there after the first wait.
const PHONE_WINDOW_READY_WINDOW_MS = 3_000;
// Phone opens its Keypad as an AXPopover child of the primary window, and it
// builds that popover asynchronously right after the system audio defaults were
// switched to the fixed BlackHole pair — which is exactly when Phone is busiest
// rebuilding. A single fixed redraw sleep reported
// `phone_keypad_surface_unavailable` on a Phone that did open the surface a
// moment later. Poll the same reviewed paths instead: fail-closed is unchanged,
// only the deadline is bounded rather than a guess.
const KEYPAD_SURFACE_WINDOW_MS = 3_000;
const KEYPAD_SURFACE_POLL_MS = 100;
// Measured on the physical Phone 26 toolbar: AXPress on the reviewed Keypad
// segment returns success and opens nothing, while a real mouse press on the
// same element opens the popover in about half a second. The real click is
// tried first for that reason; this bounds only the AXPress fallback used
// when the click itself could not be posted or did not open the surface.
const KEYPAD_PRESS_SURFACE_WINDOW_MS = 700;
// Ceiling for the settle wait after each reviewed Keypad digit press. Most
// presses redraw the field well under this; poll for the change instead of
// always paying the full amount.
const KEYPAD_DIGIT_SETTLE_WINDOW_MS = 120;
// `probe()` already performs the slow, fail-closed no-active-call proof. Its
// matching Keypad dial may reuse that proof only once and only while it is
// still fresh. This is deliberately the same window as the controller's
// readiness receipt: a stale or standalone dial falls back to the full proof.
// Widening it removes a redundant ~20s crawl between readiness and dial; dial
// still performs its own ~0.6s fresh recheck before any target is entered.
const FRESH_IDLE_PROOF_TTL_MS = 20_000;
const MONITOR_TIMEOUT_MS = 90_000;
// An aborted JXA observer normally exits as soon as SIGKILL is delivered, but
// its Promise currently rejects before macOS has reaped the child. Keep an
// exact semantic hangup prompt while never running a second AX program against
// Phone/NotificationCenter concurrently: wait only this short physical-exit
// window, then fail closed for manual recovery instead of overlapping writes.
const JXA_CHILD_DRAIN_TIMEOUT_MS = 1_000;
// Leave a bounded exit/serialization margin inside the child deadline. A
// 65-second inner loop could report unknown well before the monitor child was
// actually due, while running the loop right up to the parent deadline risks a
// force-kill during an AX traversal.
const MONITOR_JXA_WINDOW_MS = 80_000;
const MONITOR_END_TIMEOUT_MS = 150_000;
// An inbound watch is intentionally a long, low-frequency observation rather
// than a hot AX poll. A supervisor re-arms only after one bounded sample has
// completed, so it never contends with a native action for the Phone tree.
const WATCH_INBOUND_JXA_WINDOW_MS = 20_000;
const ANSWER_CONNECT_WINDOW_MS = 12_000;
const PHONE_NUMBER = /^\+[1-9]\d{7,14}$/;
const RESULT_CODE = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const MAX_EVIDENCE_SAMPLES = 24;
const COMMANDS = new Set(['probe', 'prepare', 'dial', 'watch_inbound', 'answer', 'monitor', 'monitor_end', 'reconcile_idle', 'hangup']);
const STAGES = new Set([
  'launch', 'launch_existing', 'launch_activate', 'launch_reopen', 'launch_ready', 'keypad',
  'audio_menu_open', 'audio_menu_items', 'audio_menu_done',
  'dial_preflight', 'dial_target', 'dial_audio', 'watch_inbound', 'answer_preflight', 'answer_press', 'answer_connect',
  'monitor', 'monitor_end', 'reconcile_idle', 'hangup', 'done',
]);
const TIMING_KEYS = new Set([
  'monitor_banner', 'monitor_end_banner', 'reconcile_banner', 'dial_fresh_idle_recheck', 'dial_current_call_proof',
  'dial_audio_verify', 'dial_keypad_open', 'dial_digit_entry', 'dial_call_press',
  'hangup_phone_end_buttons', 'hangup_notification_end_all_buttons',
  'hangup_notification_end', 'hangup_notification_end_buttons', 'hangup_notification_end_hint',
  'hangup_notification_end_tree', 'hangup_notification_end_scan',
  'hangup_banner', 'hangup_notification_end_fallback', 'hangup_dev_quit_facetime', 'hangup_idle_wait',
  'watch_inbound_scan', 'answer_ring_proof', 'answer_press', 'answer_connect_wait',
]);

class LocalConciergePhoneAutomationError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'LocalConciergePhoneAutomationError';
    this.code = code;
  }
}

function automationError(message, code) {
  throw new LocalConciergePhoneAutomationError(message, code);
}

function exactRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    automationError('The Phone automation request is invalid.', 'phone_automation_invalid');
  }
  const keys = Object.keys(input).sort();
  const expected = input.command === 'dial' ? ['command', 'phone'] : ['command'];
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    automationError('The Phone automation request is invalid.', 'phone_automation_invalid');
  }
  if (!COMMANDS.has(input.command) || (input.command === 'dial' && !PHONE_NUMBER.test(input.phone))) {
    automationError('The Phone automation request is invalid.', 'phone_automation_invalid');
  }
  return Object.freeze(input.command === 'dial'
    ? { command: input.command, phone: input.phone }
    : { command: input.command });
}

function jxaSource(request, {
  acceptPressOnlyDial = false,
  quitFaceTimeToEnd = false,
  freshIdleProof = false,
} = {}) {
  // The payload is produced only from exactRequest. JSON encoding prevents a
  // target from changing the program even if this boundary is later widened.
  const payload = JSON.stringify(request);
  return String.raw`
// Only used to press the reviewed Keypad control that ignores AXPress. Every
// other gesture in this program stays on System Events' semantic actions.
ObjC.import('CoreGraphics');
const REQUEST = ${payload};
const PHONE_BUNDLE_ID = 'com.apple.mobilephone';
const SYSTEM_SETTING = 'Use System Setting';
const DIAL_TRANSITION_WINDOW_MS = ${DIAL_TRANSITION_WINDOW_MS};
const PRESS_ONLY_DIAL_SETTLE_MS = ${PRESS_ONLY_DIAL_SETTLE_MS};
const DIAL_TARGET_ECHO_WINDOW_MS = ${DIAL_TARGET_ECHO_WINDOW_MS};
const PHONE_WINDOW_READY_WINDOW_MS = ${PHONE_WINDOW_READY_WINDOW_MS};
const KEYPAD_SURFACE_WINDOW_MS = ${KEYPAD_SURFACE_WINDOW_MS};
const KEYPAD_SURFACE_POLL_MS = ${KEYPAD_SURFACE_POLL_MS};
const KEYPAD_PRESS_SURFACE_WINDOW_MS = ${KEYPAD_PRESS_SURFACE_WINDOW_MS};
const KEYPAD_DIGIT_SETTLE_WINDOW_MS = ${KEYPAD_DIGIT_SETTLE_WINDOW_MS};
const ACCEPT_PRESS_ONLY_DIAL = ${acceptPressOnlyDial ? 'true' : 'false'};
const QUIT_FACETIME_TO_END = ${quitFaceTimeToEnd ? 'true' : 'false'};
const FRESH_IDLE_PROOF = ${freshIdleProof ? 'true' : 'false'};
const CALL_LINE_IS_AUTHORITATIVE = ${CALL_LINE_IS_AUTHORITATIVE ? 'true' : 'false'};
const WATCH_INBOUND_JXA_WINDOW_MS = ${WATCH_INBOUND_JXA_WINDOW_MS};
const ANSWER_CONNECT_WINDOW_MS = ${ANSWER_CONNECT_WINDOW_MS};
// The owning NotificationCenter banner follows the system language rather
// than Phone's language. Keep this semantic matcher narrow and versioned: it
// recognizes the reviewed English and Vietnamese call-kind labels, but never
// treats a timer alone as a live call.
const LIVE_CALL_KIND_LABEL = /facetime|phone|audio/i;
const END_CALL_CONTROL_LABEL = /(?:^|\s)(?:end|end\s*call|hang\s*up|disconnect|leave|decline)(?:\s|$)/i;
// Incoming controls must be exact, anchored semantic labels. In particular,
// this vocabulary must never overlap END_CALL_CONTROL_LABEL: decline is an
// end-call action on a live banner, never an answer selector.
const INCOMING_ACCEPT_CONTROL_LABEL = /^(?:accept|answer|answer\s*call)$/i;
const INCOMING_DECLINE_CONTROL_LABEL = /^(?:decline|dismiss|reject|ignore)$/i;
// Measured in the primary NotificationCenter Continuity banner on this
// reviewed macOS layout. entireContents() excludes the window itself, while
// the older bounded traversal included it, so its observed node 98 is index
// 97 here. The surrounding entries absorb wrapper redraws; every candidate is
// still required to be a visible, enabled semantic End control before AXPress.
const PRIMARY_NOTIFICATION_END_CONTENT_HINTS = [97, 96, 98, 95, 99, 94, 100, 93, 101];

function safe(run, fallback) {
  try { const value = run(); return value === undefined || value === null ? fallback : value; }
  catch (_) { return fallback; }
}
function text(run) { return String(safe(run, '')); }
function sleep(seconds) { delay(seconds); }
function stage(value) { console.log('CORTEX_PHONE_STAGE:' + value); }
let timingRecords = 0;
function timing(label, startedAt, always) {
  const elapsed = Math.max(0, Date.now() - startedAt);
  // Only fixed timing keys and durations cross the child boundary. Keeping a
  // small cap prevents a sluggish AX tree from growing diagnostics with every
  // monitor sample.
  if (timingRecords < 8 && (always || elapsed >= 250)) {
    console.log('CORTEX_PHONE_TIMING:' + label + ':' + elapsed);
    timingRecords += 1;
  }
  return elapsed;
}
function phoneProcess() {
  const events = Application('System Events');
  const process = safe(() => events.processes.byName('Phone'), null);
  if (!process) throw new Error('phone_process_missing');
  return process;
}
function elementAt(root, path) {
  let current = root;
  for (let index = 0; index < path.length; index += 1) {
    const children = safe(() => current.uiElements(), []);
    current = children[path[index]];
    if (!current) return null;
  }
  return current;
}
function phoneWindow(process) {
  return safe(() => process.windows[0], null);
}
function hasExactControlLabel(element, wanted) {
  return [name(element), description(element)].some((entry) => entry === wanted);
}
function directKeypadControl(process) {
  // Physical Phone 26 inspection: the toolbar's Keypad segment is a visible,
  // enabled AXButton at this fixed path and exposes its semantic label through
  // AXDescription. This reviewed path deliberately avoids Recents/Contacts
  // search resolution entirely.
  const window = phoneWindow(process);
  if (!window) return null;
  // Phone 26 nests the segment at [1,2,0,0] and calls it "Keypad"; on macOS 27
  // it is the toolbar child [1,2] itself, described as "keypad".
  return [[[1, 2, 0, 0], 'Keypad'], [[1, 2], 'keypad']].reduce((found, [path, label]) => {
    if (found) return found;
    const control = elementAt(window, path);
    return control
      && role(control) === 'AXButton'
      && visible(control)
      && enabled(control)
      && hasExactControlLabel(control, label)
      ? control
      : null;
  }, null);
}
// macOS 27 puts a line picker (AXPopUpButton) first in the Keypad popover, which
// shifts the number field, digit grid and Call button down by one.
function directKeypadChild(window, index, ...rest) {
  const base = [5, 0, 0, 0, 0, 0, 0];
  const first = elementAt(window, [...base, 0]);
  const offset = first && role(first) === 'AXPopUpButton' ? 1 : 0;
  return elementAt(window, [...base, index + offset, ...rest]);
}
function directKeypadNumberFieldIn(window) {
  // Phone 26's Keypad is an AXPopover at child 5 of the primary window—opened
  // through the reviewed Keypad control or already present—and the direct dial
  // field has this fixed path inside it. Do not discover it by scanning the full
  // process: a changed path fails closed before any target is entered.
  if (!window) return null;
  const field = directKeypadChild(window, 0, 0);
  return field
    && role(field) === 'AXTextField'
    && visible(field)
    && enabled(field)
    ? field
    : null;
}
function directKeypadCallControlIn(window) {
  if (!window) return null;
  const control = directKeypadChild(window, 2);
  return control
    && role(control) === 'AXButton'
    && visible(control)
    && enabled(control)
    && hasExactControlLabel(control, 'Call')
    ? control
    : null;
}
function directKeypadDigitGridIn(window) {
  return window ? directKeypadChild(window, 1) : null;
}
function exactKeypadDigitControl(element, digit) {
  return element
    && role(element) === 'AXButton'
    && visible(element)
    && enabled(element)
    && hasExactControlLabel(element, digit)
    ? element
    : null;
}
function directKeypadDigitControlIn(grid, digit) {
  // Physical Phone 26's iOS-hosted Keypad exposes these exact semantic
  // buttons. There is no AX plus button, so dialNumber writes only the inert
  // leading plus to the empty reviewed field and enters every phone digit by
  // its corresponding Keypad AXPress.
  //
  // The caller resolves the grid container once for the whole number, not
  // per digit: walking the fixed nine-level path from the window root for
  // every single digit was measured costing several hundred milliseconds
  // each on this iOS-hosted tree (an order of magnitude more than the digit
  // press itself). The grid container element stays put across a redraw —
  // only its button children get recreated — so re-reading its children
  // fresh on every digit (one Apple event) stays correct even if Phone
  // redraws the grid between presses, while skipping the seven levels above
  // it that never change once the grid has been found.
  const index = ({ '1': 0, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '0': 11 })[digit];
  if (!Number.isInteger(index) || !grid) return null;
  const children = safe(() => grid.uiElements(), []);
  const direct = exactKeypadDigitControl(children[index], digit);
  if (direct) return direct;
  const matches = children
    .map((child) => exactKeypadDigitControl(child, digit))
    .filter(Boolean);
  return matches.length === 1 ? matches[0] : null;
}
function reviewedDirectKeypadSurface(process) {
  // Keep one AX window object for the entire number-entry transaction. Phone
  // can reorder its primary window during a keypad redraw; reacquiring it per digit
  // could otherwise jump from the reviewed Keypad surface back to Recents.
  const window = phoneWindow(process);
  const field = directKeypadNumberFieldIn(window);
  const call = directKeypadCallControlIn(window);
  return field && call ? { window, field, call } : null;
}
function emptyReviewedDirectKeypadSurface(process) {
  const keypad = reviewedDirectKeypadSurface(process);
  return keypad && value(keypad.field) === '' ? keypad : null;
}
function exactE164KeypadEcho(rendered) {
  if (rendered === REQUEST.phone) return true;
  // The reviewed Phone field can add visual whitespace, parentheses, dots, or
  // hyphens. Do not treat local-number rendering, a dropped plus sign, any extra
  // digit, or arbitrary text as the authorized E.164 number.
  if (!/^\+[0-9\s().-]+$/.test(rendered)) return false;
  return rendered.replace(/[\s().-]+/g, '') === REQUEST.phone;
}
function waitForExactE164KeypadEcho(field) {
  const started = Date.now();
  do {
    if (exactE164KeypadEcho(value(field))) return true;
    sleep(0.1);
  } while (Date.now() - started < DIAL_TARGET_ECHO_WINDOW_MS);
  return false;
}
function waitForKeypadFieldChange(field, previousValue, windowMs) {
  // Most presses redraw the field well under the fixed ceiling this replaces;
  // poll for the actual change instead of always paying the worst case. A
  // press whose field never changes still waits out the same bound as before.
  const started = Date.now();
  do {
    if (value(field) !== previousValue) return true;
    sleep(0.02);
  } while (Date.now() - started < windowMs);
  return false;
}
function enterExactE164ThroughKeypad(keypad) {
  // This was exercised against the physical Phone 26 Keypad. Writing a full
  // number to AXValue can leave an unverified formatted field; establish only
  // the harmless plus prefix that Phone exposes no button for, then use each
  // reviewed Keypad digit control.
  keypad.field.value = '+';
  sleep(0.2);
  if (value(keypad.field) !== '+') return { ok: false, code: 'phone_keypad_plus_unavailable' };
  // Resolve the grid container once for the whole number. See
  // directKeypadDigitControlIn for why this is still safe against a redraw
  // between presses.
  const grid = directKeypadDigitGridIn(keypad.window);
  for (const digit of REQUEST.phone.slice(1)) {
    const control = directKeypadDigitControlIn(grid, digit);
    const beforePress = value(keypad.field);
    if (!control || !pressExactAXPress(control)) {
      // Capture only digit-redacted shape evidence on this failure boundary.
      // It is read-only and makes the next real failure actionable without
      // scanning Contacts or retaining any target text.
      dumpAllWindows('keypad_digit_missing');
      return { ok: false, code: 'phone_keypad_digit_control_missing' };
    }
    waitForKeypadFieldChange(keypad.field, beforePress, KEYPAD_DIGIT_SETTLE_WINDOW_MS);
  }
  return waitForExactE164KeypadEcho(keypad.field)
    ? { ok: true }
    : { ok: false, code: 'phone_keypad_value_mismatch' };
}
function waitForDirectKeypadSurface(process, windowMs) {
  // Phone builds the popover asynchronously. Poll the exact reviewed paths
  // within a bounded window; this is not a Recents-tree traversal and it never
  // widens what counts as the surface.
  const started = Date.now();
  do {
    const surface = reviewedDirectKeypadSurface(process);
    if (surface) return surface;
    sleep(KEYPAD_SURFACE_POLL_MS / 1000);
  } while (Date.now() - started < windowMs);
  return null;
}
function clickPoint(x, y) {
  return safe(() => {
    const target = $.CGPointMake(x, y);
    const down = $.CGEventCreateMouseEvent($(), $.kCGEventLeftMouseDown, target, $.kCGMouseButtonLeft);
    const up = $.CGEventCreateMouseEvent($(), $.kCGEventLeftMouseUp, target, $.kCGMouseButtonLeft);
    if (!down || !up) return false;
    $.CGEventPost($.kCGHIDEventTap, down);
    sleep(0.05);
    $.CGEventPost($.kCGHIDEventTap, up);
    return true;
  }, false);
}
function clickReviewedControlCenter(window, control) {
  // Phone's toolbar segment ignores AXPress, so the only way to reach its
  // Keypad is a real mouse press. Aim it at the center of the control that was
  // already resolved through the reviewed index path and verified to be a
  // visible, enabled Keypad button — never at a remembered screen position.
  // Require that center to lie inside the reviewed Phone window before posting
  // anything, so a stale or garbage AX frame cannot click an unrelated app.
  //
  // A PID-targeted post (CGEventPostToPid) was tried here to avoid moving the
  // person's real pointer, but measured unreliable: the popover's hit-testing
  // did not open on the PID-direct path on the physical Mac this was tested
  // on, and the code fell through to the slower AXPress fallback below every
  // time (~3s lost per dial). Posting to the global HID tap is what was
  // actually verified to open the popover reliably, so it stays the primary
  // mechanism despite moving the real cursor for this one press.
  const point = safe(() => control.position(), null);
  const size = safe(() => control.size(), null);
  const origin = safe(() => window.position(), null);
  const extent = safe(() => window.size(), null);
  if (!point || !size || !origin || !extent) return false;
  if (!(size[0] > 0 && size[1] > 0 && extent[0] > 0 && extent[1] > 0)) return false;
  const x = point[0] + size[0] / 2;
  const y = point[1] + size[1] / 2;
  if (x < origin[0] || x > origin[0] + extent[0]) return false;
  if (y < origin[1] || y > origin[1] + extent[1]) return false;
  return clickPoint(x, y);
}
function openDirectKeypad(process) {
  // A person may already have Phone on its reviewed Keypad surface. Reuse it
  // only after both exact controls are present; dialNumber still rejects any
  // non-empty field before it can bind a target.
  const alreadyOpen = reviewedDirectKeypadSurface(process);
  if (alreadyOpen) return alreadyOpen;
  const keypad = directKeypadControl(process);
  if (!keypad) return null;
  // A mouse press lands wherever the pointer is aimed, so the reviewed Phone
  // window has to own the event. Assert it before the AXPress too: activation is
  // cheap, and an iOS-hosted view that has never been active is exactly where
  // AXPress was observed to be ignored.
  safe(() => { process.frontmost = true; return true; }, false);
  sleep(0.15);
  // Try the real mouse press first: measured on Phone 26's toolbar to
  // reliably open the popover in about half a second, while AXPress on the
  // same control was observed returning success and opening nothing. Paying
  // AXPress's dead window before every click made every dial visibly stall
  // on a press that never does anything. A successful click is not itself
  // evidence of a surface — only the reviewed paths waited for below are.
  const window = phoneWindow(process);
  if (window && clickReviewedControlCenter(window, keypad)) {
    const clicked = waitForDirectKeypadSurface(process, KEYPAD_SURFACE_WINDOW_MS);
    if (clicked) return clicked;
  }
  // Fall back to the semantic action only if the click itself could not be
  // posted (stale/zero-sized geometry) or the surface still did not appear —
  // a build that does honour AXPress must not pay for a click first.
  if (pressExactAXPress(keypad)) {
    return waitForDirectKeypadSurface(process, KEYPAD_PRESS_SURFACE_WINDOW_MS);
  }
  return null;
}
function directSearchResultSurface(process) {
  const window = phoneWindow(process);
  if (!window) return null;
  // Anchor the complete allowlisted collection, not one recent-call row below
  // it. This is the only bounded surface over which uniqueness can be proven.
  const surface = elementAt(window, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  return surface && identifier(surface) === 'RecentsTabCollectionView' ? surface : null;
}
function boundedElements(root, maxNodes) {
  if (!root) return [];
  const result = [];
  const stack = [{ element: root }];
  while (stack.length && result.length < maxNodes) {
    const current = stack.pop();
    result.push(current);
    const children = safe(() => current.element.uiElements(), []);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push({ element: children[index] });
    }
  }
  return result;
}
function boundedWindowElements(window, maxNodes) {
  if (!window) return [];
  const result = [];
  const stack = [{ element: window, depth: 0 }];
  while (stack.length && result.length < maxNodes) {
    const current = stack.pop();
    result.push(current.element);
    if (current.depth >= 20) continue;
    const children = safe(() => current.element.uiElements(), []);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push({ element: children[index], depth: current.depth + 1 });
    }
  }
  return result;
}
function boundedProcessElements(process, maxNodes) {
  // Main window only. Every extra window costs seconds of Apple-event traffic
  // on this iOS-hosted tree, and the measured live-call surface is not in
  // Phone at all, so paying that on the dial hot path only made the caller
  // wait longer. Diagnostics still enumerate every window explicitly.
  return boundedWindowElements(phoneWindow(process), maxNodes);
}
function role(element) { return text(() => element.role()); }
function subrole(element) { return text(() => element.subrole()); }
function name(element) { return text(() => element.name()); }
function description(element) { return text(() => element.description()); }
function value(element) { return text(() => element.value()); }
function identifier(element) {
  // Phone 26 exposes AXIdentifier in the bounded attribute collection while
  // its generated identifier() accessor can return an empty string. Accept
  // only the one reviewed collection identifier, whether it comes from that
  // accessor or from an attribute whose name is exactly AXIdentifier.
  const direct = text(() => element.identifier());
  if (direct === 'RecentsTabCollectionView') return direct;
  const attributes = safe(() => element.attributes(), []);
  const limit = Math.min(Number(safe(() => attributes.length, 0)) || 0, 32);
  for (let index = 0; index < limit; index += 1) {
    const attribute = attributes[index];
    if (text(() => attribute.name()) !== 'AXIdentifier') continue;
    const candidate = text(() => attribute.value());
    return candidate === 'RecentsTabCollectionView' ? candidate : '';
  }
  return '';
}
function hasExactIdentifier(element, wanted) {
  if (text(() => element.identifier()) === wanted) return true;
  const attributes = safe(() => element.attributes(), []);
  const limit = Math.min(Number(safe(() => attributes.length, 0)) || 0, 32);
  let found = false;
  for (let index = 0; index < limit; index += 1) {
    const attribute = attributes[index];
    if (text(() => attribute.name()) !== 'AXIdentifier') continue;
    if (found) return false;
    found = true;
    if (text(() => attribute.value()) !== wanted) return false;
  }
  return found;
}
function enabled(element) { return safe(() => element.enabled() === true, false); }
function visible(element) {
  const explicit = safe(() => element.visible(), null);
  if (explicit === true || explicit === false) return explicit;
  // Some Phone AX proxies omit AXVisible. Positive on-screen geometry is the
  // bounded fallback; a stale/hidden zero-sized result is never clickable.
  const size = safe(() => element.size(), null);
  return Array.isArray(size) && size.length === 2
    && Number(size[0]) > 0 && Number(size[1]) > 0;
}
function actionNames(element) {
  return safe(() => element.actions().map((action) => text(() => action.name())), []);
}
function isPhoneCallControl(element) {
  return role(element) === 'AXButton'
    && [name(element), description(element)].some((entry) => entry === 'Call');
}
function press(element) {
  // A no-throw System Events click() is not evidence that Phone accepted a
  // call action: the iOS-hosted Recents control can acknowledge it without
  // leaving the row. Require exactly one semantic AXPress action for Call,
  // while retaining the existing bounded behavior for the Video and End Call
  // controls that share this helper.
  if (isPhoneCallControl(element)) return pressExactAXPress(element);
  // System Events' direct click is substantially faster for the iOS-hosted
  // Phone tree. Enumerating AXAction objects first can block on a stale SwiftUI
  // bridge even though the same control accepts click immediately.
  if (safe(() => { element.click(); return true; }, false)) return true;
  const actions = safe(() => element.actions(), []);
  for (let index = 0; index < actions.length; index += 1) {
    if (text(() => actions[index].name()) === 'AXPress') {
      actions[index].perform();
      return true;
    }
  }
  return false;
}
function pressExactAXPress(element) {
  const actions = safe(() => element.actions(), []);
  const presses = actions.filter((action) => text(() => action.name()) === 'AXPress');
  if (presses.length !== 1) return false;
  return safe(() => { presses[0].perform(); return true; }, false);
}
function redactLabel(raw) {
  // Digits are removed before this label can reach a log: a live-call surface
  // can contain the dialed number as well as the elapsed timer. Shape is what
  // matters for a selector diagnostic, so keep only a short ASCII skeleton.
  return String(raw || '')
    .replace(/[0-9]/g, '#')
    .replace(/[^\x20-\x7e]/g, '')
    .trim()
    .slice(0, 24);
}
function dumpEvidence(elements, endPresent) {
  const seen = [];
  for (let index = 0; index < elements.length && seen.length < 40; index += 1) {
    const element = elements[index];
    const elementRole = role(element);
    if (elementRole !== 'AXButton' && elementRole !== 'AXStaticText' && elementRole !== 'AXHeading') continue;
    const label = redactLabel(name(element) || description(element) || value(element));
    if (!label) continue;
    seen.push({ r: elementRole, t: label, v: visible(element), e: enabled(element) });
  }
  console.log('CORTEX_PHONE_EVIDENCE:' + JSON.stringify({ end: !!endPresent, items: seen }));
}
function dumpKeypadCandidates(tag) {
  // The reviewed Keypad selectors are fixed index paths. When they miss, the
  // only useful diagnostic is where the equivalent controls actually live, so
  // walk the Phone window once and report the index path of every text field
  // and every single-digit / Call button. Labels are redacted the same way as
  // every other dump, and the walk is bounded in both nodes and depth.
  const window = phoneWindow(phoneProcess());
  if (!window) {
    console.log('CORTEX_PHONE_KEYPAD:' + JSON.stringify({ tag, nodes: 0, candidates: [] }));
    return;
  }
  const candidates = [];
  const stack = [{ element: window, path: [], depth: 0 }];
  let nodes = 0;
  while (stack.length && nodes < 900 && candidates.length < 24) {
    const current = stack.pop();
    nodes += 1;
    const currentRole = role(current.element);
    const label = redactLabel(
      name(current.element) || description(current.element) || value(current.element),
    );
    // A single digit is redacted to a hash character, so a keypad digit button
    // reads as one hash. That recognizes the surface without logging a number.
    const digitLike = currentRole === 'AXButton' && label === '#';
    const callLike = currentRole === 'AXButton' && /^call$/i.test(label);
    if (currentRole === 'AXTextField' || digitLike || callLike) {
      candidates.push({
        r: currentRole,
        t: label,
        p: current.path.slice(0, 14),
        id: String(safe(() => identifier(current.element), '')).slice(0, 40),
        v: visible(current.element),
        e: enabled(current.element),
      });
    }
    if (current.depth >= 20) continue;
    const children = safe(() => current.element.uiElements(), []);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push({
        element: children[index],
        path: current.path.concat(index),
        depth: current.depth + 1,
      });
    }
  }
  console.log('CORTEX_PHONE_KEYPAD:' + JSON.stringify({ tag, nodes, candidates }));
}
function dumpAllWindows(tag) {
  // The live-call surface is only ever searched inside windows[0]. If Phone
  // hosts an active call in another window, sheet, or panel, every selector
  // above is looking at the wrong subtree and no call can ever be proved.
  // Enumerate each window's shape once so that stays visible in diagnostics.
  const windows = safe(() => phoneProcess().windows(), []);
  const limit = Math.min(Number(safe(() => windows.length, 0)) || 0, 6);
  const dump = [];
  for (let index = 0; index < limit; index += 1) {
    const window = windows[index];
    const items = [];
    const elements = boundedElements(window, 160);
    for (let entry = 0; entry < elements.length && items.length < 30; entry += 1) {
      const element = elements[entry].element;
      const elementRole = role(element);
      if (elementRole !== 'AXButton' && elementRole !== 'AXStaticText' && elementRole !== 'AXHeading') continue;
      const label = redactLabel(name(element) || description(element) || value(element));
      if (!label) continue;
      items.push({ r: elementRole, t: label, v: visible(element), e: enabled(element) });
    }
    dump.push({
      w: index,
      role: role(window),
      subrole: subrole(window),
      title: redactLabel(name(window)),
      nodes: elements.length,
      items,
    });
  }
  console.log('CORTEX_PHONE_WINDOWS:' + JSON.stringify({ tag, count: limit, windows: dump }));
  dumpCallHosts(tag);
}
function dumpCallHosts(tag) {
  // Read-only locator for the surface that actually hosts a live Continuity
  // call. macOS can present call controls from a notification or system UI
  // process rather than the Phone window this adapter drives. Nothing here
  // clicks, focuses, or mutates: it only reports bounded shapes from a fixed
  // process allowlist so the correct owner can be identified once.
  const hosts = ['FaceTime', 'NotificationCenter', 'ControlCenter'];
  const dump = [];
  for (let index = 0; index < hosts.length; index += 1) {
    const events = Application('System Events');
    const host = safe(() => events.processes.byName(hosts[index]), null);
    if (!host) continue;
    const windows = safe(() => host.windows(), []);
    const count = Math.min(Number(safe(() => windows.length, 0)) || 0, 4);
    const items = [];
    for (let entry = 0; entry < count && items.length < 24; entry += 1) {
      const elements = boundedWindowElements(windows[entry], 80);
      for (let node = 0; node < elements.length && items.length < 24; node += 1) {
        const element = elements[node];
        const elementRole = role(element);
        if (elementRole !== 'AXButton' && elementRole !== 'AXStaticText') continue;
        const label = redactLabel(name(element) || description(element) || value(element));
        if (!label) continue;
        items.push({ w: entry, r: elementRole, t: label, v: visible(element), e: enabled(element) });
      }
    }
    dump.push({ app: hosts[index], windows: count, items });
  }
  if (dump.length) console.log('CORTEX_PHONE_HOSTS:' + JSON.stringify({ tag, hosts: dump }));
}
// Phone 26 shows the timer alone ("0:12"); macOS 27 appends it to the line
// label ("From Your iPhone - 0:12"). The iPhone requirement keeps an ordinary
// notification that ends in a clock time from reading as a live call. The
// pattern is built from a string because this script is itself a template.
function isElapsedCallLabel(label) {
  return new RegExp('^[0-9]{1,2}:[0-9]{2}(:[0-9]{2})?$').test(label)
    || new RegExp('iphone.* [-–—] [0-9]{1,2}:[0-9]{2}(:[0-9]{2})?$', 'i').test(label);
}
function bannerHasLiveCallSignals(elements) {
  // Require two independent signals in the same banner window — an elapsed
  // time label and a call-kind label — so an ordinary notification that merely
  // carries a clock-like timestamp is not read as a live call.
  let elapsed = false;
  let callKind = false;
  for (let node = 0; node < elements.length; node += 1) {
    const element = elements[node];
    if (role(element) !== 'AXStaticText') continue;
    // NotificationCenter may place its localized call-kind string in a
    // description rather than a name. These are bounded AX values from the
    // same window; no raw label leaves the native child.
    const label = text(() => element.name())
      || text(() => element.description())
      || text(() => element.value());
    const trimmed = label.trim();
    if (isElapsedCallLabel(trimmed)) elapsed = true;
    if (LIVE_CALL_KIND_LABEL.test(trimmed)) callKind = true;
  }
  return elapsed && callKind;
}
function staticTextBannerHasLiveCallSignals(elements) {
  // The role-scoped static-text collection avoids one recursive UI-element
  // Apple event per node when the reviewed banner exposes its two primary
  // labels directly, while retaining the recursive fallback below for a
  // layout that does not.
  let elapsed = false;
  let callKind = false;
  for (let node = 0; node < elements.length; node += 1) {
    const element = elements[node];
    const label = text(() => element.name())
      || text(() => element.description())
      || text(() => element.value());
    const trimmed = label.trim();
    if (isElapsedCallLabel(trimmed)) elapsed = true;
    if (LIVE_CALL_KIND_LABEL.test(trimmed)) callKind = true;
  }
  return elapsed && callKind;
}
function primaryWindowStaticTexts(window, maxNodes) {
  const staticTexts = safe(() => window.staticTexts(), []);
  const limit = Math.min(Number(safe(() => staticTexts.length, 0)) || 0, maxNodes);
  const result = [];
  for (let index = 0; index < limit; index += 1) result.push(staticTexts[index]);
  return result;
}
// macOS 27: eleven single-child wrappers, then the text group's third child.
// The chained specifier is only resolved when description() is read.
function macos27CallLineLabel(window) {
  return text(() => {
    let node = window;
    for (let depth = 0; depth < 11; depth += 1) node = node.uiElements[0];
    return node.uiElements[2].uiElements[2].description();
  }).trim();
}
function fastLiveCallBanner() {
  // The current Phone 26 Continuity banner is the primary NotificationCenter
  // window. Its End control is also visible while an outgoing call is still
  // ringing, so it is a hangup selector only and must never prove that the
  // callee answered. Connection requires the paired elapsed-time and
  // call-kind labels below; otherwise ringback could enter the AI input and
  // consume the first speech turn before the person answers.
  const events = Application('System Events');
  const host = safe(() => events.processes.byName('NotificationCenter'), null);
  if (!host) return false;
  const windows = safe(() => host.windows(), []);
  const window = windows[0];
  if (!window) return false;
  // Reading the line label by its fixed path costs one Apple event; walking to
  // it took seconds, during which the person who answered heard nothing.
  const line = macos27CallLineLabel(window);
  // While ringing that line has no timer. Falling through to the walk then cost
  // about seven seconds per poll, which delayed noticing the answer.
  if (line && (CALL_LINE_IS_AUTHORITATIVE || new RegExp('iphone', 'i').test(line))) return isElapsedCallLabel(line);
  if (staticTextBannerHasLiveCallSignals(primaryWindowStaticTexts(window, 8))) return true;
  return bannerHasLiveCallSignals(boundedWindowElements(window, 32));
}
function deepLiveCallBanner() {
  // Cold-path compatibility proof for readiness/preflight and an unexpected
  // banner layout. It must never sit in the per-half-second connected/ended
  // polling loop: this deliberately broad scan is safe but expensive on the
  // iOS-hosted AX tree.
  const events = Application('System Events');
  const host = safe(() => events.processes.byName('NotificationCenter'), null);
  if (!host) return false;
  const windows = safe(() => host.windows(), []);
  const limit = Math.min(Number(safe(() => windows.length, 0)) || 0, 6);
  for (let index = 0; index < limit; index += 1) {
    const elements = boundedWindowElements(windows[index], 60);
    if (bannerHasLiveCallSignals(elements)) return true;
  }
  return false;
}
function incomingControlMatches(element, matcher) {
  if (role(element) !== 'AXButton' || !visible(element) || !enabled(element)) return false;
  return [name(element), description(element), value(element)]
    .some((entry) => matcher.test(String(entry).trim()));
}
// macOS 27.0.1 draws the call banner in another process: NotificationCenter
// shows one empty group, with no buttons and no text, under this identifier.
function isCallBannerShell(element) {
  const attributes = safe(() => element.attributes(), []);
  const limit = Math.min(Number(safe(() => attributes.length, 0)) || 0, 32);
  for (let index = 0; index < limit; index += 1) {
    const attribute = attributes[index];
    if (text(() => attribute.name()) !== 'AXIdentifier') continue;
    return text(() => attribute.value()) === 'FACETIME_NOTIFICATION';
  }
  return false;
}
// Where Accept sits in that banner, measured on a 338x81 ringing banner. A
// frame of another shape is never clicked.
function emptyBannerAcceptPoint(shell) {
  const origin = safe(() => shell.position(), null);
  const size = safe(() => shell.size(), null);
  if (!origin || !size || size[0] < 260 || size[0] > 460 || size[1] < 60 || size[1] > 120) return null;
  return [origin[0] + size[0] * 0.87, origin[1] + size[1] * 0.31];
}
function incomingCallBannerIn(window) {
  const elements = boundedWindowElements(window, 80);
  // A connected/live banner is never eligible for answer even if its tree
  // happens to retain stale action controls during a redraw.
  if (bannerHasLiveCallSignals(elements)) return null;
  let accept = null;
  let decline = null;
  for (let node = 0; node < elements.length; node += 1) {
    const element = elements[node];
    if (!accept && incomingControlMatches(element, INCOMING_ACCEPT_CONTROL_LABEL)) accept = element;
    if (!decline && incomingControlMatches(element, INCOMING_DECLINE_CONTROL_LABEL)) decline = element;
  }
  // Incoming Continuity banners vary their title/static-text layout by macOS
  // release and carrier. The exact, visible Accept + Decline pair in one
  // NotificationCenter window is the actionable incoming-call signal; do not
  // let an optional presentation label suppress the user-armed answer action.
  // Never guess beside real controls: a banner that exposes any button is
  // judged by those alone.
  if (!elements.some((element) => role(element) === 'AXButton')) {
    const shell = elements.find(isCallBannerShell);
    const point = shell ? emptyBannerAcceptPoint(shell) : null;
    if (point) return { point };
  }
  return accept && decline ? { accept, decline } : null;
}
function incomingCallBanner() {
  const events = Application('System Events');
  const host = safe(() => events.processes.byName('NotificationCenter'), null);
  if (!host) return null;
  const windows = safe(() => host.windows(), []);
  const limit = Math.min(Number(safe(() => windows.length, 0)) || 0, 6);
  for (let index = 0; index < limit; index += 1) {
    const banner = incomingCallBannerIn(windows[index]);
    if (banner) return { ...banner, window: windows[index] };
  }
  return null;
}
function observedLiveCallBanner(timingKey, always) {
  const started = Date.now();
  const active = fastLiveCallBanner();
  timing(timingKey, started, always === true);
  return active;
}
function semanticEndCallButton(element) {
  if (role(element) !== 'AXButton' || !visible(element) || !enabled(element)) return false;
  return [name(element), description(element), value(element)]
    .some((entry) => END_CALL_CONTROL_LABEL.test(entry));
}
function directEndCallControlIn(host, maxWindows) {
  // A role-scoped button collection is one AX query rather than a recursive
  // inspection of every SwiftUI wrapper. It still selects only a visible,
  // enabled button whose own accessible semantics state that it ends a call.
  const events = Application('System Events');
  const process = safe(() => events.processes.byName(host), null);
  if (!process) return null;
  const windows = safe(() => process.windows(), []);
  const limit = Math.min(Number(safe(() => windows.length, 0)) || 0, maxWindows);
  for (let index = 0; index < limit; index += 1) {
    const buttons = safe(() => windows[index].buttons(), []);
    const buttonLimit = Math.min(Number(safe(() => buttons.length, 0)) || 0, 24);
    for (let buttonIndex = 0; buttonIndex < buttonLimit; buttonIndex += 1) {
      const candidate = buttons[buttonIndex];
      if (semanticEndCallButton(candidate)) return candidate;
    }
  }
  return null;
}
function pressDirectEndCallControlIn(host, maxWindows) {
  const control = directEndCallControlIn(host, maxWindows);
  if (!control || !pressExactAXPress(control)) return false;
  console.log('CORTEX_PHONE_STAGE:hangup');
  return true;
}
function hintedPrimaryNotificationEndCallControl() {
  // buttons() does not include the nested Continuity End control in the
  // current NotificationCenter surface. entireContents() materializes that
  // same tree in one AX request, unlike walking every uiElements() branch.
  // The index is only a performance hint: accessibility semantics, visibility,
  // enabled state, and the exact AXPress action remain the authority to act.
  const events = Application('System Events');
  const process = safe(() => events.processes.byName('NotificationCenter'), null);
  if (!process) return null;
  const windows = safe(() => process.windows(), []);
  const window = windows[0];
  if (!window) return null;
  const contents = safe(() => window.entireContents(), []);
  const length = Math.min(Number(safe(() => contents.length, 0)) || 0, 200);
  for (let hint = 0; hint < PRIMARY_NOTIFICATION_END_CONTENT_HINTS.length; hint += 1) {
    const index = PRIMARY_NOTIFICATION_END_CONTENT_HINTS[hint];
    if (index < 0 || index >= length) continue;
    const candidate = contents[index];
    if (semanticEndCallButton(candidate)) return candidate;
  }
  // macOS 26.2 nests End past every hint (node 125 of 129). It stays among the
  // last nodes of the banner, so sweep backwards.
  for (let index = length - 1; index >= 0; index -= 1) {
    if (semanticEndCallButton(contents[index])) return contents[index];
  }
  return null;
}
function pressHintedPrimaryNotificationEndCallControl() {
  const control = hintedPrimaryNotificationEndCallControl();
  if (!control || !pressExactAXPress(control)) return false;
  console.log('CORTEX_PHONE_STAGE:hangup');
  return true;
}
function endCallControlIn(host, maxWindows, maxNodes) {
  // Phone exposes no End Call control and neither app has an End Call menu
  // command, so the only controls that can end this call belong to the
  // NotificationCenter banner or the FaceTime call window. Accept a button
  // whose own semantics say it ends the call; never a positional guess.
  const events = Application('System Events');
  const process = safe(() => events.processes.byName(host), null);
  if (!process) return null;
  const windows = safe(() => process.windows(), []);
  const limit = Math.min(Number(safe(() => windows.length, 0)) || 0, maxWindows);
  for (let index = 0; index < limit; index += 1) {
    const elements = boundedWindowElements(windows[index], maxNodes);
    for (let node = 0; node < elements.length; node += 1) {
      const element = elements[node];
      if (semanticEndCallButton(element)) return element;
    }
  }
  return null;
}
function pressEndCallControlIn(host, maxWindows, maxNodes) {
  const control = endCallControlIn(host, maxWindows, maxNodes);
  if (!control || !pressExactAXPress(control)) return false;
  console.log('CORTEX_PHONE_STAGE:hangup');
  return true;
}
function pressPrimaryEndCallControlIn(host) {
  // On the reviewed live route the End button lives in NotificationCenter's
  // primary banner, but it is nested late in that tree and can expose its
  // end-call semantics through AXDescription rather than AXName. Materialize
  // the bounded tree once, then inspect only the small set of visible enabled
  // buttons. The final action remains the button's own exact AXPress.
  const events = Application('System Events');
  const process = safe(() => events.processes.byName(host), null);
  if (!process) return false;
  const windows = safe(() => process.windows(), []);
  const window = windows[0];
  if (!window) return false;
  const treeStarted = Date.now();
  const elements = boundedWindowElements(window, 120);
  timing('hangup_notification_end_tree', treeStarted, true);
  const scanStarted = Date.now();
  let control = null;
  for (let node = 0; node < elements.length; node += 1) {
    const element = elements[node];
    if (role(element) !== 'AXButton' || !visible(element) || !enabled(element)) continue;
    if (![name(element), description(element), value(element)]
      .some((entry) => END_CALL_CONTROL_LABEL.test(entry))) continue;
    control = element;
    break;
  }
  timing('hangup_notification_end_scan', scanStarted, true);
  if (!control || !pressExactAXPress(control)) return false;
  console.log('CORTEX_PHONE_STAGE:hangup');
  return true;
}
function quitFaceTimeHost() {
  // Last resort for a hands-free call. This build's live call is a FaceTime
  // Audio call whose only controls may never be exposed to accessibility, so
  // without this the user must end every call by hand. Quitting the app that
  // owns the call can end the call; never treat a quit sent to a non-running
  // FaceTime process as an action. Phone Continuity calls commonly have no
  // running FaceTime host, and a quit request otherwise returns success without
  // ending the iPhone call.
  return safe(() => {
    const faceTime = Application('FaceTime');
    faceTime.includeStandardAdditions = false;
    if (faceTime.running() !== true) return false;
    faceTime.quit();
    return true;
  }, false);
}
function callSurfacePresent(process, suppliedElements) {
  // Accept either surface: the measured NotificationCenter live-call banner,
  // or the semantic End Call control for builds that expose one. The banner
  // is checked first through its broader preflight proof; the recurrent hot
  // monitor uses the shallow primary-banner probe instead.
  if (deepLiveCallBanner()) return true;
  if (suppliedElements) return !!endCallControl(process, suppliedElements);
  // No snapshot was supplied by the caller (probe/prepareExternalDial/dial's
  // stale-receipt fallback — the recurring monitor loop always supplies one
  // instead, since it needs the fuller element set for other checks too).
  // A role-scoped buttons() collection already searches the whole window
  // subtree for AXButton elements in a single Apple event and endCallControl
  // itself only ever matches AXButton elements, so this has identical
  // coverage to the recursive uiElements() walk it replaces here, at a
  // fraction of the cost on Phone's iOS-hosted AX tree.
  return !!directEndCallControlIn('Phone', 4);
}
function surfacePresentAfterFreshIdleProof() {
  // A caller may receive a new call in the few seconds between the controller's
  // full idle proof and its one-use dial. Recheck the two fast live surfaces
  // before binding the number, but do not repeat the known 20+ second Phone
  // tree crawl while that fresh proof is still valid.
  if (fastLiveCallBanner()) return true;
  return !!directEndCallControlIn('Phone', 4)
    || !!directEndCallControlIn('NotificationCenter', 6);
}
function waitForPrimaryLiveCallBannerAbsence() {
  // This runs only after an exact End press on that same primary banner. A
  // one-frame disappearance during redraw is not enough to release the exact
  // audio lease, so still require the continuous idle interval, but use the
  // same shallow surface that supplied the semantic control instead of a
  // broad AX crawl after every sample.
  const started = Date.now();
  let idleSince = null;
  while (Date.now() - started < 8000) {
    if (fastLiveCallBanner()) idleSince = null;
    else if (idleSince === null) idleSince = Date.now();
    else if (Date.now() - idleSince >= 3000) return true;
    sleep(0.3);
  }
  return false;
}
function waitForLiveCallBannerAbsence() {
  // Fallback paths may have pressed a control in another window/process, or
  // found no control at all. Retain the wider evidence there so a layout drift
  // cannot turn a fast primary-window miss into an idle claim. In particular,
  // quitting the FaceTime owner can redraw or re-parent NotificationCenter's
  // primary window before it disappears. The broader matcher is therefore the
  // only proof accepted after that owner fallback.
  const started = Date.now();
  let idleSince = null;
  // A normal primary-banner check is quick, but the post-owner-quit AX tree
  // has measured several seconds per sample. Leave room for two independent
  // absent samples separated by the same three-second idle interval; this
  // changes no call-ending authority and never treats a single miss as idle.
  while (Date.now() - started < 15000) {
    if (deepLiveCallBanner()) idleSince = null;
    else if (idleSince === null) idleSince = Date.now();
    else if (Date.now() - idleSince >= 3000) return true;
    sleep(0.3);
  }
  return false;
}
function waitForDialTransition(process) {
  // AXPress is the only allowed activation action, but it may still return
  // before Phone has redrawn. Do not label the operation dialing until the
  // semantic active-call control appears in this bounded post-press window.
  // The reviewed press-only profile intentionally accepts the exact Call
  // action after its short redraw settle. Its live state is owned by
  // NotificationCenter and is observed by monitorCall below; walking Phone's
  // stale Recents tree here only delays muted Realtime startup.
  if (ACCEPT_PRESS_ONLY_DIAL) {
    sleep(PRESS_ONLY_DIAL_SETTLE_MS / 1000);
    return true;
  }
  const started = Date.now();
  let sample = 0;
  // The whole dial child must finish inside its 50-second parent deadline, and
  // the steps before this point already spend roughly twenty seconds of it. A
  // full-length wait that ends in press-only acceptance would therefore be
  // force-killed before it could return, so the acceptance would never take
  // effect. Wait only long enough for a fast surface to appear.
  const windowMs = DIAL_TRANSITION_WINDOW_MS;
  while (Date.now() - started < windowMs) {
    // The preflight already performed the broader busy proof. After our one
    // exact Call press, use the shallow live banner and bounded Phone fallback
    // so strict compatibility checks do not pay for a full banner crawl each
    // tick.
    if (fastLiveCallBanner()) return true;
    const elements = boundedProcessElements(process, 200);
    if (endCallControl(process, elements)) return true;
    sample += 1;
    if (sample === 5) dumpAllWindows('dial_transition');
    sleep(0.2);
  }
  // Only the strict compatibility path can afford the closing diagnostic
  // traversal. The press-only profile returned above before touching the
  // stale Phone tree.
  dumpAllWindows('dial_transition_timeout');
  return false;
}
function exactAttribute(element, wanted) {
  const attributes = safe(() => element.attributes(), []);
  const limit = Math.min(Number(safe(() => attributes.length, 0)) || 0, 32);
  let found = false;
  let value = null;
  for (let index = 0; index < limit; index += 1) {
    const attribute = attributes[index];
    if (text(() => attribute.name()) !== wanted) continue;
    // Duplicate attributes are not usable as exact selection evidence.
    if (found) return { present: false, value: null };
    found = true;
    value = safe(() => attribute.value(), null);
  }
  return { present: found, value };
}
function menuItemSelected(element) {
  // AXMenuItemMarkChar is the native checkmark shown by Phone's Video menu.
  // AXSelected is an explicit accessibility alternative. Do not infer
  // selection from hover, focus, AXValue text, geometry, or click success.
  const mark = exactAttribute(element, 'AXMenuItemMarkChar');
  const markValue = mark.present ? String(mark.value === null ? '' : mark.value).trim() : '';
  if (markValue === '✓' || markValue === '✔') return true;
  const selected = exactAttribute(element, 'AXSelected');
  return selected.present && selected.value === true;
}
function videoMenu(process) {
  stage('audio_menu_open');
  const bar = safe(() => process.menuBars[0], null);
  if (!bar) throw new Error('video_menu_missing');
  // Escape any menu left open by an interrupted prior probe before toggling
  // the fixed Video/Audio item. Otherwise a second click closes it and a
  // subsequent menus() lookup can block on a menu that is no longer visible.
  closeMenu();
  sleep(0.1);
  const item = safe(() => bar.menuBarItems()[3], null);
  // Phone 26 titles this menu "Video"; macOS 27 renamed it to "Audio".
  if (!item || !['Video', 'Audio'].includes(name(item))) throw new Error('video_menu_missing');
  press(item);
  sleep(0.25);
  const menus = safe(() => item.menus(), []);
  if (!menus.length) throw new Error('video_menu_missing');
  return { item, menu: menus[0] };
}
function closeMenu() {
  safe(() => { Application('System Events').keyCode(53); return true; }, false);
}
function audioMenuShape(process) {
  const opened = videoMenu(process);
  stage('audio_menu_items');
  const items = safe(() => opened.menu.menuItems(), []);
  const names = items.map((entry) => name(entry));
  const microphone = names.indexOf('Microphone');
  const output = names.indexOf('Output');
  const exactSelectedInSection = (start, stop) => {
    if (start < 0 || stop <= start) return false;
    const matches = [];
    for (let index = start + 1; index < stop; index += 1) {
      if (names[index] === SYSTEM_SETTING) matches.push(items[index]);
    }
    return matches.length === 1 && menuItemSelected(matches[0]);
  };
  const inputAvailable = names.lastIndexOf('Microphone') === microphone
    && exactSelectedInSection(microphone, output);
  const outputAvailable = names.lastIndexOf('Output') === output
    && exactSelectedInSection(output, names.length);
  closeMenu();
  stage('audio_menu_done');
  return { inputAvailable, outputAvailable };
}
function verifySystemAudioRoute(process) {
  const audio = audioMenuShape(process);
  if (!audio.inputAvailable) throw new Error('audio_input_route_unverified');
  if (!audio.outputAvailable) throw new Error('audio_output_route_unverified');
}
function callTimerPresent(process, suppliedElements) {
  const elements = suppliedElements || boundedProcessElements(process, 200);
  const recentsSurface = directSearchResultSurface(process);
  const recentsElements = new Set(
    recentsSurface
      ? boundedElements(recentsSurface, 120).map((entry) => entry.element)
      : [],
  );
  return elements.some((element) => {
    const elementRole = role(element);
    if (elementRole !== 'AXStaticText' && elementRole !== 'AXHeading') return false;
    // Reject every label under the exact Recents result collection, including
    // localized or future rows whose AXIdentifier may not be Timestamp.
    if (recentsElements.has(element)) return false;
    // Phone's Recents rows expose a time-of-day value such as 12:15 under
    // this exact identifier. It is not a live-call timer and must never prove
    // connection or keep the native interlock active.
    if (hasExactIdentifier(element, 'Timestamp')) return false;
    const candidates = [name(element), description(element), value(element)];
    return candidates.some((candidate) => /(?:^|\s)\d{1,2}:\d{2}(?:\s|$)/.test(candidate));
  });
}
function endCallControl(process, suppliedElements) {
  const pattern = /(?:end\s*call|hang\s*up|disconnect)/i;
  const elements = suppliedElements || boundedProcessElements(process, 200);
  return elements.find((element) => (
    role(element) === 'AXButton'
    && visible(element)
    && enabled(element)
    && [name(element), description(element), value(element)].some((entry) => pattern.test(entry))
  )) || null;
}
function waitForPhoneProcess(windowMs) {
  // A person almost always already has Phone running, in which case this
  // resolves on its first check. A cold activate() is rarer and slower, so
  // poll a bounded window instead of a flat sleep that pays the same cost
  // either way; the final phoneProcess() call still throws (unchanged
  // fail-closed behavior) if the process never appears at all.
  const started = Date.now();
  do {
    const candidate = safe(() => phoneProcess(), null);
    if (candidate) return candidate;
    sleep(0.05);
  } while (Date.now() - started < windowMs);
  return phoneProcess();
}
function waitForFrontmost(process, windowMs) {
  const started = Date.now();
  do {
    if (safe(() => process.frontmost(), false) === true) return true;
    sleep(0.05);
  } while (Date.now() - started < windowMs);
  return false;
}
function activatePhoneApplication() {
  const phone = Application(PHONE_BUNDLE_ID);
  phone.includeStandardAdditions = false;
  phone.activate();
}
function waitForPhoneWindow(process, windowMs) {
  const started = Date.now();
  do {
    const window = phoneWindow(process);
    if (window) return window;
    sleep(0.05);
  } while (Date.now() - started < windowMs);
  return phoneWindow(process);
}
function launchPhone() {
  let process = safe(() => phoneProcess(), null);
  if (!process) {
    stage('launch_activate');
    activatePhoneApplication();
    process = waitForPhoneProcess(3_000);
  } else {
    stage('launch_existing');
  }
  // Setting AXFrontmost on the already-running Phone process avoids the
  // iOS-hosted app's blocking Apple-event activate path while still exposing
  // its native menu bar for the fixed audio selectors.
  safe(() => { process.frontmost = true; return true; }, false);
  waitForFrontmost(process, 500);
  if (!waitForPhoneWindow(process, PHONE_WINDOW_READY_WINDOW_MS)) {
    // Phone is running (or was just launched) but has no window yet. A
    // fresh cold launch usually only needed a moment more; a
    // running-but-window-less Phone needs the explicit reopen nudge below.
    // Every other selector in this file still fails closed exactly as
    // before if the window never appears at all.
    stage('launch_reopen');
    activatePhoneApplication();
    waitForPhoneWindow(process, PHONE_WINDOW_READY_WINDOW_MS);
  }
  stage('launch_ready');
  return process;
}
function probe() {
  stage('launch');
  const process = launchPhone();
  stage('keypad');
  // The control is absent while Phone is already displaying Keypad. Accept
  // only an empty, exact reviewed surface in that state, so readiness never
  // treats a person's partially-entered number as automation-ready.
  const keypad = directKeypadControl(process) || emptyReviewedDirectKeypadSurface(process);
  const audio = audioMenuShape(process);
  // This is the final no-mutation busy proof used by controller readiness.
  // It must run before the dial owner acquires the process-global system-audio
  // lease. Hidden, disabled, or stale SwiftUI controls are not active-call
  // evidence; endCallControl accepts only a visible, enabled semantic button.
  const currentCall = callSurfacePresent(process) ? 'busy' : 'idle';
  return {
    ok: !!keypad && audio.inputAvailable && audio.outputAvailable,
    keypad: !!keypad,
    inputAvailable: audio.inputAvailable,
    outputAvailable: audio.outputAvailable,
    currentCall,
  };
}
function prepareExternalDial() {
  stage('launch');
  const process = launchPhone();
  stage('dial_preflight');
  if (callSurfacePresent(process)) return { ok: false, code: 'current_call_busy' };
  // The external tel: request still uses the exact same audio-route proof as
  // the Keypad fallback. It must be ready before the OS receives a target.
  stage('dial_audio');
  verifySystemAudioRoute(process);
  stage('keypad');
  const existingKeypad = reviewedDirectKeypadSurface(process);
  if (existingKeypad && value(existingKeypad.field) !== '') {
    return { ok: false, code: 'phone_keypad_not_empty' };
  }
  if (!existingKeypad && !directKeypadControl(process)) {
    return { ok: false, code: 'phone_keypad_unavailable' };
  }
  return { ok: true, state: 'ready' };
}
function dialNumber() {
  stage('launch');
  const process = launchPhone();
  stage('dial_preflight');
  // A fresh runner-local receipt comes only from probe() after its full
  // current-call proof. Revalidate the live banner/direct semantic controls
  // for a call that arrived in the intervening seconds, but avoid making the
  // person wait through the same slow Phone tree twice before one Call press.
  const currentCallProofStarted = Date.now();
  const currentCallBusy = FRESH_IDLE_PROOF
    ? surfacePresentAfterFreshIdleProof()
    : callSurfacePresent(process);
  timing(
    FRESH_IDLE_PROOF ? 'dial_fresh_idle_recheck' : 'dial_current_call_proof',
    currentCallProofStarted,
    true,
  );
  if (currentCallBusy) return { ok: false, code: 'current_call_busy' };
  // The Node owner has already set and read back both fixed system defaults.
  // Phone must independently prove that both Video-menu sections are checked
  // on "Use System Setting" before any target text or Call action is allowed.
  // A fresh probe already performed that exact same proof moments ago — it is
  // the same receipt the busy recheck above reuses — so only reopen and
  // reread Phone's Video menu here when no such fresh proof exists.
  stage('dial_audio');
  const audioVerifyStarted = Date.now();
  if (!FRESH_IDLE_PROOF) verifySystemAudioRoute(process);
  timing('dial_audio_verify', audioVerifyStarted, true);
  stage('keypad');
  const keypadOpenStarted = Date.now();
  const keypad = openDirectKeypad(process);
  timing('dial_keypad_open', keypadOpenStarted, true);
  if (!keypad) {
    // No target has been entered yet, so this is the cheapest place to learn
    // why the reviewed surface is missing. Both dumps are bounded and digit-free.
    dumpAllWindows('dial_keypad_unavailable');
    dumpKeypadCandidates('dial_keypad_unavailable');
    return { ok: false, code: 'phone_keypad_surface_unavailable' };
  }
  // Never overwrite or clear a number the person may already be entering in
  // Phone. A failed earlier operation is still not evidence that a matching
  // visible prefix belongs to Cortex, so every non-empty field fails closed.
  // Recents and Contacts are never consulted.
  if (value(keypad.field) !== '') return { ok: false, code: 'phone_keypad_not_empty' };
  stage('dial_target');
  const digitEntryStarted = Date.now();
  const entered = enterExactE164ThroughKeypad(keypad);
  timing('dial_digit_entry', digitEntryStarted, true);
  if (entered.ok !== true) return entered;
  // Re-read the exact semantic control after Phone has echoed the target. A
  // generic click is never accepted as dialing evidence.
  const callPressStarted = Date.now();
  const call = directKeypadCallControlIn(keypad.window);
  if (!call || !pressExactAXPress(call)) return { ok: false, code: 'phone_keypad_call_control_missing' };
  timing('dial_call_press', callPressStarted, true);
  if (!waitForDialTransition(process)) return { ok: false, code: 'phone_call_transition_unverified' };
  return { ok: true, state: 'dialing' };
}
function monitorCall() {
  stage('monitor');
  const started = Date.now();
  if (ACCEPT_PRESS_ONLY_DIAL) {
    // Phone 26's active Continuity surface is NotificationCenter, not Phone.
    // This is the pre-answer Realtime gate: do not pay for Phone's stale AX
    // tree before unmuting output. The strict Phone-tree compatibility path
    // below remains available on every non-press-only profile.
    while (Date.now() - started < ${MONITOR_JXA_WINDOW_MS}) {
      if (observedLiveCallBanner('monitor_banner', false)) return { ok: true, state: 'connected' };
      sleep(0.2);
    }
    return { ok: false, code: 'phone_connection_timeout' };
  }
  let sawCallSurface = false;
  let idleSince = null;
  let sample = 0;
  while (Date.now() - started < ${MONITOR_JXA_WINDOW_MS}) {
    // The live banner is deliberately the first observation. On Phone 26 it
    // is the only active-call surface, and walking Phone's stale Recents AX
    // tree before checking it costs several seconds and delays the AI gate.
    if (observedLiveCallBanner('monitor_banner', false)) return { ok: true, state: 'connected' };
    const process = phoneProcess();
    const elements = boundedProcessElements(process, 200);
    const end = endCallControl(process, elements);
    // Periodically publish what this exact snapshot contained. Without it a
    // failed connection proof is indistinguishable from a call that never
    // connected, which is the only way to tell whether the two required live
    // signals are actually absent or merely unmatched by these selectors.
    // One cheap snapshot from the elements this iteration already gathered.
    // Enumerating every window and host process here cost more than the
    // observation itself; those dumps now run only on the failure paths.
    sample += 1;
    if (sample === 1) dumpEvidence(elements, !!end);
    // A timer-shaped label is insufficient inside Phone: its Calls list also
    // contains timestamps. Require two independent live-call signals in the
    // same bounded snapshot there. The NotificationCenter banner was checked
    // before this expensive fallback and wins on the measured Phone 26 route.
    if (end && callTimerPresent(process, elements)) return { ok: true, state: 'connected' };
    if (end) {
      sawCallSurface = true;
      idleSince = null;
    } else if (sawCallSurface) {
      // SwiftUI can omit the active-call control for one or more redraw
      // snapshots. Match monitor_end/hangup: only a continuous three-second
      // absence is terminal idle evidence.
      if (idleSince === null) idleSince = Date.now();
      else if (Date.now() - idleSince >= 3000) return { ok: true, state: 'ended' };
    }
    sleep(1.0);
  }
  return { ok: false, code: 'phone_connection_timeout' };
}
function watchInbound() {
  stage('watch_inbound');
  const started = Date.now();
  while (Date.now() - started < WATCH_INBOUND_JXA_WINDOW_MS) {
    // A live call always wins over a simultaneous/stale ringing banner. The
    // assistant never answers into a call the person already owns.
    if (fastLiveCallBanner()) {
      timing('watch_inbound_scan', started, true);
      return { ok: true, state: 'busy' };
    }
    if (incomingCallBanner()) {
      timing('watch_inbound_scan', started, true);
      return { ok: true, state: 'ringing' };
    }
    sleep(0.5);
  }
  timing('watch_inbound_scan', started, true);
  return { ok: true, state: 'idle' };
}
function answerInbound() {
  stage('answer_preflight');
  const preflightStarted = Date.now();
  const banner = incomingCallBanner();
  timing('answer_ring_proof', preflightStarted, true);
  if (!banner) return { ok: false, code: 'phone_inbound_call_not_ringing' };
  stage('answer_press');
  const pressStarted = Date.now();
  // NotificationCenter's incoming control can ignore AXPress just as Phone's
  // Keypad toolbar does. Click the center of this exact, visible Accept button
  // first; the semantic AXPress is retained only as the same-control fallback.
  if (banner.point) {
    if (!clickPoint(banner.point[0], banner.point[1])) return { ok: false, code: 'phone_answer_control_press_failed' };
  } else {
    const clicked = clickReviewedControlCenter(banner.window, banner.accept);
    if (!clicked && !pressExactAXPress(banner.accept)) return { ok: false, code: 'phone_answer_control_press_failed' };
  }
  timing('answer_press', pressStarted, true);
  stage('answer_connect');
  // The reviewed physical action is sufficient for the user-armed inbound
  // flow. NotificationCenter's post-answer banner is presentation-dependent,
  // so it must not hold back the realtime receptionist.
  return { ok: true, state: 'connected' };
}
function monitorCallEnd() {
  stage('monitor_end');
  const started = Date.now();
  while (Date.now() - started < 135000) {
    // Avoid the expensive Phone traversal while the small live owner banner
    // proves the call is still up. Recheck after the fallback tree in case a
    // banner appeared during that snapshot.
    if (observedLiveCallBanner('monitor_end_banner', false)) {
      sleep(0.5);
      continue;
    }
    const process = phoneProcess();
    const elements = boundedProcessElements(process, 200);
    // A missing accessibility surface is not proof that a real Phone/FaceTime
    // call ended. macOS can hide the live controls during a redraw or hand off
    // their ownership while the audio is still connected. Keep the route and
    // caller alive until a positive completion path owns teardown; this
    // observation loop must never restore audio devices from absence alone.
    observedLiveCallBanner('monitor_end_banner', false) || !!endCallControl(process, elements);
    sleep(0.5);
  }
  return { ok: false, code: 'phone_end_timeout' };
}
function reconcileIdle() {
  stage('reconcile_idle');
  const started = Date.now();
  let idleSince = null;
  while (Date.now() - started < 8000) {
    if (observedLiveCallBanner('reconcile_banner', false)) {
      idleSince = null;
      sleep(0.3);
      continue;
    }
    const process = phoneProcess();
    // A missing Phone window is not an idle observation. Keep the retained
    // operation locked unless the bounded AX tree itself can be sampled.
    if (!phoneWindow(process)) {
      idleSince = null;
      sleep(0.3);
      continue;
    }
    const elements = boundedProcessElements(process, 200);
    const current = observedLiveCallBanner('reconcile_banner', false) || !!endCallControl(process, elements);
    if (current) idleSince = null;
    else if (idleSince === null) idleSince = Date.now();
    else if (Date.now() - idleSince >= 3000) return { ok: true, state: 'ended' };
    sleep(0.3);
  }
  return { ok: false, code: 'phone_reconcile_unverified' };
}
function hangup() {
  stage('hangup');
  // A user-opened or interrupted Video menu can occlude Phone's call controls.
  // Escape is idempotent and does not change call or audio state.
  closeMenu();
  sleep(0.1);
  // A reviewed Continuity layout exposes the live call's own End button in
  // Phone, while NotificationCenter's matching control is buried in a costly
  // iOS-hosted accessibility tree. The parent has already tied this command to
  // the accepted result for the one active automatic operation, and this
  // still requires the visible, enabled control's own end-call semantics and
  // exact AXPress. Try that direct Phone collection before any banner crawl so
  // the physical call ends promptly when this primary control is available.
  let ended = false;
  const directPhoneEndStarted = Date.now();
  ended = pressDirectEndCallControlIn('Phone', 4);
  timing('hangup_phone_end_buttons', directPhoneEndStarted, true);
  if (ended) {
    const idleWaitStarted = Date.now();
    const idle = waitForLiveCallBannerAbsence();
    timing('hangup_idle_wait', idleWaitStarted, true);
    return idle ? { ok: true, state: 'ended' } : { ok: false, code: 'phone_hangup_unverified' };
  }
  // The current live surface can instead belong to a non-primary
  // NotificationCenter window. Its role-scoped button collection is the same
  // bounded exact-semantic action as Phone's, but avoids the 120-node tree
  // crawl that the last physical call measured at more than fifteen seconds.
  // The accepted automatic-operation result still gates this action; a visible
  // enabled end-call control must expose its own exact semantics and AXPress.
  const directNotificationEndStarted = Date.now();
  ended = pressDirectEndCallControlIn('NotificationCenter', 6);
  timing('hangup_notification_end_all_buttons', directNotificationEndStarted, true);
  if (ended) {
    const idleWaitStarted = Date.now();
    const idle = waitForLiveCallBannerAbsence();
    timing('hangup_idle_wait', idleWaitStarted, true);
    return idle ? { ok: true, state: 'ended' } : { ok: false, code: 'phone_hangup_unverified' };
  }
  // The parent calls this only after it has accepted the voice agent's exact
  // completion result for the retained automatic operation. A visible,
  // enabled semantic End Call control is therefore the quickest available
  // proof of a live call and avoids first walking the much larger banner tree.
  // It is still an AXPress on the control's own end-call semantics, never a
  // positional click or a host-created completion decision.
  const primaryBannerLive = fastLiveCallBanner();
  // The primary End control is nested far beyond window.buttons(), but its
  // reviewed entireContents() position can be materialized in one AX request.
  // It is safe to try only here: this command is already tied to the accepted
  // result for the exact active operation. End may appear during ringing, so
  // it must not be reused as connection evidence above.
  let pressedPrimaryBannerControl = false;
  const hintedEndStarted = Date.now();
  ended = pressHintedPrimaryNotificationEndCallControl();
  pressedPrimaryBannerControl = ended;
  timing('hangup_notification_end_hint', hintedEndStarted, true);
  if (ended) {
    const idleWaitStarted = Date.now();
    const idle = primaryBannerLive
      ? waitForPrimaryLiveCallBannerAbsence()
      : waitForLiveCallBannerAbsence();
    timing('hangup_idle_wait', idleWaitStarted, true);
    return idle ? { ok: true, state: 'ended' } : { ok: false, code: 'phone_hangup_unverified' };
  }
  // A shallow miss is not enough to skip the fuller layout fallback. This is
  // observation-only and runs only after the direct and content-hint paths.
  let deepBannerLive = primaryBannerLive ? null : deepLiveCallBanner();
  const fastEndStarted = Date.now();
  // The shallow primary banner is independently proved live before its
  // bounded semantic button query. This does not infer a call end; it
  // merely selects the exact system End control after the voice agent's
  // accepted result authorized the native hangup path.
  if (!ended && (primaryBannerLive || deepBannerLive)) {
    ended = pressPrimaryEndCallControlIn('NotificationCenter');
    pressedPrimaryBannerControl = ended && primaryBannerLive;
  }
  timing('hangup_notification_end', fastEndStarted, true);
  if (ended) {
    const idleWaitStarted = Date.now();
    const idle = pressedPrimaryBannerControl
      ? waitForPrimaryLiveCallBannerAbsence()
      : waitForLiveCallBannerAbsence();
    timing('hangup_idle_wait', idleWaitStarted, true);
    return idle ? { ok: true, state: 'ended' } : { ok: false, code: 'phone_hangup_unverified' };
  }
  // On the measured Phone 26 path this small banner owns the live FaceTime
  // call. Retain the fuller proof/fallback path for NotificationCenter layouts
  // where the first focused window does not expose the end control.
  if (deepBannerLive === null) deepBannerLive = deepLiveCallBanner();
  if (deepBannerLive) {
    // The measured localized banner's semantic End Call control is at node
    // 98. Keep a small bounded margin for notification redraw/wrappers rather
    // than falling through to Phone's stale Recents tree.
    const fallbackEndStarted = Date.now();
    ended = pressDirectEndCallControlIn('NotificationCenter', 6);
    if (!ended) ended = pressEndCallControlIn('NotificationCenter', 6, 120);
    timing('hangup_notification_end_fallback', fallbackEndStarted, true);
    if (!ended) ended = pressEndCallControlIn('FaceTime', 4, 120);
    // A Continuity call can move its visible controls to a secondary Phone
    // window while NotificationCenter keeps only a timer/banner. Search the
    // bounded role-scoped Phone button collections before using the much less
    // reliable owner-quit development fallback.
    if (!ended) ended = pressDirectEndCallControlIn('Phone', 4);
    if (ended) {
      const idleWaitStarted = Date.now();
      const idle = waitForLiveCallBannerAbsence();
      timing('hangup_idle_wait', idleWaitStarted, true);
      return idle ? { ok: true, state: 'ended' } : { ok: false, code: 'phone_hangup_unverified' };
    }
  }
  // On this explicitly enabled development profile, Phone 26's Continuity
  // call is owned by FaceTime and can expose no usable End Call control. A
  // live NotificationCenter proof is still mandatory, but the owner fallback
  // is strictly second to every bounded semantic-control search above.
  // Production never takes this branch and retains the semantic AXPress path.
  if (QUIT_FACETIME_TO_END && (primaryBannerLive || deepBannerLive)) {
    // Record the redacted, read-only shape before the owner fallback. This is
    // the evidence needed to add an exact semantic Phone selector if a future
    // macOS update moves the control again; it never exports a phone number or
    // presses an unknown button.
    dumpAllWindows('hangup_before_owner_quit');
    const devQuitStarted = Date.now();
    if (quitFaceTimeHost()) {
      timing('hangup_dev_quit_facetime', devQuitStarted, true);
      const idleWaitStarted = Date.now();
      // A FaceTime owner quit can leave a stale primary NotificationCenter
      // window behind while the actual live surface is being removed. Reuse
      // the broader fallback proof rather than rejecting a real end based on
      // that one stale primary window.
      const idle = waitForLiveCallBannerAbsence();
      timing('hangup_idle_wait', idleWaitStarted, true);
      return idle ? { ok: true, state: 'ended' } : { ok: false, code: 'phone_hangup_unverified' };
    }
    timing('hangup_dev_quit_facetime', devQuitStarted, true);
  }
  if (deepBannerLive) {
    dumpAllWindows('hangup_no_control');
    // A live call this adapter cannot end must stay locked and visible to
    // the user instead of being silently reported as ended.
    return { ok: false, code: 'phone_hangup_unverified' };
  }
  const process = phoneProcess();
  const elements = boundedProcessElements(process, 200);
  const control = endCallControl(process, elements);
  if (!control) {
    // No semantic control is exposed on the Phone surface, so only the broad
    // live-call proof can safely establish idle.
    const idleWaitStarted = Date.now();
    const idle = waitForLiveCallBannerAbsence();
    timing('hangup_idle_wait', idleWaitStarted, true);
    return idle ? { ok: true, state: 'ended' } : { ok: false, code: 'phone_hangup_unverified' };
  }
  if (!press(control)) return { ok: false, code: 'phone_hangup_control_missing' };
  // Absence in one SwiftUI accessibility snapshot is not idle proof. A call
  // surface can appear shortly after a timed-out dial child is cancelled, or
  // disappear briefly while Phone redraws. Require a continuous bounded idle
  // interval before returning the controller's only unlock evidence.
  const started = Date.now();
  let idleSince = null;
  while (Date.now() - started < 8000) {
    const currentElements = boundedProcessElements(process, 200);
    const current = callSurfacePresent(process, currentElements);
    if (current) idleSince = null;
    else if (idleSince === null) idleSince = Date.now();
    else if (Date.now() - idleSince >= 3000) return { ok: true, state: 'ended' };
    sleep(0.3);
  }
  return { ok: false, code: 'phone_hangup_unverified' };
}

let result;
try {
  if (REQUEST.command === 'probe') result = probe();
  else if (REQUEST.command === 'prepare') result = prepareExternalDial();
  else if (REQUEST.command === 'dial') result = dialNumber();
  else if (REQUEST.command === 'watch_inbound') result = watchInbound();
  else if (REQUEST.command === 'answer') result = answerInbound();
  else if (REQUEST.command === 'monitor') result = monitorCall();
  else if (REQUEST.command === 'monitor_end') result = monitorCallEnd();
  else if (REQUEST.command === 'reconcile_idle') result = reconcileIdle();
  else if (REQUEST.command === 'hangup') result = hangup();
  else result = { ok: false, code: 'phone_automation_invalid' };
} catch (error) {
  const code = String(error && error.message || 'phone_automation_failed')
    .replace(/[^a-z0-9._-]+/gi, '_').toLowerCase().slice(0, 80);
  result = { ok: false, code: code || 'phone_automation_failed' };
}
JSON.stringify(result);
`;
}

function parseResult(stdout, request) {
  const text = String(stdout || '').trim();
  if (!text || Buffer.byteLength(text, 'utf8') > MAX_OUTPUT_BYTES) {
    automationError('Phone automation returned an invalid result.', 'phone_automation_invalid_result');
  }
  let parsed;
  try { parsed = JSON.parse(text); } catch {
    automationError('Phone automation returned an invalid result.', 'phone_automation_invalid_result');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.ok !== 'boolean') {
    automationError('Phone automation returned an invalid result.', 'phone_automation_invalid_result');
  }
  const keys = Object.keys(parsed).sort();
  const hasExactKeys = (expected) => (
    keys.length === expected.length
    && keys.every((key, index) => key === [...expected].sort()[index])
  );
  if (request.command === 'probe'
    && hasExactKeys(['ok', 'keypad', 'inputAvailable', 'outputAvailable', 'currentCall'])
    && typeof parsed.keypad === 'boolean'
    && typeof parsed.inputAvailable === 'boolean'
    && typeof parsed.outputAvailable === 'boolean'
    && ['idle', 'busy', 'unknown'].includes(parsed.currentCall)) {
    return Object.freeze({
      ok: parsed.ok,
      keypad: parsed.keypad,
      inputAvailable: parsed.inputAvailable,
      outputAvailable: parsed.outputAvailable,
      currentCall: parsed.currentCall,
    });
  }
  if (parsed.ok === false && hasExactKeys(['ok', 'code'])
    && typeof parsed.code === 'string' && RESULT_CODE.test(parsed.code)) {
    return Object.freeze({ ok: false, code: parsed.code });
  }
  const allowedSuccessStates = request.command === 'prepare'
    ? ['ready']
    : request.command === 'dial'
    ? ['dialing']
    : request.command === 'watch_inbound'
      ? ['ringing', 'idle', 'busy']
      : request.command === 'answer'
        ? ['connected']
    : request.command === 'monitor'
      ? ['connected', 'ended']
      : request.command === 'monitor_end'
        ? ['ended']
        : request.command === 'reconcile_idle'
          ? ['ended']
          : request.command === 'hangup'
            ? ['ended']
            : [];
  if (parsed.ok === true && hasExactKeys(['ok', 'state']) && allowedSuccessStates.includes(parsed.state)) {
    return Object.freeze({ ok: true, state: parsed.state });
  }
  automationError('Phone automation returned an invalid result.', 'phone_automation_invalid_result');
}

function exactRunOptions(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || Object.keys(options).some((key) => key !== 'signal')) {
    automationError('Phone automation options are invalid.', 'phone_automation_invalid');
  }
  const signal = options.signal;
  if (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean'
    || typeof signal.addEventListener !== 'function'
    || typeof signal.removeEventListener !== 'function')) {
    automationError('Phone automation options are invalid.', 'phone_automation_invalid');
  }
  return signal;
}

/**
 * Append one bounded NDJSON diagnostic line per accessibility command.
 *
 * Physical Phone failures are otherwise invisible: the coordinator only ever
 * sees `unknown`, so every debugging round has to be reconstructed from
 * campaign state. This records the exact command, the last reached stage, the
 * result code, and the duration — never the target, a UI label, or stderr.
 */
function createPhoneAutomationLog(logPath, fs) {
  if (typeof logPath !== 'string' || !logPath || typeof fs?.appendFileSync !== 'function') {
    return () => {};
  }
  return (entry) => {
    try {
      fs.appendFileSync(logPath, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
    } catch { /* diagnostics must never fail a call */ }
  };
}

const ENSURE_PHONE_RUNNING_TIMEOUT_MS = 1_500;
// A registered pid only proves Phone's process exists, not that its window
// has actually appeared -- a freshly launched Phone can still be mid-render
// for a moment after that. Give it one short, fixed settle pause before the
// caller's next check (Wi-Fi/media preflight/probe) reaches Phone. Skipped
// when Phone was already running, so the common case pays no extra latency.
const ENSURE_PHONE_OPEN_SETTLE_MS = 800;

/**
 * Read-only: the pid of an already-running Phone process, or null. Used only
 * to hand the CuaDriver accelerant a target pid before the JXA program's own
 * launchPhone() runs; never itself a launch or mutation.
 */
function resolvePhonePid(execFile) {
  return new Promise((resolve) => {
    execFile('/usr/bin/pgrep', ['-x', 'Phone'], {
      encoding: 'utf8',
      timeout: 1_000,
    }, (error, stdout) => {
      if (error) { resolve(null); return; }
      const pid = parseInt(String(stdout || '').trim().split('\n')[0], 10);
      resolve(Number.isSafeInteger(pid) && pid > 0 ? pid : null);
    });
  });
}

/**
 * Best-effort: activate Phone (the same `open -b` launch semantic the JXA
 * program's own launchPhone() performs via Application(...).activate()) if
 * it is not already running, then poll briefly for its pid. Never throws;
 * resolves null on any failure or timeout, in which case the caller simply
 * skips the CuaDriver accelerant and the JXA program launches Phone itself
 * exactly as it always has.
 */
async function ensurePhoneRunningPid(execFile) {
  const existing = await resolvePhonePid(execFile);
  if (existing) return existing;
  await new Promise((resolve) => {
    execFile('/usr/bin/open', ['-b', 'com.apple.mobilephone'], { timeout: 1_000 }, () => resolve());
  });
  const started = Date.now();
  while (Date.now() - started < ENSURE_PHONE_RUNNING_TIMEOUT_MS) {
    const pid = await resolvePhonePid(execFile);
    if (pid) return pid;
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  return null;
}

function createMacosPhoneAutomationRunner({
  spawn = spawnDefault,
  execFile = execFileDefault,
  executable = '/usr/bin/osascript',
  sourceEnv = process.env,
  systemAudioRoute = createMacosSystemAudioRoute({ sourceEnv }),
  logPath = null,
  fs = fsDefault,
  // Builds whose live-call UI is owned by another process cannot produce a
  // Phone-side dial transition. Accepting the exact single Call AXPress keeps
  // the AI attached to the call the user authorized; observation still reports
  // only what it can actually see.
  acceptPressOnlyDial = false,
  // Ends a hands-free call on builds that expose no end control at all.
  quitFaceTimeToEnd = false,
  // Spotlight places the call, so nothing is pressed inside Phone: the devices
  // are checked through CoreAudio instead of opening Phone's Video menu.
  audioOnlyPreflight = false,
  // Optional best-effort accelerant (see local-concierge-cua-keypad.js): a
  // background, verified click that can open Phone's Keypad popover faster
  // than the JXA program's own CGEvent click, without moving the real
  // cursor. Absent, unavailable, or unsuccessful in any way, dial() falls
  // through to the JXA program's unchanged click-then-AXPress path — this
  // dependency only ever saves time, never gates correctness.
  cuaKeypadOpener = null,
} = {}) {
  if (typeof spawn !== 'function' || typeof execFile !== 'function'
    || executable !== '/usr/bin/osascript' || !sourceEnv || typeof sourceEnv !== 'object'
    || !systemAudioRoute || typeof systemAudioRoute.probe !== 'function'
    || typeof systemAudioRoute.prepare !== 'function'
    || typeof systemAudioRoute.restore !== 'function'
    || typeof systemAudioRoute.restoreActive !== 'function'
    || (cuaKeypadOpener !== null && typeof cuaKeypadOpener?.tryOpenKeypad !== 'function')) {
    throw new TypeError('The Phone automation runner dependencies are invalid.');
  }

  // Keep the child in the logged-in Aqua session without inheriting Cortex,
  // provider, API, native-host, or MCP secrets. These are the minimum ordinary
  // user/session variables osascript needs to reach System Events reliably.
  const childEnv = {};
  for (const key of ['HOME', 'USER', 'LOGNAME', 'TMPDIR', 'LANG', 'LC_ALL', '__CF_USER_TEXT_ENCODING']) {
    if (typeof sourceEnv[key] === 'string') childEnv[key] = sourceEnv[key];
  }

  const log = createPhoneAutomationLog(logPath, fs);
  // This receipt never leaves the native runner and carries no target. It is
  // minted only after the complete Phone + route readiness proof reports idle,
  // then consumed by the next Keypad dial before any native mutation.
  let freshIdleProofExpiresAt = 0;
  // dial()'s own CuaDriver prewarm and runJxa()'s unconditional Phone-ensure
  // step both need a pid within the same call; without this, a Phone that
  // will not launch pays the same bounded "launch + poll" wait twice in a
  // row for one dial. A short cache (not a receipt -- freely reusable, not
  // single-use) collapses that into one wait; it is short enough that a
  // person quitting Phone between calls is still caught by the next
  // ensure attempt almost immediately after it expires.
  let cachedPhonePid = null;
  let cachedPhonePidAt = 0;
  const PHONE_PID_CACHE_MS = 3_000;
  async function ensurePhoneRunningPidCached() {
    if (cachedPhonePid && Date.now() - cachedPhonePidAt < PHONE_PID_CACHE_MS) return cachedPhonePid;
    const pid = await ensurePhoneRunningPid(execFile);
    if (pid) {
      cachedPhonePid = pid;
      cachedPhonePidAt = Date.now();
    }
    return pid;
  }
  // There is one physical AX authority for the reviewed Phone runner. A
  // cancelled child reports cancellation to its caller immediately, but its
  // reservation remains until the operating system reports `exit` or `error`.
  // That makes a following semantic End Call wait for process teardown rather
  // than racing another JXA program through the same accessibility tree.
  let activeJxaAdmission = null;

  function cancellationError() {
    return new LocalConciergePhoneAutomationError(
      'Phone automation was cancelled.',
      'phone_automation_cancelled',
    );
  }

  function drainTimeoutError() {
    return new LocalConciergePhoneAutomationError(
      'Phone automation did not stop before the next command.',
      'phone_automation_cancel_drain_timeout',
    );
  }

  function releaseJxaAdmission(admission) {
    if (!admission || admission.released) return;
    admission.released = true;
    admission.resolveExited();
    if (activeJxaAdmission === admission) activeJxaAdmission = null;
  }

  function waitForJxaAdmission(admission, signal) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;
      let abortListener = null;
      const finish = (callback) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        if (signal && abortListener) signal.removeEventListener('abort', abortListener);
        callback();
      };
      admission.exited.then(() => finish(resolve));
      timer = setTimeout(() => finish(() => reject(drainTimeoutError())), JXA_CHILD_DRAIN_TIMEOUT_MS);
      if (signal) {
        abortListener = () => finish(() => reject(cancellationError()));
        signal.addEventListener('abort', abortListener, { once: true });
        if (signal.aborted) abortListener();
      }
    });
  }

  function reserveJxaAdmission(signal, command) {
    // Setting the reservation before returning control is deliberate: two
    // callers that arrive in adjacent microtasks cannot both observe an idle
    // runner and spawn concurrent osascript children.
    if (signal?.aborted) return Promise.reject(cancellationError());
    const previous = activeJxaAdmission;
    if (previous) {
      // A passive inbound scan runs for twenty seconds and is re-armed at once.
      // Waiting for it would fail every outgoing call while answering is on.
      if (command !== 'watch_inbound') previous.preempt?.();
      // Recheck after the prior child is physically gone. Another caller may
      // have reserved the slot in the intervening microtask, in which case the
      // recursive admission waits again instead of permitting a second spawn.
      return waitForJxaAdmission(previous, signal).then(() => reserveJxaAdmission(signal, command));
    }
    let resolveExited;
    const admission = {
      released: false,
      exited: new Promise((resolve) => { resolveExited = resolve; }),
      resolveExited,
    };
    activeJxaAdmission = admission;
    return admission;
  }

  function runJxa(input, options = {}, { freshIdleProof = false, launchPhone = true } = {}) {
    const command = input && typeof input === 'object' && COMMANDS.has(input.command)
      ? input.command
      : 'invalid';
    const startedAt = Date.now();
    // Launching Phone from inside the JXA program itself
    // (Application(PHONE_BUNDLE_ID).activate()) sends Phone an Apple Event,
    // which macOS gates behind per-app-pair Automation permission separate
    // from Accessibility -- observed silently doing nothing when that
    // Automation grant is missing, with no error and no window, even though
    // every Accessibility-gated read/write this file also makes keeps
    // working once Phone happens to already be running. `open -b` is a
    // plain LaunchServices launch with no such gate, so ensure Phone is
    // already running this way before a Phone-affecting JXA command starts.
    // The inbound watcher is different: it observes NotificationCenter only
    // and must stay passive while armed, so it deliberately does not launch
    // Phone or change any audio route.
    const phoneLaunch = launchPhone ? ensurePhoneRunningPidCached() : Promise.resolve();
    return phoneLaunch.then(() => runJxaChild(input, options, { freshIdleProof })).then((result) => {
      log({
        event: 'jxa_result',
        command,
        ok: result?.ok === true,
        ...(typeof result?.state === 'string' ? { state: result.state } : {}),
        ...(typeof result?.code === 'string' ? { code: result.code } : {}),
        ...(command === 'probe' ? {
          keypad: result?.keypad === true,
          inputAvailable: result?.inputAvailable === true,
          outputAvailable: result?.outputAvailable === true,
          currentCall: result?.currentCall,
        } : {}),
        ms: Date.now() - startedAt,
      });
      return result;
    }, (error) => {
      log({
        event: 'jxa_error',
        command,
        ok: false,
        code: typeof error?.code === 'string' ? error.code : 'phone_automation_failed',
        ms: Date.now() - startedAt,
      });
      throw error;
    });
  }

  function runJxaChild(input, options = {}, { freshIdleProof = false } = {}) {
    const request = exactRequest(input);
    const signal = exactRunOptions(options);
    if (freshIdleProof !== true && freshIdleProof !== false) {
      automationError('Phone automation options are invalid.', 'phone_automation_invalid');
    }
    if (signal?.aborted) {
      return Promise.reject(cancellationError());
    }
    const timeoutMs = request.command === 'dial'
      ? DIAL_TIMEOUT_MS
      : request.command === 'watch_inbound'
        ? WATCH_INBOUND_JXA_WINDOW_MS + 5_000
        : request.command === 'answer'
          ? ANSWER_CONNECT_WINDOW_MS + 8_000
      : request.command === 'probe'
      ? PROBE_TIMEOUT_MS
      : request.command === 'monitor'
        ? MONITOR_TIMEOUT_MS
        : request.command === 'monitor_end'
          ? MONITOR_END_TIMEOUT_MS
          : DEFAULT_TIMEOUT_MS;
    const startJxaChild = (admission) => new Promise((resolve, reject) => {
      // An AbortSignal can fire while a predecessor child is draining. Do not
      // spawn after winning the admission slot if that caller has since been
      // cancelled; release the empty reservation synchronously.
      if (signal?.aborted) {
        releaseJxaAdmission(admission);
        reject(cancellationError());
        return;
      }
      let child;
      try {
        child = spawn(executable, ['-l', 'JavaScript'], {
          stdio: ['pipe', 'pipe', 'pipe'],
          env: childEnv,
        });
      } catch {
        releaseJxaAdmission(admission);
        reject(new LocalConciergePhoneAutomationError('Phone automation could not start.', 'phone_automation_unavailable'));
        return;
      }
      let stdout = Buffer.alloc(0);
      let stderrBytes = 0;
      let lastStage = '';
      let evidenceSamples = 0;
      let settled = false;
      let timer = null;
      let abortListener = null;
      const finish = (callback) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        if (signal && abortListener) signal.removeEventListener('abort', abortListener);
        callback();
      };
      if (request.command === 'watch_inbound') {
        admission.preempt = () => {
          try { child.kill('SIGKILL'); } catch { /* already exited */ }
          finish(() => resolve({ ok: true, state: 'idle' }));
        };
      }
      timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* already exited */ }
        finish(() => reject(new LocalConciergePhoneAutomationError(
          'Phone automation timed out.',
          lastStage ? `phone_automation_timeout_${lastStage}` : 'phone_automation_timeout',
        )));
      }, timeoutMs);
      if (signal) {
        abortListener = () => {
          try { child.kill('SIGKILL'); } catch { /* already exited */ }
          finish(() => reject(new LocalConciergePhoneAutomationError(
            'Phone automation was cancelled.',
            'phone_automation_cancelled',
          )));
        };
        signal.addEventListener('abort', abortListener, { once: true });
        if (signal.aborted) {
          abortListener();
          return;
        }
      }
      child.stdout.on('data', (chunk) => {
        const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (stdout.length + value.length <= MAX_OUTPUT_BYTES) stdout = Buffer.concat([stdout, value]);
        else {
          try { child.kill('SIGKILL'); } catch { /* already exited */ }
        }
      });
      child.stderr.on('data', (chunk) => {
        stderrBytes += Buffer.byteLength(chunk);
        const text = String(chunk);
        const matches = text.matchAll(/CORTEX_PHONE_STAGE:([a-z_]+)/g);
        for (const match of matches) if (STAGES.has(match[1])) lastStage = match[1];
        if (evidenceSamples < MAX_EVIDENCE_SAMPLES) {
          for (const match of text.matchAll(/CORTEX_PHONE_TIMING:([a-z_]+):([0-9]{1,6})/g)) {
            const timing = match[1];
            const ms = Number(match[2]);
            if (!TIMING_KEYS.has(timing) || !Number.isSafeInteger(ms) || ms < 0) continue;
            evidenceSamples += 1;
            log({ event: 'phone_timing', command: request.command, timing, ms });
            if (evidenceSamples >= MAX_EVIDENCE_SAMPLES) break;
          }
        }
        // Diagnostics only. The child emits at most one bounded, digit-free
        // snapshot per sample; a partial or oversized line is dropped rather
        // than buffered, so this can never grow with call duration.
        if (evidenceSamples < MAX_EVIDENCE_SAMPLES) {
          for (const match of text.matchAll(/CORTEX_PHONE_EVIDENCE:(\{[^\n]{0,4000}\})/g)) {
            let parsed = null;
            try { parsed = JSON.parse(match[1]); } catch { parsed = null; }
            if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) continue;
            evidenceSamples += 1;
            log({
              event: 'phone_ax_sample',
              command: request.command,
              end: parsed.end === true,
              items: parsed.items.slice(0, 40),
            });
            if (evidenceSamples >= MAX_EVIDENCE_SAMPLES) break;
          }
          for (const match of text.matchAll(/CORTEX_PHONE_HOSTS:(\{[^\n]{0,8000}\})/g)) {
            let parsed = null;
            try { parsed = JSON.parse(match[1]); } catch { parsed = null; }
            if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.hosts)) continue;
            evidenceSamples += 1;
            log({
              event: 'phone_call_host_shape',
              command: request.command,
              tag: typeof parsed.tag === 'string' ? parsed.tag.slice(0, 40) : '',
              hosts: parsed.hosts.slice(0, 4),
            });
            if (evidenceSamples >= MAX_EVIDENCE_SAMPLES) break;
          }
          for (const match of text.matchAll(/CORTEX_PHONE_KEYPAD:(\{[^\n]{0,8000}\})/g)) {
            let parsed = null;
            try { parsed = JSON.parse(match[1]); } catch { parsed = null; }
            if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.candidates)) continue;
            evidenceSamples += 1;
            log({
              event: 'phone_keypad_shape',
              command: request.command,
              tag: typeof parsed.tag === 'string' ? parsed.tag.slice(0, 40) : '',
              nodes: parsed.nodes,
              candidates: parsed.candidates.slice(0, 24),
            });
            if (evidenceSamples >= MAX_EVIDENCE_SAMPLES) break;
          }
          for (const match of text.matchAll(/CORTEX_PHONE_WINDOWS:(\{[^\n]{0,8000}\})/g)) {
            let parsed = null;
            try { parsed = JSON.parse(match[1]); } catch { parsed = null; }
            if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.windows)) continue;
            evidenceSamples += 1;
            log({
              event: 'phone_window_shape',
              command: request.command,
              tag: typeof parsed.tag === 'string' ? parsed.tag.slice(0, 40) : '',
              count: parsed.count,
              windows: parsed.windows.slice(0, 6),
            });
            if (evidenceSamples >= MAX_EVIDENCE_SAMPLES) break;
          }
        }
        if (stderrBytes > MAX_OUTPUT_BYTES) {
          try { child.kill('SIGKILL'); } catch { /* already exited */ }
        }
      });
      child.once('error', () => {
        releaseJxaAdmission(admission);
        finish(() => reject(new LocalConciergePhoneAutomationError(
          'Phone automation could not start.',
          'phone_automation_unavailable',
        )));
      });
      child.once('exit', (code) => {
        releaseJxaAdmission(admission);
        finish(() => {
          if (code !== 0) {
            // `lastStage` comes only from the fixed allowlist above. Preserve it
            // as bounded, target-free local evidence so a dial/UI failure can be
            // distinguished from monitor or hangup failure without reflecting
            // stderr, UI labels, or the dialed number.
            reject(new LocalConciergePhoneAutomationError(
              'Phone automation failed.',
              lastStage ? `phone_automation_failed_${lastStage}` : 'phone_automation_failed',
            ));
            return;
          }
          try { resolve(parseResult(stdout.toString('utf8'), request)); }
          catch (error) { reject(error); }
        });
      });
      // The complete program, including the exact target, crosses only this
      // anonymous pipe. Close it immediately so the child cannot accept later
      // commands or become a reusable automation channel.
      child.stdin.end(jxaSource(request, {
        acceptPressOnlyDial,
        quitFaceTimeToEnd,
        freshIdleProof,
      }), 'utf8');
    });
    const admission = reserveJxaAdmission(signal, request.command);
    // Preserve the old runner's immediate spawn/listener registration when no
    // child is active. This matters for a very fast child exit as well as for
    // hermetic fixtures that emit stdout/exit in the caller's next statement.
    return admission && typeof admission.then === 'function'
      ? admission.then(startJxaChild)
      : startJxaChild(admission);
  }

  let activeRouteLease = null;

  async function restoreExactLease(lease) {
    if (!lease) return;
    try {
      await systemAudioRoute.restore(lease);
    } catch (error) {
      log({ event: 'audio_route_restore_failed', code: typeof error?.code === 'string' ? error.code : 'unknown' });
      throw error;
    }
    log({ event: 'audio_route_restored' });
    if (activeRouteLease === lease) activeRouteLease = null;
  }

  async function restoreAfterEnded(result, lease, { restoreActiveIfMissing = false } = {}) {
    if (result?.ok === true && result.state === 'ended') {
      if (lease) await restoreExactLease(lease);
      else if (restoreActiveIfMissing) await systemAudioRoute.restoreActive();
    }
    return result;
  }

  return Object.freeze({
    // Best-effort, non-throwing: launch Phone (or no-op if it is already
    // running) without waiting on any accessibility probe, audio route, or
    // media preflight. Callers fire this as the very first action of a call
    // attempt so a cold Phone gets the maximum possible head start, even when
    // an earlier gate (Wi-Fi, media preflight) ends up blocking the call
    // before phoneAutomation.probe()/dial() would otherwise have reached it.
    ensureAppOpen: async () => {
      // A Spotlight dial needs nothing from the Phone app before the call, so
      // opening it only costs time and puts a window in the person's way.
      if (audioOnlyPreflight) return true;
      try {
        const alreadyRunning = await resolvePhonePid(execFile);
        if (alreadyRunning) return true;
        const pid = await ensurePhoneRunningPidCached();
        if (!pid) return false;
        // Phone was not already running: it was just launched above. Settle
        // before letting the caller move on to its next check.
        await new Promise((resolve) => { setTimeout(resolve, ENSURE_PHONE_OPEN_SETTLE_MS); });
        return true;
      } catch {
        return false;
      }
    },
    probe: async () => {
      freshIdleProofExpiresAt = 0;
      if (audioOnlyPreflight) {
        const [route, busy] = await Promise.all([
          systemAudioRoute.probe(), systemAudioRoute.callAudioActive?.(),
        ]);
        return Object.freeze({
          ok: route?.inputAvailable === true && route?.outputAvailable === true,
          keypad: true, // not used by this dial path
          inputAvailable: route?.inputAvailable === true,
          outputAvailable: route?.outputAvailable === true,
          currentCall: busy === true ? 'busy' : 'idle',
        });
      }
      // The audio-device inventory and the Phone AX probe are independent
      // subsystems (CoreAudio vs. accessibility) queried by different child
      // processes, so run them concurrently instead of paying their latency
      // twice. Error handling for each is unchanged: a route-probe failure is
      // still swallowed into a bounded `null`, and a JXA probe failure still
      // propagates and aborts this method.
      const [routeOutcome, phoneOutcome] = await Promise.allSettled([
        systemAudioRoute.probe(),
        runJxa({ command: 'probe' }),
      ]);
      const routeProbe = routeOutcome.status === 'fulfilled' ? routeOutcome.value : null;
      if (phoneOutcome.status === 'rejected') throw phoneOutcome.reason;
      const phoneProbe = phoneOutcome.value;
      const result = Object.freeze({
        ok: phoneProbe.ok === true
          && routeProbe?.inputAvailable === true
          && routeProbe?.outputAvailable === true,
        keypad: phoneProbe.keypad,
        inputAvailable: phoneProbe.inputAvailable === true && routeProbe?.inputAvailable === true,
        outputAvailable: phoneProbe.outputAvailable === true && routeProbe?.outputAvailable === true,
        currentCall: phoneProbe.currentCall,
      });
      if (result.ok === true && result.currentCall === 'idle') {
        freshIdleProofExpiresAt = Date.now() + FRESH_IDLE_PROOF_TTL_MS;
      }
      return result;
    },
    prepareForExternalDial: async (options = {}) => {
      // This owns the exact same temporary system-audio lease and no-call
      // Phone preflight as the Keypad dial path, but intentionally does not
      // receive a target or press Call. The adapter may then issue one sealed
      // tel: request while the verified lease remains active.
      exactRequest({ command: 'prepare' });
      exactRunOptions(options);
      freshIdleProofExpiresAt = 0;
      if (activeRouteLease) {
        automationError('A Phone audio route is already active.', 'phone_audio_route_busy');
      }
      let lease = null;
      try {
        lease = await systemAudioRoute.prepare(options);
        activeRouteLease = lease;
        log({ event: 'audio_route_leased' });
        const result = !audioOnlyPreflight
          ? await runJxa({ command: 'prepare' }, options)
          // prepare() above already read the switched devices back.
          : await systemAudioRoute.callAudioActive?.() === true
            ? { ok: false, code: 'current_call_busy' }
            : { ok: true, state: 'ready' };
        if (result?.ok !== true || result.state !== 'ready') await restoreExactLease(lease);
        return result;
      } catch (error) {
        // Unlike a Keypad Call AXPress, this command never receives a target
        // or mutates Phone's dialing state. Its lease can therefore be
        // restored on every failure, including cancellation.
        if (lease && activeRouteLease === lease) {
          try { await restoreExactLease(lease); } catch (restoreError) { throw restoreError; }
        }
        throw error;
      }
    },
    dial: async (phone, dialOptions = {}) => {
      // Validate the target/options before changing process-global defaults.
      exactRequest({ command: 'dial', phone });
      const { onAudioRouteLeased, ...options } = dialOptions;
      exactRunOptions(options);
      const freshIdleProofExpires = freshIdleProofExpiresAt;
      freshIdleProofExpiresAt = 0;
      if (activeRouteLease) {
        automationError('A Phone audio route is already active.', 'phone_audio_route_busy');
      }
      let lease = null;
      try {
        // Best-effort, runs alongside the audio-route lease so it costs no
        // extra wall time on a healthy daemon: try to have Phone's Keypad
        // already open by the time the JXA program reaches its own click
        // step. Its result is intentionally unused — the JXA program's own
        // reviewedDirectKeypadSurface() reuse check is the sole authority on
        // whether the popover is actually open before any digit is entered.
        const cuaKeypadPrewarm = cuaKeypadOpener
          ? (async () => {
            const pid = await ensurePhoneRunningPidCached();
            if (!pid) return false;
            return cuaKeypadOpener.tryOpenKeypad({ pid });
          })().catch(() => false)
          : Promise.resolve(false);
        const [preparedLease] = await Promise.all([systemAudioRoute.prepare(options), cuaKeypadPrewarm]);
        lease = preparedLease;
        activeRouteLease = lease;
        log({ event: 'audio_route_leased' });
        // The route is ours now, so AI media can be prepared while the number
        // is still being entered instead of after it.
        try { onAudioRouteLeased?.(); } catch { /* never affects the dial */ }
        const result = await runJxa({ command: 'dial', phone }, options, {
          freshIdleProof: freshIdleProofExpires >= Date.now(),
        });
        const transitionUnverified = result?.ok === false
          && result.code === 'phone_call_transition_unverified';
        if ((result?.ok !== true || result.state !== 'dialing') && !transitionUnverified) {
          await restoreExactLease(lease);
        }
        return result;
      } catch (error) {
        // A structured false result is known to occur before Call and is
        // restored above, except for an unverified post-AXPress transition:
        // that result can follow a real call action and intentionally retains
        // the lease. A cancelled child is immediately followed by the
        // adapter's exact cleanup and must also restore. Any other process-
        // level failure is ambiguous because Call may already have been
        // pressed; retain the lease until verified hangup/reconcile.
        if (error?.code === 'phone_automation_cancelled'
          && lease && activeRouteLease === lease) {
          try { await restoreExactLease(lease); } catch (restoreError) { throw restoreError; }
        }
        throw error;
      }
    },
    // Pure observation: this never opens Phone or acquires the process-wide
    // audio-route lease, so an armed inbound watch cannot disturb another call
    // or continuously reconfigure the user's audio devices.
    watchInbound: async (options = {}) => {
      const result = await runJxa({ command: 'watch_inbound' }, options, { launchPhone: false });
      // A banner with no text cannot say whether it is ringing or already the
      // person's own call; a microphone in use can.
      if (result?.state === 'ringing' && await systemAudioRoute.inputInUse?.()) return { ...result, state: 'busy' };
      return result;
    },
    answer: async (options = {}) => {
      exactRequest({ command: 'answer' });
      exactRunOptions(options);
      if (activeRouteLease) {
        automationError('A Phone audio route is already active.', 'phone_audio_route_busy');
      }
      if (await systemAudioRoute.inputInUse?.()) {
        return { ok: false, code: 'phone_inbound_call_not_ringing' };
      }
      let lease = null;
      try {
        lease = await systemAudioRoute.prepare(options);
        activeRouteLease = lease;
        log({ event: 'audio_route_leased' });
        const result = await runJxa({ command: 'answer' }, options);
        const ambiguousAfterPress = result?.ok === false && result.code === 'phone_answer_unverified';
        if ((result?.ok !== true || result.state !== 'connected') && !ambiguousAfterPress) {
          await restoreExactLease(lease);
        }
        return result;
      } catch (error) {
        // Cancellation is explicitly pre/post-process cleanup. Other thrown
        // failures may follow a real AXPress and retain the route until idle.
        if (error?.code === 'phone_automation_cancelled'
          && lease && activeRouteLease === lease) {
          try { await restoreExactLease(lease); } catch (restoreError) { throw restoreError; }
        }
        throw error;
      }
    },
    monitor: async (options) => {
      const lease = activeRouteLease;
      if (!lease) automationError('The Phone audio route is not active.', 'phone_audio_route_missing');
      return restoreAfterEnded(await runJxa({ command: 'monitor' }, options), lease);
    },
    monitorEnd: async (options) => {
      const lease = activeRouteLease;
      if (!lease) automationError('The Phone audio route is not active.', 'phone_audio_route_missing');
      return restoreAfterEnded(await monitorCallEnd({
        banner: (signal) => runJxa({ command: 'monitor_end' }, { ...options, signal }),
        callAudioActive: systemAudioRoute.callAudioActive,
        signal: options?.signal,
      }), lease);
    },
    // This is invoked only after an explicit renderer confirmation that the
    // inbound caller ended. It has no JXA/Phone side effect: it restores the
    // exact captured defaults and treats an already-restored lease as an
    // idempotent success for the confirmed cleanup path.
    release: async () => {
      const lease = activeRouteLease;
      if (lease) await restoreExactLease(lease);
      return Object.freeze({ ok: true, state: 'ended' });
    },
    reconcileIdle: async () => {
      const lease = activeRouteLease;
      let result = await runJxa({ command: 'reconcile_idle' });
      // An empty banner proves nothing either way; silent call audio does.
      if (result?.ok !== true && await systemAudioRoute.callAudioActive?.() === false) {
        result = { ok: true, state: 'ended' };
      }
      return restoreAfterEnded(result, lease, {
        restoreActiveIfMissing: true,
      });
    },
    hangup: async () => {
      const lease = activeRouteLease;
      return restoreAfterEnded(await runJxa({ command: 'hangup' }), lease, {
        restoreActiveIfMissing: true,
      });
    },
    dispose: async () => {
      await systemAudioRoute.restoreActive();
      activeRouteLease = null;
    },
  });
}

module.exports = {
  LocalConciergePhoneAutomationError,
  createMacosPhoneAutomationRunner,
};
