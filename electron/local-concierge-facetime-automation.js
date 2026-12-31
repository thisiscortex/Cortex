'use strict';

// Call runner for Macs without the Phone app (macOS 14 and 15), where a
// Continuity call lives in FaceTime and its NotificationCenter banner. It has
// the same surface as the Phone runner, so the adapter does not branch on it.
// Dialing itself is not here: the adapter opens `tel:` through Spotlight.
//
// Controls are matched by their label, not by position, because these layouts
// have not been measured. Run scripts/measure-facetime-call-ui.mjs on the
// target Mac to confirm them.

const { spawn: spawnDefault, execFile: execFileDefault } = require('node:child_process');

const MONITOR_WINDOW_MS = 75_000;
const END_WINDOW_MS = 4 * 60 * 60_000;
const INBOUND_WINDOW_MS = 20_000;

// Runs inside osascript. Reads one command from argv and prints one JSON line.
const PROGRAM = String.raw`
function run(argv) {
  const command = argv[0];
  const windowMs = Number(argv[1] || 0);
  const events = Application('System Events');
  const safe = (read, fallback) => { try { return read(); } catch (error) { return fallback; } };
  const text = (element) => [
    safe(() => element.name(), null), safe(() => element.description(), null), safe(() => element.value(), null),
  ].filter((entry) => typeof entry === 'string' && entry.trim()).map((entry) => entry.trim());
  const HOSTS = ['NotificationCenter', 'FaceTime'];
  const END = /^(end|end call|hang ?up|leave|disconnect|kết thúc|finalizar|raccrocher|auflegen)$/i;
  const ACCEPT = /^(accept|answer|chấp nhận|trả lời|aceptar|accepter|annehmen)$/i;
  const DECLINE = /^(decline|reject|từ chối|rechazar|refuser|ablehnen)$/i;
  const CONFIRM = /^(call|gọi|llamar|appeler|anrufen)$/i;
  const TIMER = /(^|\s)\d{1,2}:\d{2}(\s|$)/;

  // entireContents() can stop at the wrappers, so walk the tree as well and
  // keep whichever sees more.
  function walk(element, found) {
    for (const child of safe(() => element.uiElements(), [])) {
      if (found.length >= 250) break;
      found.push(child);
      walk(child, found);
    }
    return found;
  }
  function surfaces() {
    const found = [];
    for (const host of HOSTS) {
      const process = events.processes.byName(host);
      const windows = safe(() => process.windows(), []);
      for (let index = 0; index < Math.min(windows.length, 4); index += 1) {
        const all = safe(() => windows[index].entireContents(), []);
        const walked = all.some((entry) => safe(() => entry.role(), '') === 'AXButton')
          ? all : walk(windows[index], []);
        const elements = walked.length > all.length ? walked : all;
        found.push({ host, elements: elements.slice(0, 250).map((element) => ({
          element, role: safe(() => element.role(), ''), text: text(element),
        })) });
      }
    }
    return found;
  }
  const button = (surface, pattern) => surface.elements.find(
    (entry) => entry.role === 'AXButton' && entry.text.some((label) => pattern.test(label)));
  function incoming() {
    for (const surface of surfaces()) {
      const accept = button(surface, ACCEPT);
      const decline = button(surface, DECLINE);
      if (accept && decline) return { surface, accept };
    }
    return null;
  }
  function live() {
    for (const surface of surfaces()) {
      if (button(surface, ACCEPT)) continue;
      const end = button(surface, END);
      if (!end) continue;
      const timer = surface.elements.some(
        (entry) => entry.role === 'AXStaticText' && entry.text.some((label) => TIMER.test(label)));
      return { end, timer };
    }
    return null;
  }
  function until(limitMs, probe) {
    const deadline = Date.now() + limitMs;
    do {
      const result = probe();
      if (result) return result;
      delay(0.4);
    } while (Date.now() < deadline);
    return null;
  }
  // The call is over only after several quiet samples: a banner that redraws
  // must not read as a hang-up.
  function waitIdle(limitMs) {
    let quiet = 0;
    return until(limitMs, () => { quiet = live() ? 0 : quiet + 1; return quiet >= 5 || null; }) === true;
  }
  function systemSettingSelected() {
    const process = events.processes.byName('FaceTime');
    const items = safe(() => process.menuBars[0].menuBarItems(), []);
    const video = items.find((item) => ['Video', 'Audio'].includes(safe(() => item.name(), '')));
    if (!video) return { input: false, output: false };
    const entries = safe(() => video.menus[0].menuItems(), []);
    const names = entries.map((entry) => safe(() => entry.name(), '') || '');
    const checked = (from, to) => entries.slice(from + 1, to).some((entry, offset) => (
      names[from + 1 + offset] === 'Use System Setting'
      && safe(() => entry.attributes.byName('AXMenuItemMarkChar').value(), null)));
    const microphone = names.indexOf('Microphone');
    const output = names.indexOf('Output');
    if (microphone < 0 || output <= microphone) return { input: false, output: false };
    return { input: checked(microphone, output), output: checked(output, names.length) };
  }
  const reply = (value) => JSON.stringify(value);

  if (command === 'probe') {
    const audio = systemSettingSelected();
    return reply({ ok: true, inputAvailable: audio.input, outputAvailable: audio.output,
      currentCall: live() ? 'busy' : 'idle' });
  }
  if (command === 'confirm') {
    // macOS may still ask "Call?" after Spotlight. Press it when it shows up.
    const confirmed = until(windowMs, () => {
      for (const surface of surfaces()) {
        if (surface.host !== 'NotificationCenter' || button(surface, ACCEPT)) continue;
        const call = button(surface, CONFIRM);
        if (call) { call.element.actions.byName('AXPress').perform(); return true; }
      }
      return live() ? true : null;
    });
    return reply({ ok: true, state: confirmed ? 'confirmed' : 'none' });
  }
  if (command === 'monitor') {
    let seen = false;
    let quiet = 0;
    const outcome = until(windowMs, () => {
      const call = live();
      if (call && call.timer) return 'connected';
      if (call) { seen = true; quiet = 0; } else if (seen) { quiet += 1; }
      return quiet >= 5 ? 'ended' : null;
    });
    return reply(outcome ? { ok: true, state: outcome } : { ok: false, code: 'facetime_call_unverified' });
  }
  if (command === 'monitor_end') {
    return reply(waitIdle(windowMs) ? { ok: true, state: 'ended' } : { ok: false, code: 'facetime_end_unverified' });
  }
  if (command === 'hangup') {
    const call = live();
    if (call) safe(() => call.end.element.actions.byName('AXPress').perform(), null);
    return reply(waitIdle(8000) ? { ok: true, state: 'ended' } : { ok: false, code: 'facetime_hangup_unverified' });
  }
  if (command === 'reconcile_idle') {
    return reply(waitIdle(4000) ? { ok: true, state: 'ended' } : { ok: false, code: 'facetime_end_unverified' });
  }
  if (command === 'watch_inbound') {
    if (live()) return reply({ ok: true, state: 'busy' });
    const ringing = until(windowMs, incoming);
    if (!ringing) return reply({ ok: true, state: 'idle' });
    return reply({ ok: true, state: 'ringing' });
  }
  if (command === 'answer') {
    const ringing = incoming();
    if (!ringing) return reply({ ok: false, code: 'phone_inbound_call_not_ringing' });
    if (safe(() => { ringing.accept.element.actions.byName('AXPress').perform(); return true; }, false) !== true) {
      return reply({ ok: false, code: 'phone_answer_control_press_failed' });
    }
    return reply(until(12000, live) ? { ok: true, state: 'connected' } : { ok: false, code: 'phone_answer_unverified' });
  }
  return reply({ ok: false, code: 'facetime_command_unknown' });
}
`;

