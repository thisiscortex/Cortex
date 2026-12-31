'use strict';

// Development-only macOS system-default audio lease for the automated Phone
// MVP. Phone remains on its section-specific "Use System Setting" rows while
// Cortex temporarily points the OS input, default output, and system output at
// the two fixed BlackHole endpoints. Phone's "Use System Setting" output uses
// the distinct macOS system-output selector, not merely the normal default
// output. No caller can supply an executable, device, or command.

const { execFile: execFileDefault } = require('node:child_process');
const fsDefault = require('node:fs');
const path = require('node:path');

const SWITCH_AUDIO_SOURCE_PATHS = Object.freeze([
  '/opt/homebrew/bin/SwitchAudioSource',
  '/usr/local/bin/SwitchAudioSource',
  // Cortex's own helper, so a Mac without Homebrew's copy can still switch:
  // the packaged one, then a development checkout's build.
  ...(process.resourcesPath ? [path.join(process.resourcesPath, 'cortex-audio-switch')] : []),
  path.join(__dirname, '..', 'native', 'macos-audio-switch', 'build', 'cortex-audio-switch'),
]);
const TARGET_INPUT = 'BlackHole 2ch';
const TARGET_OUTPUT = 'BlackHole 16ch';
// Never a fallback: these carry no sound to or from a person.
const VIRTUAL_DEVICE = /blackhole|cortex|wa audio|zoomaudio|teams audio|aggregate|multi-output|loopback/i;
const BUILT_IN_DEVICE = /macbook|built-in|mac mini|mac studio|imac/i;
const COMMAND_TIMEOUT_MS = 5_000;
const MAX_OUTPUT_BYTES = 16 * 1024;
const MAX_DEVICE_LABEL_BYTES = 512;
const JOURNAL_VERSION = 2;
const LEGACY_JOURNAL_VERSION = 1;
const MAX_JOURNAL_BYTES = 4 * 1024;

class LocalConciergeSystemAudioRouteError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'LocalConciergeSystemAudioRouteError';
    this.code = code;
  }
}

function routeError(message, code) {
  throw new LocalConciergeSystemAudioRouteError(message, code);
}

function exactOptions(options) {
  if (options === undefined) return Object.freeze({ signal: undefined });
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || Object.keys(options).some((key) => key !== 'signal')) {
    routeError('The system audio route options are invalid.', 'system_audio_route_invalid');
  }
  const signal = options.signal;
  if (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean'
    || typeof signal.addEventListener !== 'function'
    || typeof signal.removeEventListener !== 'function')) {
    routeError('The system audio route options are invalid.', 'system_audio_route_invalid');
  }
  return Object.freeze({ signal });
}

function deviceLabel(stdout) {
  const raw = String(stdout || '');
  if (!raw || Buffer.byteLength(raw, 'utf8') > MAX_OUTPUT_BYTES) {
    routeError('The system audio device readback was invalid.', 'system_audio_route_invalid_result');
  }
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length !== 1
    || Buffer.byteLength(lines[0], 'utf8') > MAX_DEVICE_LABEL_BYTES
    || /[\u0000-\u001f\u007f]/.test(lines[0])) {
    routeError('The system audio device readback was invalid.', 'system_audio_route_invalid_result');
  }
  return lines[0];
}

function deviceList(stdout) {
  const raw = String(stdout || '');
  if (Buffer.byteLength(raw, 'utf8') > MAX_OUTPUT_BYTES) {
    routeError('The system audio device inventory was invalid.', 'system_audio_route_invalid_result');
  }
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.some((line) => Buffer.byteLength(line, 'utf8') > MAX_DEVICE_LABEL_BYTES
    || /[\u0000-\u001f\u007f]/.test(line))) {
    routeError('The system audio device inventory was invalid.', 'system_audio_route_invalid_result');
  }
  return lines;
}

/**
 * Parse a crash-recovery journal. It holds only the prior input, default-output,
 * and system-output labels plus the owning pid, so a crashed Cortex cannot
 * leave Phone's system route pointing at BlackHole. Version 1 did not mutate
 * system output, so recovery preserves that selector for an old journal.
 */
