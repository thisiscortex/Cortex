'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, execFileSync, spawn } = require('child_process');
const { createIosSimulatorHost: createAndroidEmulatorHost } = require('./ios-simulator-host');
const { buildInstallLaunchAndroid } = require('./android-emulator-build');
const {
  createAndroidEmulatorGrpcTransport,
  reserveLoopbackPort,
  waitForDiscovery,
} = require('./android-emulator-grpc');

const MAX_ATTACHMENTS = 2;
const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_LENGTH = 4_000;
// Keep polling deliberately sparse: full-size PNG capture is CPU-intensive and
// shorter delays reduce throughput by starving the emulator render loop.
const FRAME_INTERVAL_MS = 750;
const IDLE_SHUTDOWN_DELAY_MS = 10 * 60_000;
const OWNED_PROCESS_TERM_ATTEMPTS = 60;
const OWNED_PROCESS_KILL_ATTEMPTS = 20;
const OWNERSHIP_SCHEMA_VERSION = 1;
const MAX_OWNERSHIP_FILE_BYTES = 16 * 1024;
const PROVIDERS = new Set(['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi']);
const BUTTONS = Object.freeze({ home: 'KEYCODE_HOME', back: 'KEYCODE_BACK', recent: 'KEYCODE_APP_SWITCH', power: 'KEYCODE_POWER' });
const KEYS = Object.freeze({
  enter: 'KEYCODE_ENTER',
  backspace: 'KEYCODE_DEL',
  tab: 'KEYCODE_TAB',
  escape: 'KEYCODE_ESCAPE',
  arrowUp: 'KEYCODE_DPAD_UP',
  arrowDown: 'KEYCODE_DPAD_DOWN',
  arrowLeft: 'KEYCODE_DPAD_LEFT',
  arrowRight: 'KEYCODE_DPAD_RIGHT',
  deleteForward: 'KEYCODE_FORWARD_DEL',
});

function coded(message, code, status = 400) {
  return Object.assign(new Error(message), { code, status });
}

function readOwnershipRecords(file) {
  if (!file) return [];
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 2 || stat.size > MAX_OWNERSHIP_FILE_BYTES) return [];
    const body = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (body?.schemaVersion !== OWNERSHIP_SCHEMA_VERSION || !Array.isArray(body.records)) return [];
    return body.records.slice(0, MAX_ATTACHMENTS).filter((record) => (
      Number.isSafeInteger(record?.pid) && record.pid > 0
      && typeof record.marker === 'string' && /^qemu\.cortex\.owner=[0-9a-f-]{36}$/.test(record.marker)
      && typeof record.avd === 'string' && record.avd.length > 0 && record.avd.length <= 120
      && typeof record.serial === 'string' && /^emulator-\d{4,5}$/.test(record.serial)
      && typeof record.startedAt === 'string' && record.startedAt.length <= 64
    ));
  } catch { return []; }
}

