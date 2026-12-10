'use strict';

// Electron-main-owned, no-call Chromium media proof for the development
// Local Concierge path. The renderer program is fixed in this module: callers
// cannot provide labels, device ids, script, media, or a URL.

const { spawn: spawnDefault } = require('node:child_process');

const CALL_MEDIA_INPUT_LABEL = 'BlackHole 16ch';
const CALL_MEDIA_OUTPUT_LABEL = 'BlackHole 2ch';
// The system-audio lease makes this the exact default input before Chromium
// requests its first stream. That virtual, silent stream grants the origin
// access needed for enumerateDevices() to reveal non-default labels; a
// physical/default microphone is never an accepted permission bootstrap.
const CALL_MEDIA_PERMISSION_INPUT_LABEL = 'BlackHole 2ch';
const CHROMIUM_VIRTUAL_LABEL_SUFFIX = ' (Virtual)';
// These fixed system-owned resources are used only while the Electron-owned
// route lease has both macOS output selectors set to BlackHole 16ch. Unlike a
// Chromium audio graph, `afplay` follows the same CoreAudio default-output
// behavior that the native Phone app uses. No caller controls a path, command,
// volume, or repeat behavior.
const AFPLAY_PATH = '/usr/bin/afplay';
const AFPLAY_SOUND_PATH = '/System/Library/Sounds/Funk.aiff';
const AFPLAY_VOLUME = '1';
const AFPLAY_START_TIMEOUT_MS = 1_000;
const AFPLAY_STOP_TIMEOUT_MS = 1_000;
const AFPLAY_RESTART_DELAY_MS = 25;

const CALL_MEDIA_PREFLIGHT_PHASES = Object.freeze([
  'renderer', 'guard', 'contention',
  'route',
  'devices',
  'permission',
  'input',
  'output',
  'capture',
  'signal',
  'sink',
  'restore',
  'ready',
]);

const CALL_MEDIA_PREFLIGHT_PHASE_SET = new Set(CALL_MEDIA_PREFLIGHT_PHASES);
// The renderer enforces its own 12-second deadline. Keep the Electron-main
// envelope strictly above it so main never restores the temporary virtual
// default while a late permission stream can still open.
const MAIN_PREFLIGHT_TIMEOUT_MS = 15_000;

function boundedResult(ready, phase) {
  return Object.freeze({ ready: ready === true, phase });
}

function failed(phase = 'renderer') {
  return boundedResult(false, CALL_MEDIA_PREFLIGHT_PHASE_SET.has(phase) && phase !== 'ready'
    ? phase
    : 'renderer');
}

function normalizeRendererResult(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return failed();
  const keys = Object.keys(value).sort();
  if (keys.length !== 2 || keys[0] !== 'phase' || keys[1] !== 'ready') return failed();
  if (typeof value.ready !== 'boolean' || !CALL_MEDIA_PREFLIGHT_PHASE_SET.has(value.phase)) return failed();
  if ((value.ready && value.phase !== 'ready') || (!value.ready && value.phase === 'ready')) return failed();
  return boundedResult(value.ready, value.phase);
}

/**
 * Start a strictly fixed native loopback stimulus. It runs a short protected
 * macOS system sound through the fixed virtual route and restarts only after
 * its previous process exits, so there can never be more than one `afplay` child. `stop()`
 * first prevents another start, then terminates/drains the one current child
 * before the caller restores the system route. It exposes no output or child
 * diagnostics across the native boundary.
 */