function parseJournal(raw) {
  if (typeof raw !== 'string' || !raw || Buffer.byteLength(raw, 'utf8') > MAX_JOURNAL_BYTES) return null;
  let value;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Object.keys(value).sort();
  const expected = value.v === LEGACY_JOURNAL_VERSION
    ? ['at', 'pid', 'previousInput', 'previousOutput', 'v']
    : value.v === JOURNAL_VERSION
      ? ['at', 'pid', 'previousInput', 'previousOutput', 'previousSystemOutput', 'v']
      : null;
  if (!expected || keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) return null;
  const usableLabel = (label) => typeof label === 'string'
    && label.length > 0
    && Buffer.byteLength(label, 'utf8') <= MAX_DEVICE_LABEL_BYTES
    && !/[\u0000-\u001f\u007f]/.test(label);
  if ((value.v !== LEGACY_JOURNAL_VERSION && value.v !== JOURNAL_VERSION)
    || !Number.isSafeInteger(value.pid) || value.pid <= 0
    || !usableLabel(value.previousInput)
    || !usableLabel(value.previousOutput)
    || (value.v === JOURNAL_VERSION && !usableLabel(value.previousSystemOutput))
    || typeof value.at !== 'string') return null;
  return Object.freeze({
    pid: value.pid,
    previousInput: value.previousInput,
    previousOutput: value.previousOutput,
    previousSystemOutput: value.v === JOURNAL_VERSION ? value.previousSystemOutput : null,
  });
}

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the pid exists but belongs to another user.
    return error?.code === 'EPERM';
  }
}

