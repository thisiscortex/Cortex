'use strict';

// The ordinary Electron development launcher must remain safe for every
// checkout. This small policy seam recognizes one deliberately named local
// preset and translates it into the already-reviewed macOS Phone/BlackHole
// development environment only after the shell preflight succeeds.

const path = require('node:path');
const fsDefault = require('node:fs');
const { spawnSync: spawnSyncDefault } = require('node:child_process');

const LAUNCH_PROFILE_ENV = 'CORTEX_LOCAL_CONCIERGE_DEV_LAUNCH_PROFILE';
const LAUNCH_PROFILE_VALUE = 'macos-phone-blackhole-v1';
const CALL_AUDIO_PROFILE = 'blackhole-dual-development-v1';
const PREPARE_ARGUMENT = '--prepare-for-electron-dev';
const PREPARED_PROFILE_KEY = 'CORTEX_LOCAL_CONCIERGE_DEV_PREPARED_PROFILE';
const BLACKHOLE_GUARD_ENV = 'CORTEX_LOCAL_CONCIERGE_BLACKHOLE_USAGE_GUARD';
const MAX_PREPARE_OUTPUT_BYTES = 4 * 1024;
const MAX_LOCAL_CONFIG_BYTES = 64 * 1024;

const FROZEN_LAUNCH_ENVIRONMENT = Object.freeze({
  CORTEX_LOCAL_CONCIERGE_ENABLED: '1',
  CORTEX_LOCAL_CONCIERGE_UI: '1',
  CORTEX_LOCAL_CONCIERGE_MCP: '1',
  CORTEX_LOCAL_CONCIERGE_DIRECT_CALL: '1',
  CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL: '1',
  CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF: '1',
  CORTEX_LOCAL_CONCIERGE_DEV_ASSISTED_HANDOFF: '1',
  CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL: '1',
  CORTEX_LOCAL_CONCIERGE_PHONE_AUTOMATION: '1',
  CORTEX_LOCAL_CONCIERGE_DEV_PHONE_AUTOMATION: '1',
  CORTEX_LOCAL_CONCIERGE_DEV_PHONE_DIAL_STRATEGY: 'keypad',
  CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME: '1',
  CORTEX_LOCAL_CONCIERGE_DEV_SPEECH_IMPLIES_CONNECTION: '1',
  CORTEX_LOCAL_CONCIERGE_DEV_PRESS_ONLY_DIAL: '1',
  CORTEX_LOCAL_CONCIERGE_DEV_QUIT_FACETIME_TO_END: '1',
  CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO: '1',
  CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE: CALL_AUDIO_PROFILE,
});

class LocalConciergeDevLaunchPresetError extends Error {
  constructor(message, exitCode = 64) {
    super(message);
    this.name = 'LocalConciergeDevLaunchPresetError';
    this.exitCode = exitCode;
  }
}

function presetError(message, exitCode) {
  throw new LocalConciergeDevLaunchPresetError(message, exitCode);
}

function resolveLocalConciergeDevLaunchPreset({
  environment = process.env,
  platform = process.platform,
  nodeEnv = process.env.NODE_ENV,
} = {}) {
  if (!environment || typeof environment !== 'object') {
    throw new TypeError('The Local Concierge launch environment is invalid.');
  }

  const requested = environment[LAUNCH_PROFILE_ENV];
  if (requested === undefined || requested === '') return null;
  if (requested !== LAUNCH_PROFILE_VALUE) {
    presetError(
      `${LAUNCH_PROFILE_ENV} must be exactly ${LAUNCH_PROFILE_VALUE}.`,
    );
  }
  if (platform !== 'darwin') {
    presetError('The Local Concierge one-command development preset is macOS-only.');
  }
  if (typeof nodeEnv === 'string' && nodeEnv.toLowerCase() === 'production') {
    presetError('The Local Concierge one-command development preset refuses NODE_ENV=production.');
  }

  return Object.freeze({
    name: LAUNCH_PROFILE_VALUE,
    callAudioProfile: CALL_AUDIO_PROFILE,
    environment: FROZEN_LAUNCH_ENVIRONMENT,
  });
}

function parseCheckoutLocalLaunchProfile(source) {
  if (typeof source !== 'string' || Buffer.byteLength(source, 'utf8') > MAX_LOCAL_CONFIG_BYTES) {
    presetError('The checkout-local Local Concierge launch configuration is invalid.');
  }

  const matches = [];
  const assignment = new RegExp(`^\\s*(?:export\\s+)?${LAUNCH_PROFILE_ENV}\\s*=\\s*(.*?)\\s*$`);
  for (const line of source.split(/\r?\n/)) {
    const match = line.match(assignment);
    if (!match) continue;
    let value = match[1];
    if ((value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    if (/[\u0000-\u001f\u007f]/.test(value)) {
      presetError('The checkout-local Local Concierge launch configuration is invalid.');
    }
    matches.push(value);
  }
  if (matches.length > 1) {
    presetError(`Duplicate ${LAUNCH_PROFILE_ENV} entries are not allowed.`);
  }
  return matches[0];
}

function readCheckoutLocalLaunchProfile({ filePath, fs = fsDefault } = {}) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)
    || !fs || typeof fs.existsSync !== 'function' || typeof fs.readFileSync !== 'function') {
    throw new TypeError('The checkout-local Local Concierge configuration dependencies are invalid.');
  }
  if (!fs.existsSync(filePath)) return undefined;
  let source;
  try {
    source = fs.readFileSync(filePath, 'utf8');
  } catch {
    presetError('The checkout-local Local Concierge launch configuration could not be read.');
  }
  return parseCheckoutLocalLaunchProfile(source);
}