function createMacosFixedLoopbackTone({
  spawn = spawnDefault,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  startTimeoutMs = AFPLAY_START_TIMEOUT_MS,
  stopTimeoutMs = AFPLAY_STOP_TIMEOUT_MS,
  restartDelayMs = AFPLAY_RESTART_DELAY_MS,
} = {}) {
  if (typeof spawn !== 'function'
    || typeof setTimeoutFn !== 'function'
    || typeof clearTimeoutFn !== 'function'
    || !Number.isSafeInteger(startTimeoutMs)
    || startTimeoutMs < 250
    || startTimeoutMs > AFPLAY_START_TIMEOUT_MS
    || !Number.isSafeInteger(stopTimeoutMs)
    || stopTimeoutMs < 250
    || stopTimeoutMs > AFPLAY_STOP_TIMEOUT_MS
    || !Number.isSafeInteger(restartDelayMs)
    || restartDelayMs < 0
    || restartDelayMs > 250) {
    throw new TypeError('The Local Concierge loopback tone dependencies are invalid.');
  }

  return async function startFixedLoopbackTone() {
    let stopped = false;
    let child = null;
    let restartTimer = null;
    let settleStart = null;
    let startTimer = null;
    const started = new Promise((resolve) => { settleStart = resolve; });
    const clearStartTimer = () => {
      if (startTimer !== null) {
        clearTimeoutFn(startTimer);
        startTimer = null;
      }
    };
    const resolveStart = (value) => {
      if (!settleStart) return;
      const resolve = settleStart;
      settleStart = null;
      clearStartTimer();
      resolve(value === true);
    };

    const scheduleNext = () => {
      if (stopped || restartTimer !== null) return;
      restartTimer = setTimeoutFn(() => {
        restartTimer = null;
        launch();
      }, restartDelayMs);
    };

    const releaseChild = (candidate, restart) => {
      if (child !== candidate) return;
      child = null;
      if (restart) scheduleNext();
    };

    const launch = () => {
      if (stopped || child) return;
      let candidate = null;
      try {
        candidate = spawn(AFPLAY_PATH, ['-v', AFPLAY_VOLUME, AFPLAY_SOUND_PATH], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } catch {
        stopped = true;
        resolveStart(false);
        return;
      }
      if (!candidate
        || typeof candidate.once !== 'function'
        || typeof candidate.kill !== 'function') {
        stopped = true;
        resolveStart(false);
        return;
      }
      child = candidate;
      let released = false;
      const release = (restart) => {
        if (released) return;
        released = true;
        releaseChild(candidate, restart && !stopped);
      };
      candidate.once('spawn', () => resolveStart(true));
      candidate.once('error', () => {
        stopped = true;
        resolveStart(false);
        release(false);
      });
      candidate.once('exit', () => release(true));
      // Node assigns a pid before emitting `spawn`; accepting it avoids a
      // spurious start timeout for a very short system sound.
      if (Number.isSafeInteger(candidate.pid) && candidate.pid > 0) resolveStart(true);
    };

    startTimer = setTimeoutFn(() => {
      stopped = true;
      resolveStart(false);
    }, startTimeoutMs);
    launch();
    if (!(await started)) {
      if (restartTimer !== null) {
        clearTimeoutFn(restartTimer);
        restartTimer = null;
      }
      if (child) {
        try { child.kill('SIGKILL'); } catch { /* fixed child is best-effort drained below */ }
      }
      return null;
    }

    return Object.freeze({
      async stop() {
        if (stopped) return child === null;
        stopped = true;
        if (restartTimer !== null) {
          clearTimeoutFn(restartTimer);
          restartTimer = null;
        }
        const active = child;
        if (!active) return true;
        return new Promise((resolve) => {
          let settled = false;
          let forceTimer = null;
          let finishTimer = null;
          const finish = () => {
            if (settled) return;
            settled = true;
            if (forceTimer !== null) clearTimeoutFn(forceTimer);
            if (finishTimer !== null) clearTimeoutFn(finishTimer);
            releaseChild(active, false);
            resolve(true);
          };
          const force = () => {
            try { active.kill('SIGKILL'); } catch { /* bounded below */ }
            finishTimer = setTimeoutFn(() => {
              // Route restoration remains more important than retaining a
              // temporary no-call proof. A fixed protected sound is the only
              // possible residual child; report the tone failure fail-closed.
              if (!settled) {
                settled = true;
                resolve(false);
              }
            }, Math.max(1, Math.floor(stopTimeoutMs / 2)));
          };
          active.once('error', finish);
          active.once('exit', finish);
          try {
            if (active.exitCode !== null && active.exitCode !== undefined) {
              finish();
              return;
            }
            active.kill('SIGTERM');
          } catch {
            force();
            return;
          }
          forceTimer = setTimeoutFn(force, Math.max(1, Math.floor(stopTimeoutMs / 2)));
        });
      },
    });
  };
}

function parseOrigin(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    const parsed = new URL(value);
    return parsed.origin === 'null' ? null : parsed.origin;
  } catch {
    return null;
  }
}