function createMacosSystemAudioRoute({
  execFile = execFileDefault,
  fs = fsDefault,
  sourceEnv = process.env,
  commandTimeoutMs = COMMAND_TIMEOUT_MS,
  // Absent path or a read-only `fs` double simply disables crash recovery; it
  // never changes the in-process lease behavior.
  journalPath = null,
} = {}) {
  if (typeof execFile !== 'function' || !fs || typeof fs.existsSync !== 'function'
    || !sourceEnv || typeof sourceEnv !== 'object'
    || !Number.isSafeInteger(commandTimeoutMs)
    || commandTimeoutMs < 250
    || commandTimeoutMs > COMMAND_TIMEOUT_MS) {
    throw new TypeError('The macOS system audio route dependencies are invalid.');
  }

  // Resolve only the two fixed Homebrew installation paths. There is no PATH
  // lookup, shell, caller-provided executable, or caller-provided device name.
  const executable = SWITCH_AUDIO_SOURCE_PATHS.find((candidate) => fs.existsSync(candidate)) || null;
  const childEnv = {};
  for (const key of ['HOME', 'USER', 'LOGNAME', 'TMPDIR', 'LANG', 'LC_ALL', '__CF_USER_TEXT_ENCODING']) {
    if (typeof sourceEnv[key] === 'string') childEnv[key] = sourceEnv[key];
  }

  let activeLease = null;
  let prepareTask = null;
  let nextLeaseId = 1;
  const leaseRecords = new WeakMap();

  // Journaling is best-effort crash insurance around the one window where the
  // machine's defaults are not the user's own. It never fails a lease: a lease
  // that cannot be journaled is still restored normally by this process.
  function writeJournal(previousInput, previousOutput, previousSystemOutput) {
    if (!journalPath || typeof fs.writeFileSync !== 'function') return;
    try {
      fs.writeFileSync(journalPath, JSON.stringify({
        v: JOURNAL_VERSION,
        pid: process.pid,
        previousInput,
        previousOutput,
        previousSystemOutput,
        at: new Date().toISOString(),
      }), { encoding: 'utf8', mode: 0o600 });
    } catch { /* crash recovery is optional; the in-process restore is not */ }
  }

  function clearJournal() {
    if (!journalPath || typeof fs.rmSync !== 'function') return;
    try { fs.rmSync(journalPath, { force: true }); } catch { /* best effort */ }
  }

  function run(args, options = {}) {
    const { signal } = exactOptions(options);
    if (!executable) {
      return Promise.reject(new LocalConciergeSystemAudioRouteError(
        'SwitchAudioSource is unavailable.',
        'system_audio_route_unavailable',
      ));
    }
    if (signal?.aborted) {
      return Promise.reject(new LocalConciergeSystemAudioRouteError(
        'The system audio route was cancelled.',
        'system_audio_route_cancelled',
      ));
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (callback) => {
        if (settled) return;
        settled = true;
        callback();
      };
      try {
        execFile(executable, args, {
          encoding: 'utf8',
          timeout: commandTimeoutMs,
          maxBuffer: MAX_OUTPUT_BYTES,
          env: childEnv,
          signal,
        }, (error, stdout) => finish(() => {
          if (error) {
            reject(new LocalConciergeSystemAudioRouteError(
              signal?.aborted ? 'The system audio route was cancelled.' : 'The system audio command failed.',
              signal?.aborted ? 'system_audio_route_cancelled' : 'system_audio_route_command_failed',
            ));
            return;
          }
          if (Buffer.byteLength(String(stdout || ''), 'utf8') > MAX_OUTPUT_BYTES) {
            reject(new LocalConciergeSystemAudioRouteError(
              'The system audio command returned an invalid result.',
              'system_audio_route_invalid_result',
            ));
            return;
          }
          resolve(String(stdout || ''));
        }));
      } catch {
        finish(() => reject(new LocalConciergeSystemAudioRouteError(
          'The system audio command could not start.',
          'system_audio_route_unavailable',
        )));
      }
    });
  }

  async function current(type, options) {
    return deviceLabel(await run(['-c', '-t', type], options));
  }

  async function list(type, options) {
    return deviceList(await run(['-a', '-t', type], options));
  }

  async function setAndVerify(type, target, options) {
    await run(['-s', target, '-t', type], options);
    const selected = await current(type, options);
    if (selected !== target) {
      routeError('The system audio route readback did not match.', 'system_audio_route_readback_failed');
    }
  }

  // A person must never be left mute and deaf. When the device they had is
  // gone, or was already one of Cortex's virtual ones, a real one is chosen.
  async function putBack(type, previous) {
    if (previous !== TARGET_INPUT && previous !== TARGET_OUTPUT) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try { await setAndVerify(type, previous); return previous; } catch { /* try again, then fall back */ }
      }
    }
    const devices = (await list(type)).filter((name) => !VIRTUAL_DEVICE.test(name));
    const fallback = devices.find((name) => BUILT_IN_DEVICE.test(name)) || devices[0];
    if (!fallback) routeError('No real audio device is available.', 'system_audio_route_restore_failed');
    await setAndVerify(type, fallback);
    return fallback;
  }

  async function restoreLease(token) {
    if (!token || typeof token !== 'object') {
      routeError('The system audio lease is invalid.', 'system_audio_route_invalid');
    }
    const lease = leaseRecords.get(token);
    if (!lease) {
      routeError('The system audio lease is invalid.', 'system_audio_route_invalid');
    }
    if (lease.restored === true) {
      if (activeLease && activeLease !== lease) {
        routeError('The system audio lease is stale.', 'system_audio_route_stale');
      }
      return;
    }
    if (activeLease !== lease) {
      routeError('The system audio lease is stale.', 'system_audio_route_stale');
    }
    if (lease.restorePromise) return lease.restorePromise;
    lease.restorePromise = (async () => {
      try {
        // Restore every captured selector even after one command fails. A
        // partial restore remains an active, retryable lease and is never
        // reported as successful.
        const failures = [];
        const restored = {};
        try { restored.input = await putBack('input', lease.previousInput); } catch { failures.push('input'); }
        try { restored.output = await putBack('output', lease.previousOutput); } catch { failures.push('output'); }
        try { restored.system = await putBack('system', lease.previousSystemOutput); } catch { failures.push('system_output'); }
        if (!failures.length) {
          const [input, output, systemOutput] = await Promise.all([
            current('input'),
            current('output'),
            current('system'),
          ]);
          if (
            input !== restored.input
            || output !== restored.output
            || systemOutput !== restored.system
          ) failures.push('readback');
        }
        if (failures.length) {
          routeError('The prior system audio defaults could not be restored.', 'system_audio_route_restore_failed');
        }
        lease.restored = true;
        activeLease = null;
        clearJournal();
      } finally {
        lease.restorePromise = null;
      }
    })();
    return lease.restorePromise;
  }

  function prepare(options) {
    const normalized = exactOptions(options);
    if (activeLease || prepareTask) {
      return Promise.reject(new LocalConciergeSystemAudioRouteError(
        'A system audio route is already active.',
        'system_audio_route_busy',
      ));
    }
    // Reserve the process-global route synchronously, before the first async
    // default read. This closes the window where a media preflight and Phone
    // dial could both snapshot and mutate the same defaults concurrently.
    const task = (async () => {
      // Capture all three selectors before the first mutation. The snapshot is held
      // in process memory only and never crosses IPC, HTTP, logs, or provider
      // input.
      let previousInput;
      let previousOutput;
      let previousSystemOutput;
      try {
        [previousInput, previousOutput, previousSystemOutput] = await Promise.all([
          current('input', normalized),
          current('output', normalized),
          current('system', normalized),
        ]);
      } catch (error) {
        if (error?.code === 'system_audio_route_cancelled') throw error;
        routeError('The prior system audio defaults could not be captured.', 'system_audio_route_capture_failed');
      }

      const token = Object.freeze({ id: nextLeaseId++ });
      const lease = {
        token,
        previousInput,
        previousOutput,
        previousSystemOutput,
        restored: false,
        restorePromise: null,
      };
      leaseRecords.set(token, lease);
      activeLease = lease;
      writeJournal(previousInput, previousOutput, previousSystemOutput);
      try {
        await setAndVerify('input', TARGET_INPUT, normalized);
        await setAndVerify('output', TARGET_OUTPUT, normalized);
        await setAndVerify('system', TARGET_OUTPUT, normalized);
        const [input, output, systemOutput] = await Promise.all([
          current('input', normalized),
          current('output', normalized),
          current('system', normalized),
        ]);
        if (input !== TARGET_INPUT || output !== TARGET_OUTPUT || systemOutput !== TARGET_OUTPUT) {
          routeError('The system audio route readback did not match.', 'system_audio_route_readback_failed');
        }
        return token;
      } catch (error) {
        try {
          await restoreLease(token);
        } catch (restoreError) {
          throw restoreError;
        }
        if (error instanceof LocalConciergeSystemAudioRouteError) throw error;
        routeError('The system audio route could not be set.', 'system_audio_route_set_failed');
      }
    })();
    prepareTask = task;
    return task.finally(() => {
      if (prepareTask === task) prepareTask = null;
    });
  }

  async function probe(options) {
    const normalized = exactOptions(options);
    const [inputDevices, outputDevices, systemOutputDevices] = await Promise.all([
      list('input', normalized),
      list('output', normalized),
      list('system', normalized),
      // A usable route also needs exact, non-empty selectors so they
      // can be restored after the call.
      current('input', normalized),
      current('output', normalized),
      current('system', normalized),
    ]);
    return Object.freeze({
      inputAvailable: inputDevices.filter((name) => name === TARGET_INPUT).length === 1,
      outputAvailable: outputDevices.filter((name) => name === TARGET_OUTPUT).length === 1
        && systemOutputDevices.filter((name) => name === TARGET_OUTPUT).length === 1,
    });
  }

  /** Cortex's own helper, the only tool that can answer the two checks below. */
  function askHelper(args) {
    const helper = SWITCH_AUDIO_SOURCE_PATHS.find(
      (candidate) => candidate.endsWith('cortex-audio-switch') && fs.existsSync(candidate));
    if (!helper) return Promise.resolve(null);
    return new Promise((resolve) => {
      execFile(helper, args, { timeout: commandTimeoutMs, env: childEnv, encoding: 'utf8' },
        (error, stdout) => resolve(error ? null : String(stdout).trim() === '1'));
    });
  }

  /**
   * True while some app records from the default microphone, which during a
   * Continuity call is the call itself. Without the helper it answers false.
   */
  async function inputInUse() {
    return await askHelper(['-r', '-t', 'input']) === true;
  }

  /** Whether the call daemon is using audio; null when that cannot be told. */
  const callAudioActive = () => askHelper(['-p']);

  return Object.freeze({
    probe,
    inputInUse,
    callAudioActive,
    prepare,
    restore: restoreLease,
    restoreActive: async () => {
      // Shutdown or failed-preflight cleanup may race the initial snapshot.
      // Wait for that exact reservation to either become a lease or fail,
      // then restore whatever remains active.
      if (prepareTask) {
        try { await prepareTask; } catch { /* activeLease may still need retry */ }
      }
      if (!activeLease) return;
      return restoreLease(activeLease.token);
    },
    hasActiveLease: () => activeLease !== null || prepareTask !== null,
    /**
     * Journal-recovery only. These labels come from this module's own
     * crash journal, never from IPC, HTTP, a renderer, or provider input, and
     * this is refused while a lease of this process is active.
     */
    setExactDefaults: async (previousInput, previousOutput, previousSystemOutput = null) => {
      if (activeLease || prepareTask) {
        routeError('A system audio route is already active.', 'system_audio_route_busy');
      }
      if (previousSystemOutput !== null && typeof previousSystemOutput !== 'string') {
        routeError('The system audio route is invalid.', 'system_audio_route_invalid');
      }
      await putBack('input', previousInput);
      await putBack('output', previousOutput);
      // A v1 crash journal predates this selector and therefore must not alter
      // whatever system output the prior build left untouched.
      if (previousSystemOutput !== null) await putBack('system', previousSystemOutput);
    },
  });
}