function applyCheckoutLocalLaunchProfile({ environment = process.env, localProfile } = {}) {
  if (!environment || typeof environment !== 'object') {
    throw new TypeError('The Local Concierge launch environment is invalid.');
  }
  // A shell setting—including an explicit empty value—always wins. The local
  // file is a convenience selector, not a generic dotenv loader.
  if (environment[LAUNCH_PROFILE_ENV] !== undefined || localProfile === undefined) {
    return environment;
  }
  return Object.freeze({
    ...environment,
    [LAUNCH_PROFILE_ENV]: localProfile,
  });
}

function parsePreparedLaunchOutput(stdout) {
  if (typeof stdout !== 'string'
    || Buffer.byteLength(stdout, 'utf8') > MAX_PREPARE_OUTPUT_BYTES
    || /[\u0000\r]/.test(stdout)) {
    presetError('The Local Concierge development preflight returned invalid output.', 69);
  }

  const trimmed = stdout.endsWith('\n') ? stdout.slice(0, -1) : stdout;
  const values = new Map();
  for (const line of trimmed.split('\n')) {
    const separator = line.indexOf('=');
    if (separator <= 0 || separator === line.length - 1) {
      presetError('The Local Concierge development preflight returned invalid output.', 69);
    }
    const key = line.slice(0, separator);
    const value = line.slice(separator + 1);
    if ((key !== PREPARED_PROFILE_KEY && key !== BLACKHOLE_GUARD_ENV)
      || values.has(key)
      || /[\u0000-\u001f\u007f]/.test(value)) {
      presetError('The Local Concierge development preflight returned invalid output.', 69);
    }
    values.set(key, value);
  }

  if (values.size !== 2 || values.get(PREPARED_PROFILE_KEY) !== CALL_AUDIO_PROFILE) {
    presetError('The Local Concierge development preflight did not prepare the frozen BlackHole profile.', 69);
  }

  return Object.freeze({
    guardPath: values.get(BLACKHOLE_GUARD_ENV),
  });
}

function expectedGuardPath(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) {
    throw new TypeError('The Local Concierge development root must be absolute.');
  }
  return path.join(
    path.resolve(root),
    '.cortex-run',
    'local-concierge-native',
    'cortex-blackhole-usage-guard',
  );
}

function validatePreparedGuardPath({ root, guardPath, fs = fsDefault }) {
  const expected = expectedGuardPath(root);
  if (typeof guardPath !== 'string' || path.resolve(guardPath) !== expected) {
    presetError('The Local Concierge development preflight returned an unexpected BlackHole guard path.', 69);
  }

  let stat;
  try {
    stat = fs.lstatSync(expected);
  } catch {
    presetError('The Local Concierge development BlackHole guard is unavailable.', 69);
  }
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o111) === 0) {
    presetError('The Local Concierge development BlackHole guard is invalid.', 69);
  }
  return expected;
}

function sanitizePreflightFailure(stderr) {
  const value = typeof stderr === 'string' ? stderr : String(stderr || '');
  const normalized = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return normalized.slice(0, 512);
}

function prepareLocalConciergeDevLaunchPreset({
  preset,
  root,
  environment = process.env,
  launcherPid = process.pid,
  fs = fsDefault,
  run = spawnSyncDefault,
} = {}) {
  if (!preset) return Object.freeze({});
  if (!preset.environment || preset.callAudioProfile !== CALL_AUDIO_PROFILE
    || typeof root !== 'string' || !path.isAbsolute(root)
    || !environment || typeof environment !== 'object'
    || !Number.isSafeInteger(launcherPid) || launcherPid <= 0
    || typeof run !== 'function') {
    throw new TypeError('The Local Concierge development preset dependencies are invalid.');
  }

  const wrapperPath = path.join(root, 'scripts', 'run-local-concierge-macos-dev.sh');
  let result;
  try {
    result = run('/bin/zsh', [wrapperPath, PREPARE_ARGUMENT], {
      cwd: root,
      env: {
        ...environment,
        CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE: CALL_AUDIO_PROFILE,
        CORTEX_LOCAL_CONCIERGE_DEV_LAUNCHER_PID: String(launcherPid),
      },
      encoding: 'utf8',
      maxBuffer: MAX_PREPARE_OUTPUT_BYTES,
    });
  } catch {
    presetError('The Local Concierge development preflight could not start.', 69);
  }

  if (!result || result.error) {
    presetError('The Local Concierge development preflight could not start.', 69);
  }
  if (result.status !== 0 || result.signal) {
    const exitCode = Number.isInteger(result.status) && result.status > 0 && result.status < 256
      ? result.status
      : 69;
    const detail = sanitizePreflightFailure(result.stderr);
    presetError(
      detail
        ? `The Local Concierge development preflight failed: ${detail}`
        : 'The Local Concierge development preflight failed.',
      exitCode,
    );
  }

  const { guardPath } = parsePreparedLaunchOutput(result.stdout);
  const validatedGuardPath = validatePreparedGuardPath({ root, guardPath, fs });
  return Object.freeze({
    ...preset.environment,
    [BLACKHOLE_GUARD_ENV]: validatedGuardPath,
  });
}

module.exports = {
  applyCheckoutLocalLaunchProfile,
  BLACKHOLE_GUARD_ENV,
  CALL_AUDIO_PROFILE,
  FROZEN_LAUNCH_ENVIRONMENT,
  LAUNCH_PROFILE_ENV,
  LAUNCH_PROFILE_VALUE,
  LocalConciergeDevLaunchPresetError,
  expectedGuardPath,
  parseCheckoutLocalLaunchProfile,
  parsePreparedLaunchOutput,
  prepareLocalConciergeDevLaunchPreset,
  readCheckoutLocalLaunchProfile,
  resolveLocalConciergeDevLaunchPreset,
  validatePreparedGuardPath,
};