function liveLoadedAppRenderer(webContents, expectedOrigin) {
  if (!webContents || !expectedOrigin) return false;
  try {
    if (typeof webContents.isDestroyed === 'function' && webContents.isDestroyed()) return false;
    if (typeof webContents.isLoadingMainFrame === 'function' && webContents.isLoadingMainFrame()) return false;
    if (typeof webContents.getURL !== 'function'
      || parseOrigin(webContents.getURL()) !== expectedOrigin
      || typeof webContents.executeJavaScript !== 'function') return false;
  } catch {
    return false;
  }
  return true;
}

/**
 * This function is stringified and executed in the main Cortex renderer. Keep
 * it closure-free. Tests also invoke it directly with browser-like doubles.
 */
async function runCallMediaPreflightInRenderer(runtime) {
  const INPUT_LABEL = 'BlackHole 16ch';
  const OUTPUT_LABEL = 'BlackHole 2ch';
  const PERMISSION_INPUT_LABEL = 'BlackHole 2ch';
  const VIRTUAL_LABEL_SUFFIX = ' (Virtual)';
  const PHASE_TIMEOUT_MS = 1_500;
  const CAPTURE_TIMEOUT_MS = 2_500;
  // This is deliberately shorter than Electron main's envelope. It bounds
  // the renderer program itself before main can restore the temporary virtual
  // default, including a slow-but-eventually-successful sequence of browser
  // media promises.
  const RENDERER_DEADLINE_MS = 12_000;
  const deadlineAt = Date.now() + RENDERER_DEADLINE_MS;
  // This short, inaudible-to-the-user loopback runs only while Electron main
  // holds BlackHole 16ch as the system/default output. It proves that the
  // exact renderer capture stream can receive frames from that route before
  // Phone is allowed to dial. Device labels and a successfully opened track
  // alone cannot prove that the virtual driver is actually passing audio.
  const LOOPBACK_SETTLE_MS = 2_500;
  const LOOPBACK_SAMPLE_INTERVAL_MS = 200;
  const LOOPBACK_MIN_SAMPLE_DELTA = 1;
  const result = (ready, phase) => ({ ready, phase });

  const settle = async (promise, timeoutMs) => {
    let timer = null;
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0) return { outcome: { status: 'timeout' }, pending: Promise.resolve({ status: 'timeout' }) };
    const boundedTimeoutMs = Math.min(timeoutMs, remainingMs);
    const timeout = new Promise((resolve) => {
      timer = runtime.setTimeout(() => resolve({ status: 'timeout' }), boundedTimeoutMs);
    });
    const pending = Promise.resolve(promise).then(
      (value) => ({ status: 'fulfilled', value }),
      () => ({ status: 'rejected' }),
    );
    const outcome = await Promise.race([pending, timeout]);
    if (timer !== null) runtime.clearTimeout(timer);
    return { outcome, pending };
  };

  const stopStream = (stream) => {
    try {
      for (const track of stream?.getTracks?.() || []) {
        try { track.stop(); } catch { /* no diagnostics cross the boundary */ }
      }
    } catch { /* no diagnostics cross the boundary */ }
  };

  const mediaDevices = runtime.navigator?.mediaDevices;
  if (!mediaDevices
    || typeof mediaDevices.enumerateDevices !== 'function'
    || typeof mediaDevices.getUserMedia !== 'function') return result(false, 'renderer');

  const enumerate = async () => {
    const { outcome } = await settle(mediaDevices.enumerateDevices(), PHASE_TIMEOUT_MS);
    return outcome.status === 'fulfilled' && Array.isArray(outcome.value)
      ? outcome.value
      : null;
  };

  const exactVirtualDevice = (devices, kind, name) => devices.filter((device) => (
    device?.kind === kind
    && (device.label === name || device.label === `${name}${VIRTUAL_LABEL_SUFFIX}`)
    && typeof device.deviceId === 'string'
    && device.deviceId.length > 0
    && device.deviceId !== 'default'
  ));

  const exactVirtualTrackLabel = (label, name) => (
    label === name || label === `${name}${VIRTUAL_LABEL_SUFFIX}`
  );

  /**
   * Inspect only the matching virtual input's sample shape. Electron main owns
   * the fixed native system-tone stimulus while its route lease makes
   * BlackHole 16ch both macOS output selectors. Chromium deliberately emits no
   * source audio here: a renderer-created audio graph can retain an old output
   * selection after macOS defaults change, while Phone follows the native
   * system default that this proof is intended to validate.
   */
  const hasLoopbackSignal = async (captureStream) => {
    const AudioContextCtor = runtime.AudioContext || runtime.webkitAudioContext;
    if (typeof AudioContextCtor !== 'function') return 'renderer';
    let context = null;
    let captureSource = null;
    let analyser = null;
    try {
      context = new AudioContextCtor();
      if (!context
        || typeof context.createMediaStreamSource !== 'function'
        || typeof context.createAnalyser !== 'function'
        || typeof context.resume !== 'function'
        || typeof context.close !== 'function') return 'renderer';
      captureSource = context.createMediaStreamSource(captureStream);
      analyser = context.createAnalyser();
      if (!captureSource || typeof captureSource.connect !== 'function'
        || !analyser || typeof analyser.getByteTimeDomainData !== 'function') return 'renderer';
      if (typeof analyser.fftSize === 'number') analyser.fftSize = 256;
      const frameLength = Number.isSafeInteger(analyser.fftSize)
        && analyser.fftSize >= 32
        && analyser.fftSize <= 32_768
        ? analyser.fftSize
        : 256;
      const samples = new Uint8Array(frameLength);
      const hasSignal = async () => {
        const settleUntil = Date.now() + LOOPBACK_SETTLE_MS;
        do {
          const remainingMs = settleUntil - Date.now();
          const waited = await settle(new Promise((resolve) => {
            runtime.setTimeout(resolve, Math.max(1, Math.min(LOOPBACK_SAMPLE_INTERVAL_MS, remainingMs)));
          }), Math.max(1, Math.min(LOOPBACK_SAMPLE_INTERVAL_MS, remainingMs)) + PHASE_TIMEOUT_MS);
          if (waited.outcome.status !== 'fulfilled') return false;
          analyser.getByteTimeDomainData(samples);
          if (samples.some((sample) => Math.abs(sample - 128) >= LOOPBACK_MIN_SAMPLE_DELTA)) return true;
        } while (Date.now() < settleUntil);
        return false;
      };
      captureSource.connect(analyser);
      // Resume while the fixed injected program still has Electron's
      // user-gesture semantics. The context was created only after the
      // Electron-owned route lease made BlackHole 16ch the exact default.
      const resumed = await settle(context.resume(), PHASE_TIMEOUT_MS);
      if (resumed.outcome.status !== 'fulfilled') return 'renderer';
      // The fixed Electron-main handler has no arguments and is armed only for
      // this one active preflight/top frame. Asking for it only after the exact
      // capture stream and analyser are live ensures the protected native tone
      // is not lost while Chromium opens the virtual input.
      if (typeof runtime.captureReady !== 'function') return 'signal';
      const toneReady = await settle(runtime.captureReady(), PHASE_TIMEOUT_MS);
      if (toneReady.outcome.status !== 'fulfilled' || toneReady.outcome.value !== true) return 'signal';
      return await hasSignal() ? 'ready' : 'signal';
    } catch {
      return 'renderer';
    } finally {
      try { captureSource?.disconnect?.(); } catch { /* no diagnostics cross the boundary */ }
      try { analyser?.disconnect?.(); } catch { /* no diagnostics cross the boundary */ }
      // The tone element is paused and detached above. Do not make a
      // possibly-slow AudioContext close extend this renderer's strict
      // deadline; a late close cannot emit audio after that teardown.
      try { void Promise.resolve(context?.close?.()).catch(() => undefined); } catch { /* no diagnostics cross the boundary */ }
    }
  };

  let devices;
  try { devices = await enumerate(); } catch { /* bounded below */ }
  if (!devices) return result(false, 'devices');

  let inputs = exactVirtualDevice(devices, 'audioinput', INPUT_LABEL);
  let outputs = exactVirtualDevice(devices, 'audiooutput', OUTPUT_LABEL);

  // Chromium hides labels and may omit non-default devices until this exact
  // origin has opened a microphone once. Electron main has already acquired
  // and read back the fixed BlackHole system route before executing this
  // program. Open only the current default, verify that Chromium identifies it
  // as the fixed virtual permission endpoint, stop it immediately, then
  // enumerate again. Any race or fallback to a physical microphone fails.
  if (inputs.length !== 1 || outputs.length !== 1) {
    let permissionStream = null;
    let revealedDevices = null;
    try {
      const permissionPromise = mediaDevices.getUserMedia({
        video: false,
        audio: {
          deviceId: { exact: 'default' },
          echoCancellation: { exact: false },
          noiseSuppression: { exact: false },
          autoGainControl: { exact: false },
        },
      });
      const { outcome, pending } = await settle(permissionPromise, CAPTURE_TIMEOUT_MS);
      if (outcome.status === 'timeout') {
        void pending.then((late) => {
          if (late.status === 'fulfilled') stopStream(late.value);
        });
        return result(false, 'permission');
      }
      if (outcome.status !== 'fulfilled') return result(false, 'permission');
      permissionStream = outcome.value;
      const tracks = permissionStream?.getAudioTracks?.() || [];
      if (tracks.length !== 1 || typeof tracks[0]?.getSettings !== 'function') {
        return result(false, 'permission');
      }
      // Device labels become available while an authorized stream is active.
      // Bind that stream's opaque origin-scoped device id to the one unique
      // exact BlackHole 2ch label before accepting it as the permission leg.
      // No label/id leaves this fixed renderer program.
      revealedDevices = await enumerate();
      if (!revealedDevices) return result(false, 'devices');
      const permissionInputs = exactVirtualDevice(
        revealedDevices,
        'audioinput',
        PERMISSION_INPUT_LABEL,
      );
      const defaultInputs = revealedDevices.filter((device) => (
        device?.kind === 'audioinput'
        && device.deviceId === 'default'
        && typeof device.groupId === 'string'
        && device.groupId.length > 0
      ));
      let settings = null;
      try { settings = tracks[0].getSettings(); } catch { /* bounded below */ }
      const directDeviceBinding = permissionInputs.length === 1
        && settings?.deviceId === permissionInputs[0].deviceId;
      const defaultGroupBinding = permissionInputs.length === 1
        && defaultInputs.length === 1
        && settings?.deviceId === 'default'
        && typeof settings.groupId === 'string'
        && settings.groupId.length > 0
        && settings.groupId === defaultInputs[0].groupId
        && settings.groupId === permissionInputs[0].groupId;
      if (permissionInputs.length !== 1
        || !settings
        || typeof settings !== 'object'
        || (!directDeviceBinding && !defaultGroupBinding)) {
        return result(false, 'permission');
      }
    } catch {
      return result(false, 'permission');
    } finally {
      stopStream(permissionStream);
    }
    devices = revealedDevices;
    inputs = exactVirtualDevice(devices, 'audioinput', INPUT_LABEL);
    outputs = exactVirtualDevice(devices, 'audiooutput', OUTPUT_LABEL);
  }

  if (inputs.length !== 1 || typeof inputs[0].deviceId !== 'string' || !inputs[0].deviceId) {
    return result(false, 'input');
  }
  if (outputs.length !== 1 || typeof outputs[0].deviceId !== 'string' || !outputs[0].deviceId) {
    return result(false, 'output');
  }

  let stream = null;
  try {
    const capturePromise = mediaDevices.getUserMedia({
      video: false,
      audio: {
        deviceId: { exact: inputs[0].deviceId },
        echoCancellation: { exact: false },
        noiseSuppression: { exact: false },
        autoGainControl: { exact: false },
      },
    });
    const { outcome, pending } = await settle(capturePromise, CAPTURE_TIMEOUT_MS);
    if (outcome.status === 'timeout') {
      void pending.then((late) => {
        if (late.status === 'fulfilled') stopStream(late.value);
      });
      return result(false, 'capture');
    }
    if (outcome.status !== 'fulfilled') return result(false, 'capture');
    stream = outcome.value;
    const tracks = stream?.getAudioTracks?.() || [];
    if (tracks.length !== 1 || !exactVirtualTrackLabel(tracks[0]?.label, INPUT_LABEL)) {
      return result(false, 'capture');
    }
    const loopback = await hasLoopbackSignal(stream);
    if (loopback !== 'ready') return result(false, loopback);
  } catch {
    return result(false, 'capture');
  } finally {
    // The proof owns no live media. Stop synchronously before checking output.
    stopStream(stream);
  }

  let audio = null;
  try {
    if (!runtime.document || typeof runtime.document.createElement !== 'function') return result(false, 'sink');
    audio = runtime.document.createElement('audio');
    if (!audio || typeof audio.setSinkId !== 'function') return result(false, 'sink');
    // This element is never attached, given a source, or played. setSinkId
    // therefore proves selection only and emits no audio.
    audio.muted = true;
    const selected = await settle(audio.setSinkId(outputs[0].deviceId), PHASE_TIMEOUT_MS);
    if (selected.outcome.status === 'timeout') {
      void selected.pending.then((late) => {
        if (late.status === 'fulfilled') return Promise.resolve(audio.setSinkId('')).catch(() => undefined);
        return undefined;
      });
      return result(false, 'sink');
    }
    if (selected.outcome.status !== 'fulfilled') {
      void Promise.resolve(audio.setSinkId('')).catch(() => undefined);
      return result(false, 'sink');
    }

    const restored = await settle(audio.setSinkId(''), PHASE_TIMEOUT_MS);
    if (restored.outcome.status !== 'fulfilled') {
      // A no-source element cannot emit while this bounded best-effort retry
      // restores its own sink asynchronously after a timeout/rejection.
      void Promise.resolve(audio.setSinkId('')).catch(() => undefined);
      return result(false, 'restore');
    }
  } catch {
    if (audio && typeof audio.setSinkId === 'function') {
      void Promise.resolve(audio.setSinkId('')).catch(() => undefined);
    }
    return result(false, 'sink');
  }

  return result(true, 'ready');
}