function createMacosFaceTimeAutomationRunner({
  systemAudioRoute,
  spawn = spawnDefault,
  execFile = execFileDefault,
  sourceEnv = process.env,
} = {}) {
  if (!systemAudioRoute || typeof systemAudioRoute.prepare !== 'function'
    || typeof systemAudioRoute.restore !== 'function' || typeof systemAudioRoute.probe !== 'function') {
    throw new TypeError('The FaceTime runner dependencies are invalid.');
  }
  const childEnv = {};
  for (const name of ['HOME', 'USER', 'LOGNAME', 'TMPDIR', 'LANG', 'LC_ALL', '__CF_USER_TEXT_ENCODING']) {
    if (typeof sourceEnv[name] === 'string') childEnv[name] = sourceEnv[name];
  }
  let activeLease = null;

  function run(command, { windowMs = 0, signal } = {}) {
    return new Promise((resolve, reject) => {
      const fail = (code) => {
        const error = new Error('FaceTime automation failed.');
        error.code = code;
        reject(error);
      };
      if (signal?.aborted) return fail('phone_automation_cancelled');
      const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-', command, String(windowMs)], {
        stdio: ['pipe', 'pipe', 'ignore'], env: childEnv,
      });
      let stdout = '';
      const timer = setTimeout(() => child.kill('SIGKILL'), windowMs + 20_000);
      const abort = () => child.kill('SIGKILL');
      signal?.addEventListener('abort', abort, { once: true });
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      };
      child.stdout.on('data', (chunk) => { if (stdout.length < 16_384) stdout += chunk; });
      child.once('error', () => { done(); fail('phone_automation_unavailable'); });
      child.once('exit', (code) => {
        done();
        if (signal?.aborted) return fail('phone_automation_cancelled');
        if (code !== 0) return fail('phone_automation_failed');
        try { resolve(JSON.parse(stdout.trim())); } catch { fail('phone_automation_failed'); }
      });
      child.stdin.end(PROGRAM, 'utf8');
    });
  }

  const openFaceTime = () => new Promise((resolve) => {
    execFile('/usr/bin/open', ['-g', '-b', 'com.apple.FaceTime'], { timeout: 3_000 }, (error) => resolve(!error));
  });

  async function restore() {
    const lease = activeLease;
    if (!lease) return;
    await systemAudioRoute.restore(lease);
    if (activeLease === lease) activeLease = null;
  }
  async function restoreWhenEnded(result) {
    if (result?.ok === true && result.state === 'ended') await restore();
    return result;
  }
  async function lease(options) {
    if (activeLease) {
      const error = new Error('A call audio route is already active.');
      error.code = 'phone_audio_route_busy';
      throw error;
    }
    activeLease = await systemAudioRoute.prepare(options);
  }
  async function probeFaceTime() {
    await openFaceTime();
    return run('probe');
  }

  return Object.freeze({
    ensureAppOpen: openFaceTime,
    probe: async () => {
      const [route, app] = await Promise.all([systemAudioRoute.probe(), probeFaceTime()]);
      const inputAvailable = app.inputAvailable === true && route?.inputAvailable === true;
      const outputAvailable = app.outputAvailable === true && route?.outputAvailable === true;
      // `keypad` is the adapter's name for "the app can be driven".
      return { ok: app.ok === true && inputAvailable && outputAvailable,
        keypad: app.ok === true, inputAvailable, outputAvailable, currentCall: app.currentCall };
    },
    prepareForExternalDial: async (options = {}) => {
      await lease(options);
      try {
        const app = await probeFaceTime();
        const ready = app.ok === true && app.inputAvailable === true && app.outputAvailable === true
          && app.currentCall === 'idle';
        if (!ready) await restore();
        return ready ? { ok: true, state: 'ready' } : { ok: false, code: 'facetime_not_ready' };
      } catch (error) {
        await restore();
        throw error;
      }
    },
    confirmExternalDial: async (options = {}) => run('confirm', { windowMs: 4_000, signal: options.signal }),
    monitor: async (options = {}) => restoreWhenEnded(
      await run('monitor', { windowMs: MONITOR_WINDOW_MS, signal: options.signal })),
    monitorEnd: async (options = {}) => restoreWhenEnded(
      await run('monitor_end', { windowMs: END_WINDOW_MS, signal: options.signal })),
    hangup: async () => restoreWhenEnded(await run('hangup')),
    reconcileIdle: async () => restoreWhenEnded(await run('reconcile_idle')),
    watchInbound: async (options = {}) => run('watch_inbound', {
      windowMs: INBOUND_WINDOW_MS, signal: options.signal }),
    answer: async (options = {}) => {
      await lease(options);
      try {
        const result = await run('answer', { signal: options.signal });
        // After a real press the call may be live: keep the route until idle.
        if (result.ok !== true && result.code !== 'phone_answer_unverified') await restore();
        return result;
      } catch (error) {
        if (error.code === 'phone_automation_cancelled') await restore();
        throw error;
      }
    },
    release: async () => {
      await restore();
      return { ok: true, state: 'ended' };
    },
    dispose: async () => {
      await systemAudioRoute.restoreActive?.();
      activeLease = null;
    },
  });
}

module.exports = { FACETIME_PROGRAM: PROGRAM, createMacosFaceTimeAutomationRunner };