/**
 * Restore defaults abandoned by a previous Cortex process.
 *
 * The in-process lease already restores on every graceful path, but a crash or
 * SIGKILL during a call leaves the machine's input/default-output/system-output
 * selectors pointing at BlackHole with no owner left to undo it. Run this once at
 * startup, before any lease is prepared.
 *
 * It is deliberately conservative: it never runs while the journal's owner is
 * still alive, it only writes back the two exact labels the journal captured,
 * and it verifies the readback before deleting the journal.
 */
async function recoverAbandonedMacosSystemAudioRoute({
  journalPath,
  execFile = execFileDefault,
  fs = fsDefault,
  sourceEnv = process.env,
  commandTimeoutMs = COMMAND_TIMEOUT_MS,
} = {}) {
  if (typeof journalPath !== 'string' || !journalPath
    || typeof fs?.readFileSync !== 'function' || typeof fs.existsSync !== 'function') {
    return Object.freeze({ status: 'unavailable' });
  }
  if (!fs.existsSync(journalPath)) return Object.freeze({ status: 'none' });
  let journal = null;
  try { journal = parseJournal(fs.readFileSync(journalPath, 'utf8')); } catch { journal = null; }
  const remove = () => {
    if (typeof fs.rmSync !== 'function') return;
    try { fs.rmSync(journalPath, { force: true }); } catch { /* best effort */ }
  };
  if (!journal) {
    remove();
    return Object.freeze({ status: 'invalid' });
  }
  // A live owner still holds the lease and will restore it itself.
  if (journal.pid !== process.pid && processAlive(journal.pid)) {
    return Object.freeze({ status: 'owner_alive' });
  }
  const route = createMacosSystemAudioRoute({ execFile, fs, sourceEnv, commandTimeoutMs });
  try {
    await route.setExactDefaults(
      journal.previousInput,
      journal.previousOutput,
      journal.previousSystemOutput,
    );
  } catch {
    // Keep the journal so the next launch can retry the restore.
    return Object.freeze({ status: 'failed' });
  }
  remove();
  return Object.freeze({ status: 'restored' });
}

module.exports = {
  LocalConciergeSystemAudioRouteError,
  createMacosSystemAudioRoute,
  recoverAbandonedMacosSystemAudioRoute,
};