const CALL_MEDIA_PREFLIGHT_RENDERER_SOURCE = `(${runCallMediaPreflightInRenderer.toString()})({
  navigator: globalThis.navigator,
  document: globalThis.document,
  AudioContext: globalThis.AudioContext,
  webkitAudioContext: globalThis.webkitAudioContext,
  captureReady: globalThis.claudeSessions?.localConciergeMediaPreflight?.captureReady,
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis)
})`;

function createLocalConciergeCallMediaPreflight({
  getMainWebContents,
  getAppUrl,
  systemAudioRoute,
  blackHoleUsageGuard,
  startLoopbackTone = createMacosFixedLoopbackTone(),
  platform = process.platform,
  timeoutMs = MAIN_PREFLIGHT_TIMEOUT_MS,
} = {}) {
  if (typeof getMainWebContents !== 'function' || typeof getAppUrl !== 'function'
    || !systemAudioRoute
    || typeof systemAudioRoute.prepare !== 'function'
    || typeof systemAudioRoute.restore !== 'function'
    || typeof systemAudioRoute.restoreActive !== 'function'
    || typeof blackHoleUsageGuard !== 'function'
    || typeof startLoopbackTone !== 'function') {
    throw new TypeError('Local Concierge call media preflight dependencies are invalid.');
  }
  const safeTimeoutMs = Number.isSafeInteger(timeoutMs) && timeoutMs >= 12_000 && timeoutMs <= 15_000
    ? timeoutMs
    : MAIN_PREFLIGHT_TIMEOUT_MS;

  let inFlight = null;
  let activeCaptureReady = null;

  async function runPreflight() {
    if (platform !== 'darwin') return failed();
    let expectedOrigin;
    let webContents;
    try {
      expectedOrigin = parseOrigin(getAppUrl());
      webContents = getMainWebContents();
    } catch {
      return failed();
    }
    if (!liveLoadedAppRenderer(webContents, expectedOrigin)) return failed();

    let lease = null;
    let tone = null;
    let result = failed();
    let captureReadyTask = null;
    const startToneAfterExactCapture = () => {
      if (captureReadyTask) return captureReadyTask;
      captureReadyTask = Promise.resolve().then(async () => {
        let started = null;
        try { started = await startLoopbackTone(); } catch { return false; }
        if (!started || typeof started.stop !== 'function') return false;
        tone = started;
        return true;
      });
      return captureReadyTask;
    };
    const stopTone = async () => {
      if (captureReadyTask) {
        try { await captureReadyTask; } catch { /* fixed start maps to signal below */ }
      }
      if (!tone) return true;
      let stopped = false;
      try { stopped = await tone.stop() === true; } catch { /* bounded below */ }
      tone = null;
      return stopped;
    };

    try {
      try {
        lease = await systemAudioRoute.prepare();
      } catch {
        // `prepare` restores partial mutations itself. Retry the shared active
        // lease once in case its first exact restore failed.
        try { await systemAudioRoute.restoreActive(); } catch { return failed('restore'); }
        return failed('route');
      }

      // Preparing the fixed route is asynchronous; the main frame may have
      // navigated while no renderer code was running. Re-check before opening
      // even the exact virtual permission stream.
      if (!liveLoadedAppRenderer(webContents, expectedOrigin)
        || getMainWebContents() !== webContents) {
        result = failed();
      } else {
        let timer = null;
        activeCaptureReady = startToneAfterExactCapture;
        try {
          const execution = Promise.resolve(webContents.executeJavaScript(
            CALL_MEDIA_PREFLIGHT_RENDERER_SOURCE,
            // The renderer program is fixed in this module and executes only
            // after the live main frame's exact origin has been verified.
            // The zero-argument bridge cannot start a tone until this exact
            // capture/analyser program says it is ready to sample it.
            true,
          )).then(
            (value) => ({ status: 'fulfilled', value }),
            () => ({ status: 'rejected' }),
          );
          const timeout = new Promise((resolve) => {
            timer = setTimeout(() => resolve({ status: 'timeout' }), safeTimeoutMs);
          });
          const outcome = await Promise.race([execution, timeout]);
          if (timer !== null) clearTimeout(timer);
          if (outcome.status === 'fulfilled'
            && liveLoadedAppRenderer(webContents, expectedOrigin)
            && getMainWebContents() === webContents) {
            result = normalizeRendererResult(outcome.value);
          }
        } catch {
          if (timer !== null) clearTimeout(timer);
          result = failed();
        } finally {
          activeCaptureReady = null;
          // The native source itself is a BlackHole client. Drain it after
          // Chromium has stopped exact capture and before the fixed
          // no-argument usage guard or route restoration can run.
          if (!(await stopTone())) result = failed('signal');
        }
        if (result.ready) {
          let usage = null;
          try { usage = await blackHoleUsageGuard(); } catch { /* bounded below */ }
          if (!usage || usage.ready !== true || usage.blocker !== null) {
            result = failed(usage?.blocker === 'blackhole_in_use' ? 'contention' : 'guard');
          }
        }
      }
    } catch {
      result = failed();
    } finally {
      activeCaptureReady = null;
      if (!(await stopTone())) result = failed('signal');
      if (lease) {
        try {
          await systemAudioRoute.restore(lease);
        } catch {
          // Never report renderer readiness unless both original physical
          // defaults were read back. The shared runner/host shutdown retains
          // one more restoreActive path for a still-owned lease.
          result = failed('restore');
        }
      }
    }
    return result;
  }

  function preflight() {
    if (inFlight) return inFlight;
    const task = runPreflight();
    inFlight = task;
    return task.finally(() => {
      if (inFlight === task) inFlight = null;
    });
  }

  Object.defineProperty(preflight, 'captureReady', {
    value: async () => {
      const activate = activeCaptureReady;
      if (typeof activate !== 'function') return false;
      try { return await activate() === true; } catch { return false; }
    },
  });
  return preflight;
}

module.exports = {
  CALL_MEDIA_INPUT_LABEL,
  CALL_MEDIA_OUTPUT_LABEL,
  CALL_MEDIA_PREFLIGHT_PHASES,
  CALL_MEDIA_PREFLIGHT_RENDERER_SOURCE,
  runCallMediaPreflightInRenderer,
  createMacosFixedLoopbackTone,
  createLocalConciergeCallMediaPreflight,
};