function writeOwnershipRecords(file, records) {
  if (!file) return;
  if (!records.length) {
    try { fs.rmSync(file, { force: true }); } catch { /* already gone */ }
    return;
  }
  let temporary = null;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify({ schemaVersion: OWNERSHIP_SCHEMA_VERSION, records: records.slice(0, MAX_ATTACHMENTS) })}\n`, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, file);
    temporary = null;
  } catch { /* Losing recovery state must not block explicit emulator use. */ }
  finally { if (temporary) try { fs.rmSync(temporary, { force: true }); } catch { /* best effort */ } }
}

function commandLineFor(pid, platform = process.platform) {
  try {
    if (platform === 'win32') {
      return execFileSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
      ], { encoding: 'utf8', timeout: 5_000, windowsHide: true }).trim() || null;
    }
    return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 5_000 }).trim() || null;
  } catch { return null; }
}

function terminateProcessGroup(pid, signal = 'SIGTERM', platform = process.platform) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) return;
  if (platform === 'win32') {
    try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* already stopped */ }
    return;
  }
  try { process.kill(-pid, signal); } catch {
    try { process.kill(pid, signal); } catch { /* already stopped */ }
  }
}

function matchesOwnershipRecord(commandLine, record) {
  if (!commandLine) return false;
  const port = record.serial.slice('emulator-'.length);
  return commandLine.includes(record.marker)
    && commandLine.includes(`@${record.avd}`)
    && commandLine.includes('-no-window')
    && commandLine.includes('-no-audio')
    && commandLine.includes(`-port ${port}`);
}

function boundedOwner(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 512 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw coded('Invalid Android emulator session owner.', 'ANDROID_EMULATOR_INVALID_OWNER');
  }
  const draft = /^draft:([a-z]+)$/.exec(value);
  if (draft && PROVIDERS.has(draft[1])) return value;
  const session = /^session:([a-z]+):([^:]+)$/.exec(value);
  if (session && PROVIDERS.has(session[1])) {
    try {
      const decoded = decodeURIComponent(session[2]);
      if (decoded && decoded.length <= 512 && encodeURIComponent(decoded) === session[2]) return value;
    } catch { /* fall through */ }
  }
  throw coded('Invalid Android emulator session owner.', 'ANDROID_EMULATOR_INVALID_OWNER');
}

function boundedAvd(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 120 || !/^[A-Za-z0-9._ -]+$/.test(value)) {
    throw coded('Invalid Android virtual device.', 'ANDROID_EMULATOR_INVALID_AVD');
  }
  return value;
}

function boundedSerial(value) {
  if (typeof value !== 'string' || !/^emulator-\d{4,5}$/.test(value)) {
    throw coded('Invalid Android emulator serial.', 'ANDROID_EMULATOR_INVALID_SERIAL');
  }
  return value;
}

function executableFile(candidate, platform) {
  try {
    const resolved = fs.realpathSync.native(candidate);
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return null;
    if (platform !== 'win32' && (stat.mode & 0o111) === 0) return null;
    return resolved;
  } catch {
    return null;
  }
}

function resolveAndroidSdk({ platform = process.platform, arch = process.arch, env = process.env, home = os.homedir() } = {}) {
  const supportedHost = platform === 'darwin' || (platform === 'win32' && arch === 'x64');
  if (!supportedHost) {
    return Object.freeze({
      supported: false,
      reason: platform === 'win32' && arch === 'arm64'
        ? 'Android Emulator is not supported on Windows ARM64.'
        : 'Android Emulator is available only on macOS and Windows x64.',
      root: null, adb: null, emulator: null,
    });
  }
  const candidates = [
    env.ANDROID_SDK_ROOT,
    env.ANDROID_HOME,
    platform === 'darwin' ? path.join(home, 'Library', 'Android', 'sdk') : null,
    platform === 'win32' && env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Android', 'Sdk') : null,
  ].filter(Boolean);
  for (const candidate of [...new Set(candidates)]) {
    let root;
    try { root = fs.realpathSync.native(candidate); } catch { continue; }
    const suffix = platform === 'win32' ? '.exe' : '';
    const adb = executableFile(path.join(root, 'platform-tools', `adb${suffix}`), platform);
    const emulator = executableFile(path.join(root, 'emulator', `emulator${suffix}`), platform);
    if (adb && emulator) return Object.freeze({ supported: true, reason: null, root, adb, emulator });
  }
  return Object.freeze({
    supported: false,
    reason: 'Install Android SDK Platform-Tools and Android Emulator, then create an AVD.',
    root: null, adb: null, emulator: null,
  });
}

function parseAvdList(raw) {
  return [...new Set(String(raw || '').split(/\r?\n/).map((line) => line.trim()).filter((line) => {
    try { return boundedAvd(line) === line; } catch { return false; }
  }))].slice(0, 64).sort((a, b) => a.localeCompare(b));
}

function parseAdbDevices(raw) {
  const result = [];
  for (const line of String(raw || '').split(/\r?\n/).slice(1, 80)) {
    const match = /^(emulator-\d{4,5})\s+(device|offline|unauthorized)\b/.exec(line.trim());
    if (match) result.push({ serial: match[1], state: match[2] });
  }
  return result;
}

function parsePointSize(raw) {
  const matches = [...String(raw || '').matchAll(/(?:Physical|Override) size:\s*(\d+)x(\d+)/gi)];
  const match = matches.at(-1);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 && width <= 8192 && height <= 8192 ? { width, height } : null;
}

function decodeXml(value) {
  return String(value || '').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').slice(0, 256);
}

function normalizeUiAutomatorXml(raw, generation) {
  const output = [];
  const tags = String(raw || '').match(/<node\b[^>]*>/g) || [];
  for (const tag of tags.slice(0, 250)) {
    const attrs = {};
    for (const match of tag.matchAll(/([\w-]+)="([^"]*)"/g)) attrs[match[1]] = decodeXml(match[2]);
    const bounds = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(attrs.bounds || '');
    const frame = bounds ? {
      x: Number(bounds[1]), y: Number(bounds[2]),
      width: Number(bounds[3]) - Number(bounds[1]), height: Number(bounds[4]) - Number(bounds[2]),
    } : null;
    output.push({
      ref: `a${generation.slice(0, 8)}-${output.length + 1}`,
      role: (attrs.class || '').split('.').pop()?.slice(0, 80) || 'node',
      ...(attrs['resource-id'] ? { identifier: attrs['resource-id'].slice(0, 256) } : {}),
      ...(frame && frame.width >= 0 && frame.height >= 0 ? { frame } : {}),
      enabled: attrs.enabled !== 'false',
      clickable: attrs.clickable === 'true',
      focusable: attrs.focusable === 'true',
    });
  }
  return output;
}

function execTextDefault(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 30_000, ...options }, (error, stdout, stderr) => {
      if (!error) return resolve({ stdout, stderr });
      reject(Object.assign(new Error('The Android emulator command failed.'), { code: error.code || 'ANDROID_EMULATOR_COMMAND_FAILED' }));
    });
  });
}

function execBufferDefault(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { encoding: 'buffer', maxBuffer: MAX_FRAME_BYTES + 1024, timeout: 15_000, ...options }, (error, stdout, stderr) => {
      if (!error) return resolve({ stdout: Buffer.from(stdout), stderr: Buffer.from(stderr || []) });
      reject(Object.assign(new Error('The Android emulator command failed.'), { code: error.code || 'ANDROID_EMULATOR_COMMAND_FAILED' }));
    });
  });
}

function shellQuote(value) {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function androidChildEnvironment(sdk, source, home, platform) {
  const result = {};
  for (const key of ['PATH', 'Path', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP', 'TMPDIR', 'SystemRoot', 'WINDIR', 'LANG', 'LC_ALL', 'ANDROID_AVD_HOME', 'ANDROID_EMULATOR_HOME', 'ANDROID_USER_HOME']) {
    if (typeof source[key] === 'string' && source[key]) result[key] = source[key];
  }
  if (platform === 'darwin' && !result.HOME) result.HOME = home;
  result.ANDROID_SDK_ROOT = sdk.root;
  result.ANDROID_HOME = sdk.root;
  return result;
}

function createAndroidEmulatorController({
  ipcMain,
  getMainWindow,
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  home = os.homedir(),
  sdk = resolveAndroidSdk({ platform, arch, env, home }),
  preferredBridgePort = Number(process.env.ELECTRON_ANDROID_EMULATOR_PORT) || 0,
  bridgeLaunchToken = process.env.ELECTRON_ANDROID_EMULATOR_TOKEN,
  execText = execTextDefault,
  execBuffer = execBufferDefault,
  spawnProcess = spawn,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  buildRunner = buildInstallLaunchAndroid,
  reserveGrpcPort = reserveLoopbackPort,
  waitForGrpcEndpoint = waitForDiscovery,
  createGrpcTransport = createAndroidEmulatorGrpcTransport,
  ownershipFile = null,
  readProcessCommandLine = commandLineFor,
  terminateOwnedProcess = terminateProcessGroup,
} = {}) {
  const attachments = new Map();
  const agentActions = new Map();
  const humanActions = new Set();
  const buildJobs = new Map();
  const ownedProcesses = new Map(readOwnershipRecords(ownershipFile).map((record) => [record.marker, record]));
  let activeOwner = null;
  let frameTimer = null;
  let frameStreamStop = null;
  let frameDelivery = null;
  let disposed = false;
  let disposePromise = null;
  let sequence = 0;
  let host = null;
  const childEnv = sdk.supported ? androidChildEnvironment(sdk, env, home, platform) : {};
  const persistOwnedProcesses = () => writeOwnershipRecords(ownershipFile, [...ownedProcesses.values()]);
  const forgetOwnedProcess = (marker) => {
    if (!marker || !ownedProcesses.delete(marker)) return;
    persistOwnedProcesses();
  };
  const waitForOwnedProcessExit = async (record, attempts) => {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (!matchesOwnershipRecord(readProcessCommandLine(record.pid, platform), record)) return true;
      await pause(100);
    }
    return !matchesOwnershipRecord(readProcessCommandLine(record.pid, platform), record);
  };
  const terminateOwnedRecord = async (record) => {
    if (!matchesOwnershipRecord(readProcessCommandLine(record.pid, platform), record)) {
      forgetOwnedProcess(record.marker);
      return false;
    }
    terminateOwnedProcess(record.pid, 'SIGTERM', platform);
    if (!await waitForOwnedProcessExit(record, OWNED_PROCESS_TERM_ATTEMPTS)) {
      terminateOwnedProcess(record.pid, 'SIGKILL', platform);
      if (!await waitForOwnedProcessExit(record, OWNED_PROCESS_KILL_ATTEMPTS)) {
        throw coded('Cortex could not prove its Android emulator process stopped.', 'ANDROID_EMULATOR_SHUTDOWN_UNPROVEN', 500);
      }
    }
    forgetOwnedProcess(record.marker);
    return true;
  };
  const reapOrphans = async () => {
    let signalled = 0;
    for (const record of [...ownedProcesses.values()]) {
      if (!matchesOwnershipRecord(readProcessCommandLine(record.pid, platform), record)) {
        forgetOwnedProcess(record.marker);
        continue;
      }
      signalled += 1;
      await terminateOwnedRecord(record);
    }
    persistOwnedProcesses();
    return signalled;
  };

  const publicBuildJob = (job) => job ? {
    id: job.id, state: job.state, phase: job.phase, startedAt: job.startedAt,
    finishedAt: job.finishedAt, result: job.result, error: job.error,
  } : null;
  const cancelBuild = (owner) => {
    const job = buildJobs.get(owner);
    if (job?.state === 'running') job.abortController.abort();
  };

  const assertMainSender = (event) => {
    const main = getMainWindow?.();
    if (!main || main.isDestroyed() || event.sender.id !== main.webContents.id) {
      throw coded('The Android Emulator pane is available only in the main Cortex window.', 'ANDROID_EMULATOR_FORBIDDEN', 403);
    }
  };
  const send = (channel, payload) => {
    const main = getMainWindow?.();
    if (!main || main.isDestroyed()) return;
    main.webContents.send(channel, payload);
  };
  const adb = async (args, options = {}) => execText(sdk.adb, args, { env: childEnv, ...options });

  const runningAvds = async () => {
    if (!sdk.supported) return [];
    const devices = parseAdbDevices((await adb(['devices', '-l'])).stdout);
    const running = [];
    for (const device of devices.slice(0, 16)) {
      if (device.state !== 'device') continue;
      try {
        const name = boundedAvd(String((await adb(['-s', device.serial, 'emu', 'avd', 'name'])).stdout).split(/\r?\n/)[0].trim());
        running.push({ name, serial: boundedSerial(device.serial) });
      } catch { /* Ignore non-emulator or stale devices. */ }
    }
    return running;
  };

  const listDevices = async () => {
    if (!sdk.supported) return [];
    const avds = parseAvdList((await execText(sdk.emulator, ['-list-avds'], { timeout: 15_000, env: childEnv })).stdout);
    const running = await runningAvds();
    return avds.map((name) => {
      const active = running.find((entry) => entry.name === name);
      return { id: name, name, runtime: 'Android AVD', state: active ? 'Booted' : 'Shutdown', serial: active?.serial || null };
    });
  };

  const authority = (ownerValue) => {
    let owner;
    try { owner = boundedOwner(ownerValue); } catch { return null; }
    const attachment = attachments.get(owner);
    return attachment && !attachment.detached && !attachment.suspended
      ? { owner, generation: attachment.generation, device: attachment.device }
      : null;
  };
  const publicAttachment = (attachment) => attachment && !attachment.detached ? {
    device: attachment.device,
    bootedByCortex: attachment.bootedByCortex,
    pointSize: attachment.pointSize,
    interactive: true,
    keyboard: true,
    frameTransport: attachment.grpcTransport ? 'grpc' : 'adb',
    unicodeKeyboard: Boolean(attachment.grpcTransport),
    streaming: activeOwner === attachment.owner && Boolean(frameTimer || frameStreamStop),
    agentAction: agentActions.get(attachment.owner) || null,
    buildJob: publicBuildJob(buildJobs.get(attachment.owner)),
  } : null;
  const status = (owner) => ({
    available: sdk.supported,
    reason: sdk.reason,
    interactiveHelper: sdk.supported,
    attachment: publicAttachment(attachments.get(boundedOwner(owner))),
  });

  const stopFrames = () => {
    if (frameTimer) clearTimer(frameTimer);
    frameTimer = null;
    if (frameStreamStop) frameStreamStop();
    frameStreamStop = null;
    frameDelivery = null;
  };
  const deliverFrame = (payload) => {
    if (!frameDelivery || frameDelivery.owner !== payload.owner || activeOwner !== payload.owner) return;
    if (frameDelivery.inFlight !== null) {
      frameDelivery.pending = payload;
      return;
    }
    frameDelivery.inFlight = payload.sequence;
    send('android-emulator:frame', payload);
  };
  const acknowledgeFrame = (input) => {
    let owner;
    try { owner = boundedOwner(input?.owner); } catch { return; }
    if (!Number.isSafeInteger(input?.sequence) || input.sequence < 1
      || !frameDelivery || frameDelivery.owner !== owner || frameDelivery.inFlight !== input.sequence) return;
    frameDelivery.inFlight = null;
    const pending = frameDelivery.pending;
    frameDelivery.pending = null;
    if (pending) deliverFrame(pending);
  };
  const capturePng = async (serial) => {
    const { stdout } = await execBuffer(sdk.adb, ['-s', boundedSerial(serial), 'exec-out', 'screencap', '-p'], { env: childEnv });
    if (!Buffer.isBuffer(stdout) || stdout.length < 8 || stdout.length > MAX_FRAME_BYTES
      || !stdout.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      throw coded('The Android emulator screenshot is invalid.', 'ANDROID_EMULATOR_FRAME_INVALID', 502);
    }
    return stdout;
  };
  const scheduleFrame = (owner, serial, delay = 0) => {
    if (disposed || activeOwner !== owner) return;
    frameTimer = setTimer(async () => {
      frameTimer = null;
      try {
        const bytes = await capturePng(serial);
        if (activeOwner === owner) deliverFrame({ owner, sequence: ++sequence, encoding: 'png', mimeType: 'image/png', bytes });
      } catch {
        if (activeOwner === owner) send('android-emulator:error', { owner, message: 'Could not capture the Android emulator.' });
      }
      scheduleFrame(owner, serial, FRAME_INTERVAL_MS);
    }, delay);
  };
  const streamSize = (pointSize) => {
    if (!pointSize) return { width: 540, height: 1200 };
    const scale = Math.min(1, 540 / pointSize.width, 1200 / pointSize.height);
    return {
      width: Math.max(1, Math.floor(pointSize.width * scale)),
      height: Math.max(1, Math.floor(pointSize.height * scale)),
    };
  };
  const startFrames = (owner, attachment) => {
    frameDelivery = { owner, inFlight: null, pending: null };
    if (!attachment.grpcTransport) {
      scheduleFrame(owner, attachment.device.serial, 0);
      return;
    }
    const size = streamSize(attachment.pointSize);
    frameStreamStop = attachment.grpcTransport.streamScreenshots({
      ...size,
      onFrame: (frame) => {
        if (activeOwner !== owner || attachment.grpcTransport === null) return;
        deliverFrame({ owner, sequence: ++sequence, sourceSequence: frame.seq, encoding: 'png', mimeType: 'image/png', bytes: frame.bytes });
      },
      onError: () => {
        if (activeOwner !== owner || !attachment.grpcTransport) return;
        const failed = attachment.grpcTransport;
        attachment.grpcTransport = null;
        try { failed.close(); } catch { /* best effort */ }
        if (frameStreamStop) frameStreamStop();
        frameStreamStop = null;
        send('android-emulator:changed', { owner, status: status(owner) });
        scheduleFrame(owner, attachment.device.serial, 0);
      },
    });
  };
  const cancelIdleShutdown = (attachment) => {
    if (!attachment?.shutdownTimer) return;
    clearTimer(attachment.shutdownTimer);
    attachment.shutdownTimer = null;
  };
  const scheduleIdleShutdown = (attachment) => {
    if (!attachment || attachment.shutdownTimer || disposed) return;
    const timer = setTimer(() => {
      if (attachment.shutdownTimer !== timer || attachments.get(attachment.owner) !== attachment) return;
      attachment.shutdownTimer = null;
      void release(attachment.owner).catch((error) => {
        scheduleIdleShutdown(attachment);
        send('android-emulator:error', {
          owner: attachment.owner,
          message: error instanceof Error ? error.message : 'Could not stop the idle Android emulator.',
        });
      });
    }, IDLE_SHUTDOWN_DELAY_MS);
    attachment.shutdownTimer = timer;
    timer?.unref?.();
  };
  const activate = async (ownerValue) => {
    const owner = boundedOwner(ownerValue);
    stopFrames();
    activeOwner = owner;
    const attachment = attachments.get(owner);
    if (attachment && !attachment.detached) {
      attachment.suspended = false;
      cancelIdleShutdown(attachment);
      startFrames(owner, attachment);
    }
    return status(owner);
  };
  const deactivate = (ownerValue, idle = true) => {
    const owner = boundedOwner(ownerValue);
    if (activeOwner === owner) { stopFrames(); activeOwner = null; }
    if (idle) scheduleIdleShutdown(attachments.get(owner));
    return status(owner);
  };

  const waitForBoot = async (serial) => {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      try {
        const state = String((await adb(['-s', serial, 'get-state'], { timeout: 5_000 })).stdout).trim();
        const completed = String((await adb(['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { timeout: 5_000 })).stdout).trim();
        if (state === 'device' && completed === '1') return;
      } catch { /* Retry bounded startup. */ }
      await pause(1_000);
    }
    throw coded('Android Emulator did not finish booting.', 'ANDROID_EMULATOR_BOOT_TIMEOUT', 504);
  };
  const pickPort = (running) => {
    const used = new Set(running.map((entry) => Number(entry.serial.split('-')[1])));
    for (let port = 5554; port <= 5682; port += 2) if (!used.has(port)) return port;
    throw coded('No Android Emulator console port is available.', 'ANDROID_EMULATOR_PORTS_BUSY', 409);
  };
  const readPointSize = async (serial) => {
    try { return parsePointSize((await adb(['-s', serial, 'shell', 'wm', 'size'], { timeout: 5_000 })).stdout); } catch { return null; }
  };

  const attach = async (ownerValue, avdValue) => {
    if (!sdk.supported) throw coded(sdk.reason || 'Android Emulator is unavailable.', 'ANDROID_EMULATOR_UNSUPPORTED', 409);
    const owner = boundedOwner(ownerValue);
    const avd = boundedAvd(avdValue);
    const inventory = await listDevices();
    const device = inventory.find((entry) => entry.id === avd);
    if (!device) throw coded('That Android virtual device is no longer available.', 'ANDROID_EMULATOR_AVD_MISSING', 409);
    const claimed = [...attachments.values()].find((entry) => entry.owner !== owner && entry.device.id === avd);
    if (claimed) throw coded('That Android virtual device belongs to another Cortex session.', 'ANDROID_EMULATOR_DEVICE_BUSY', 409);
    if (!attachments.has(owner) && attachments.size >= MAX_ATTACHMENTS) {
      throw coded(`Cortex can keep at most ${MAX_ATTACHMENTS} Android emulator attachments.`, 'ANDROID_EMULATOR_LIMIT', 409);
    }
    const previous = attachments.get(owner);
    cancelIdleShutdown(previous);
    if (previous?.device.id !== avd) { cancelBuild(owner); await release(owner); }
    let serial = device.serial || (previous?.device.id === avd ? previous.device.serial : null);
    let child = previous?.device.id === avd ? previous.child : null;
    let bootedByCortex = previous?.device.id === avd ? previous.bootedByCortex : false;
    let grpcTransport = previous?.device.id === avd ? previous.grpcTransport : null;
    if (!serial) {
      const port = pickPort(await runningAvds());
      const grpcPort = await reserveGrpcPort().catch(() => null);
      serial = `emulator-${port}`;
      const ownershipMarker = `qemu.cortex.owner=${crypto.randomUUID()}`;
      const emulatorArgs = [`@${avd}`, '-no-window', '-no-audio', '-no-boot-anim', '-port', String(port), '-prop', ownershipMarker];
      if (grpcPort) emulatorArgs.push('-grpc', String(grpcPort), '-grpc-use-token');
      child = spawnProcess(sdk.emulator, emulatorArgs, {
        stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, detached: platform !== 'win32',
        env: childEnv,
      });
      child.stderr?.on('data', () => { /* Drain without exposing SDK/device paths. */ });
      if (Number.isSafeInteger(child.pid) && child.pid > 0) {
        const record = { pid: child.pid, marker: ownershipMarker, avd, serial, startedAt: new Date().toISOString() };
        ownedProcesses.set(ownershipMarker, record);
        persistOwnedProcesses();
        child.once?.('exit', () => forgetOwnedProcess(ownershipMarker));
      }
      bootedByCortex = true;
      await waitForBoot(serial).catch((error) => { try { child.kill('SIGTERM'); } catch { /* best effort */ } throw error; });
      if (grpcPort && Number.isSafeInteger(child.pid)) {
        try {
          const endpoint = await waitForGrpcEndpoint({ pid: child.pid, expectedPort: grpcPort, platform, env: childEnv, home, pause });
          grpcTransport = createGrpcTransport(endpoint);
        } catch { grpcTransport = null; }
      }
    }
    const attachment = {
      owner,
      device: { id: avd, name: avd, runtime: 'Android AVD', state: 'Booted', serial },
      bootedByCortex,
      child,
      grpcTransport,
      pointSize: await readPointSize(serial),
      generation: crypto.randomUUID(),
      shutdownTimer: null,
      detached: false,
      suspended: false,
    };
    host?.revokeOwner(owner);
    attachments.set(owner, attachment);
    await activate(owner);
    send('android-emulator:changed', { owner, status: status(owner) });
    return status(owner);
  };

  const stopOwned = async (attachment, allowExternal = false) => {
    if (attachment.bootedByCortex || allowExternal) {
      await adb(['-s', attachment.device.serial, 'emu', 'kill'], { timeout: 15_000 }).catch(() => undefined);
      const record = Number.isSafeInteger(attachment.child?.pid)
        ? [...ownedProcesses.values()].find((candidate) => candidate.pid === attachment.child.pid && candidate.serial === attachment.device.serial)
        : null;
      if (attachment.bootedByCortex && record) await terminateOwnedRecord(record);
      else try { if (attachment.child && !attachment.child.killed) attachment.child.kill('SIGTERM'); } catch { /* best effort */ }
    }
    try { attachment.grpcTransport?.close(); } catch { /* best effort */ }
    attachment.grpcTransport = null;
  };
  async function release(ownerValue, allowExternal = false) {
    const owner = boundedOwner(ownerValue);
    const attachment = attachments.get(owner);
    if (!attachment) return status(owner);
    cancelBuild(owner);
    cancelIdleShutdown(attachment);
    if (activeOwner === owner) deactivate(owner, false);
    host?.revokeOwner(owner);
    await stopOwned(attachment, allowExternal);
    attachments.delete(owner);
    const next = status(owner);
    send('android-emulator:changed', { owner, status: next });
    return next;
  }
  const detach = (ownerValue) => {
    const owner = boundedOwner(ownerValue);
    const attachment = attachments.get(owner);
    if (!attachment) return status(owner);
    cancelBuild(owner);
    deactivate(owner, false);
    attachment.detached = true;
    host?.revokeOwner(owner);
    scheduleIdleShutdown(attachment);
    const next = status(owner);
    send('android-emulator:changed', { owner, status: next });
    return next;
  };
  const suspend = (ownerValue) => {
    const owner = boundedOwner(ownerValue);
    const attachment = attachments.get(owner);
    if (!attachment || attachment.detached) return status(owner);
    cancelBuild(owner);
    deactivate(owner, false);
    attachment.suspended = true;
    attachment.generation = crypto.randomUUID();
    host?.revokeOwner(owner);
    scheduleIdleShutdown(attachment);
    const next = status(owner);
    send('android-emulator:changed', { owner, status: next });
    return next;
  };
  const adopt = async (fromValue, toValue) => {
    const from = boundedOwner(fromValue);
    const to = boundedOwner(toValue);
    if (!from.startsWith('draft:') || !to.startsWith('session:')) throw coded('Invalid Android emulator adoption.', 'ANDROID_EMULATOR_INVALID_ADOPTION');
    const attachment = attachments.get(from);
    if (!attachment) return status(to);
    if (attachments.has(to)) throw coded('The target session already has an Android emulator.', 'ANDROID_EMULATOR_ADOPTION_BUSY', 409);
    const wasActive = activeOwner === from;
    if (wasActive) deactivate(from, false);
    attachments.delete(from);
    host?.revokeOwner(from);
    attachment.owner = to;
    attachment.generation = crypto.randomUUID();
    attachments.set(to, attachment);
    if (wasActive) await activate(to);
    return status(to);
  };

  const attachmentFor = (ownerValue) => {
    const owner = boundedOwner(ownerValue);
    const attachment = attachments.get(owner);
    if (!attachment || attachment.detached || attachment.suspended) throw coded('Attach an Android emulator first.', 'ANDROID_EMULATOR_NOT_ATTACHED', 409);
    return attachment;
  };
  const coordinate = (value, max) => {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0 || !max || number > max) throw coded('Android emulator coordinate is outside the screen.', 'ANDROID_EMULATOR_INVALID_COORDINATE');
    return String(Math.round(number));
  };
  const tap = async (input) => {
    const attachment = attachmentFor(input.owner);
    await adb(['-s', attachment.device.serial, 'shell', 'input', 'tap', coordinate(input.x, attachment.pointSize?.width), coordinate(input.y, attachment.pointSize?.height)]);
    return true;
  };
  const swipe = async (input) => {
    const attachment = attachmentFor(input.owner);
    await adb(['-s', attachment.device.serial, 'shell', 'input', 'swipe',
      coordinate(input.startX, attachment.pointSize?.width), coordinate(input.startY, attachment.pointSize?.height),
      coordinate(input.endX, attachment.pointSize?.width), coordinate(input.endY, attachment.pointSize?.height), '250']);
    return true;
  };
  const typeText = async (input) => {
    const attachment = attachmentFor(input.owner);
    if (typeof input.text !== 'string' || input.text.length < 1 || input.text.length > MAX_TEXT_LENGTH) {
      throw coded('Android emulator typing supports 1–4,000 characters.', 'ANDROID_EMULATOR_INVALID_TEXT');
    }
    if (attachment.grpcTransport && /[^\x09\x0a\x0d\x20-\x7e]/.test(input.text)) {
      try {
        await attachment.grpcTransport.setClipboard(input.text);
        await adb(['-s', attachment.device.serial, 'shell', 'input', 'keycombination', '113', '50'])
          .catch(() => adb(['-s', attachment.device.serial, 'shell', 'input', 'keyevent', 'KEYCODE_PASTE']));
        return true;
      } catch {
        throw coded('Could not type Unicode into the Android emulator.', 'ANDROID_EMULATOR_UNICODE_INPUT_FAILED', 502);
      }
    }
    if (/[^\x09\x0a\x0d\x20-\x7e]/.test(input.text)) {
      throw coded('Exact Unicode typing requires a Cortex-started Android emulator.', 'ANDROID_EMULATOR_UNICODE_REQUIRES_GRPC', 409);
    }
    await new Promise((resolve, reject) => {
      const child = spawnProcess(sdk.adb, ['-s', attachment.device.serial, 'shell'], { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true, env: childEnv });
      const timer = setTimer(() => { try { child.kill('SIGTERM'); } catch { /* best effort */ } reject(coded('Android emulator typing timed out.', 'ANDROID_EMULATOR_INPUT_TIMEOUT', 504)); }, 15_000);
      child.stderr?.on('data', () => {});
      child.once('error', () => { clearTimer(timer); reject(coded('Android emulator typing failed.', 'ANDROID_EMULATOR_INPUT_FAILED', 502)); });
      child.once('exit', (code) => { clearTimer(timer); code === 0 ? resolve() : reject(coded('Android emulator typing failed.', 'ANDROID_EMULATOR_INPUT_FAILED', 502)); });
      child.stdin.end(`input text ${shellQuote(input.text)}\nexit\n`);
    });
    return true;
  };
  const pressButton = async (input) => {
    const attachment = attachmentFor(input.owner);
    const key = BUTTONS[input.button];
    if (!key) throw coded('Unsupported Android emulator button.', 'ANDROID_EMULATOR_INVALID_BUTTON');
    await adb(['-s', attachment.device.serial, 'shell', 'input', 'keyevent', key]);
    return true;
  };
  const pressKey = async (input) => {
    const attachment = attachmentFor(input.owner);
    const key = KEYS[input.key];
    if (!key) throw coded('Unsupported Android emulator key.', 'ANDROID_EMULATOR_INVALID_KEY');
    await adb(['-s', attachment.device.serial, 'shell', 'input', 'keyevent', key]);
    return true;
  };
  const readAccessibility = async (attachment) => {
    const stdout = (await adb(['-s', attachment.device.serial, 'shell', 'uiautomator', 'dump', '/dev/tty'], { timeout: 15_000 })).stdout;
    return normalizeUiAutomatorXml(stdout, attachment.generation);
  };

  const startBuildJob = (capability, args) => {
    if (capability.mutations !== true || !capability.workspaceRoot) throw coded('Android build/run is unavailable in Plan mode or without a session workspace.', 'android_emulator_build_not_authorized', 403);
    const keys = Object.keys(args);
    if (keys.some((key) => key !== 'project') || (args.project !== undefined && (typeof args.project !== 'string' || args.project.length > 512))) {
      throw coded('Invalid Android build arguments.', 'android_emulator_invalid_action');
    }
    const existing = buildJobs.get(capability.owner);
    if (existing?.state === 'running') return publicBuildJob(existing);
    if (agentActions.has(capability.owner) || humanActions.has(capability.owner)) throw coded('The Android emulator is busy.', 'android_emulator_busy', 409);
    const attachment = attachments.get(capability.owner);
    if (!attachment || attachment.detached || attachment.generation !== capability.generation) throw coded('The Android emulator attachment changed.', 'android_emulator_attachment_changed', 409);
    const abortController = new AbortController();
    const abort = () => abortController.abort();
    capability.signal?.addEventListener('abort', abort, { once: true });
    if (capability.signal?.aborted) abortController.abort();
    const job = { id: crypto.randomUUID(), owner: capability.owner, generation: capability.generation, state: 'running', phase: 'queued', startedAt: Date.now(), finishedAt: null, result: null, error: null, abortController };
    buildJobs.set(capability.owner, job);
    agentActions.set(capability.owner, 'build_run');
    send('android-emulator:agent-activity', { owner: capability.owner, active: true, action: 'build_run' });
    void buildRunner({
      workspaceRoot: capability.workspaceRoot,
      ...(args.project ? { project: args.project } : {}),
      serial: attachment.device.serial,
      sdkRoot: sdk.root,
      adbPath: sdk.adb,
      platform,
      env,
      home,
      exec: execText,
      signal: abortController.signal,
      onPhase: (phase) => { if (job.state === 'running') { job.phase = phase; send('android-emulator:changed', { owner: capability.owner, status: status(capability.owner) }); } },
    }).then((result) => {
      const current = attachments.get(capability.owner);
      if (abortController.signal.aborted || !current || current.detached || current.generation !== job.generation) throw coded('The Android build was stopped.', 'android_emulator_build_cancelled', 409);
      job.state = 'succeeded'; job.phase = 'completed'; job.result = result;
      send('android-emulator:launched', { owner: capability.owner, device: current.device, packageName: result.packageName, activity: result.activity, project: result.project });
    }).catch((error) => {
      job.state = abortController.signal.aborted || error?.code === 'android_emulator_build_cancelled' ? 'cancelled' : 'failed';
      job.phase = job.state;
      job.error = { code: typeof error?.code === 'string' ? error.code : 'android_emulator_build_failed', message: error instanceof Error ? error.message : 'The Android build failed.' };
    }).finally(() => {
      capability.signal?.removeEventListener('abort', abort);
      job.finishedAt = Date.now();
      if (agentActions.get(capability.owner) === 'build_run') agentActions.delete(capability.owner);
      send('android-emulator:agent-activity', { owner: capability.owner, active: false, action: 'build_run' });
      send('android-emulator:changed', { owner: capability.owner, status: status(capability.owner) });
    });
    return publicBuildJob(job);
  };

  const performAgentAction = async (capability, action, args) => {
    const current = authority(capability.owner);
    if (!current || current.generation !== capability.generation) throw coded('The Android emulator attachment changed.', 'android_emulator_attachment_changed', 409);
    const exact = (allowed) => {
      const actual = Object.keys(args).sort();
      const expected = [...allowed].sort();
      if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) throw coded('Invalid Android emulator action.', 'android_emulator_invalid_action');
    };
    if (action === 'build_status') { exact([]); return publicBuildJob(buildJobs.get(capability.owner)); }
    if (action === 'build_start') return startBuildJob(capability, args);
    if (agentActions.has(capability.owner) || humanActions.has(capability.owner)) throw coded('The Android emulator is busy.', 'android_emulator_busy', 409);
    agentActions.set(capability.owner, action);
    send('android-emulator:agent-activity', { owner: capability.owner, active: true, action });
    try {
      if (action === 'status') { exact([]); return publicAttachment(attachments.get(capability.owner)); }
      if (action === 'screenshot') {
        exact([]);
        const attachment = attachments.get(capability.owner);
        let bytes;
        try { bytes = attachment.grpcTransport ? await attachment.grpcTransport.screenshotPng() : await capturePng(current.device.serial); }
        catch { bytes = await capturePng(current.device.serial); }
        return { mimeType: 'image/png', bytes: bytes.length, data: bytes.toString('base64') };
      }
      if (action === 'describe_ui') { exact([]); return { generation: current.generation, elements: await readAccessibility(attachments.get(capability.owner)) }; }
      if (action === 'tap') { exact(['x', 'y']); await tap({ owner: capability.owner, ...args }); return { ok: true }; }
      if (action === 'swipe') { exact(['startX', 'startY', 'endX', 'endY']); await swipe({ owner: capability.owner, ...args }); return { ok: true }; }
      if (action === 'type') { exact(['text']); await typeText({ owner: capability.owner, text: args.text }); return { ok: true }; }
      if (action === 'button') { exact(['button']); await pressButton({ owner: capability.owner, button: args.button }); return { ok: true }; }
      throw coded('Unsupported Android emulator action.', 'android_emulator_invalid_action');
    } finally {
      agentActions.delete(capability.owner);
      send('android-emulator:agent-activity', { owner: capability.owner, active: false, action });
      send('android-emulator:changed', { owner: capability.owner, status: status(capability.owner) });
    }
  };
  const runHuman = async (input, operation) => {
    const owner = boundedOwner(input.owner);
    if (agentActions.has(owner) || humanActions.has(owner)) throw coded('The Android emulator is busy.', 'ANDROID_EMULATOR_BUSY', 409);
    humanActions.add(owner);
    try { return await operation(); } finally { humanActions.delete(owner); }
  };

  host = createAndroidEmulatorHost({
    namespace: 'android_emulator',
    ...(bridgeLaunchToken ? { launchToken: bridgeLaunchToken } : {}),
    preferredPort: preferredBridgePort,
    attachmentAuthority: authority,
    performAction: performAgentAction,
  });
  const register = (channel, handler) => ipcMain?.handle(channel, async (event, input) => { assertMainSender(event); return handler(input || {}); });
  register('android-emulator:status', ({ owner }) => status(owner));
  register('android-emulator:list', async () => ({ available: sdk.supported, reason: sdk.reason, devices: await listDevices() }));
  register('android-emulator:attach', ({ owner, avd }) => attach(owner, avd));
  register('android-emulator:activate', ({ owner }) => activate(owner));
  register('android-emulator:deactivate', ({ owner }) => deactivate(owner));
  register('android-emulator:suspend', ({ owner }) => suspend(owner));
  register('android-emulator:detach', ({ owner }) => detach(owner));
  register('android-emulator:release', ({ owner }) => release(owner));
  register('android-emulator:adopt', ({ from, to }) => adopt(from, to));
  register('android-emulator:shutdown', ({ owner }) => release(owner, true));
  register('android-emulator:tap', (input) => runHuman(input, () => tap(input)));
  register('android-emulator:swipe', (input) => runHuman(input, () => swipe(input)));
  register('android-emulator:type', (input) => runHuman(input, () => typeText(input)));
  register('android-emulator:key', (input) => runHuman(input, () => pressKey(input)));
  register('android-emulator:button', (input) => runHuman(input, () => pressButton(input)));
  ipcMain?.on?.('android-emulator:frame-presented', (event, input) => {
    try { assertMainSender(event); acknowledgeFrame(input); } catch { /* Ignore forged or stale one-way acknowledgements. */ }
  });

  const dispose = () => {
    if (disposed) return Promise.resolve();
    if (disposePromise) return disposePromise;
    stopFrames();
    const owned = [...attachments.values()].filter((entry) => entry.bootedByCortex);
    for (const owner of buildJobs.keys()) cancelBuild(owner);
    for (const attachment of attachments.values()) cancelIdleShutdown(attachment);
    disposePromise = Promise.all([host.stop(), ...owned.map((entry) => stopOwned(entry))])
      .then(() => { attachments.clear(); disposed = true; })
      .finally(() => { disposePromise = null; });
    return disposePromise;
  };
  return {
    status, listDevices, attach, activate, deactivate, suspend, detach, release, adopt,
    tap, swipe, typeText, pressKey, pressButton,
    supported: () => sdk.supported,
    reapOrphans,
    startBridge: () => host.start(), bridgeUrl: () => host.origin(), bridgeLaunchToken: () => host.launchToken(),
    dispose,
  };
}

module.exports = {
  createAndroidEmulatorController,
  matchesOwnershipRecord,
  normalizeUiAutomatorXml,
  parseAdbDevices,
  parseAvdList,
  parsePointSize,
  resolveAndroidSdk,
};
