'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { createIosSimulatorHost } = require('./ios-simulator-host');
const { buildInstallLaunch } = require('./ios-simulator-build');

const MAX_ATTACHMENTS = 4;
const MAX_OWNER_LENGTH = 512;
const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_LENGTH = 4_000;
const FALLBACK_FRAME_INTERVAL_MS = 1_000;
const DETACHED_SHUTDOWN_DELAY_MS = 10 * 60_000;
const XCRUN = '/usr/bin/xcrun';
const XCODE_SELECT = '/usr/bin/xcode-select';
const XCODE_APP_STORE_URL = 'macappstore://apps.apple.com/app/xcode/id497799835';
const PROVIDERS = new Set(['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi']);
const KEYS = Object.freeze({
  enter: 40,
  escape: 41,
  backspace: 42,
  tab: 43,
  deleteForward: 76,
  arrowRight: 79,
  arrowLeft: 80,
  arrowDown: 81,
  arrowUp: 82,
});
const INVALID_TEXT_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;

function boundedOwner(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > MAX_OWNER_LENGTH || /[\u0000-\u001f\u007f]/.test(value)) {
    throw Object.assign(new Error('Invalid simulator session owner.'), { code: 'IOS_SIMULATOR_INVALID_OWNER' });
  }
  const draft = /^draft:([a-z]+)$/.exec(value);
  if (draft && PROVIDERS.has(draft[1])) return value;
  const session = /^session:([a-z]+):([^:]+)$/.exec(value);
  if (session && PROVIDERS.has(session[1])) {
    try {
      const decoded = decodeURIComponent(session[2]);
      if (decoded && decoded.length <= 512 && encodeURIComponent(decoded) === session[2]) return value;
    } catch { /* Invalid percent encoding falls through. */ }
  }
  throw Object.assign(new Error('Invalid simulator session owner.'), { code: 'IOS_SIMULATOR_INVALID_OWNER' });
}

function boundedUdid(value) {
  if (typeof value !== 'string' || !/^[A-F0-9-]{36}$/i.test(value)) {
    throw Object.assign(new Error('Invalid simulator device.'), { code: 'IOS_SIMULATOR_INVALID_DEVICE' });
  }
  return value.toUpperCase();
}

function runtimeLabel(identifier) {
  const match = /^com\.apple\.CoreSimulator\.SimRuntime\.([A-Za-z]+)-(.+)$/.exec(identifier);
  return match ? `${match[1]} ${match[2].replace(/-/g, '.')}` : identifier.slice(0, 80);
}

function parseAvailableDevices(raw) {
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !parsed.devices || typeof parsed.devices !== 'object') {
    throw new Error('CoreSimulator returned an invalid device list.');
  }
  const devices = [];
  for (const [runtime, entries] of Object.entries(parsed.devices)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!entry || entry.isAvailable !== true || typeof entry.udid !== 'string' || typeof entry.name !== 'string') continue;
      devices.push({
        udid: boundedUdid(entry.udid),
        name: entry.name.slice(0, 120),
        runtime: runtimeLabel(runtime),
        state: entry.state === 'Booted' ? 'Booted' : 'Shutdown',
      });
    }
  }
  return devices.sort((a, b) => Number(b.state === 'Booted') - Number(a.state === 'Booted')
    || b.runtime.localeCompare(a.runtime, undefined, { numeric: true })
    || a.name.localeCompare(b.name));
}

function sanitizeSetupDetail(value) {
  return String(value || '').split(os.homedir()).join('~').replace(/\s+/g, ' ').trim().slice(0, 300);
}

function defaultXcodeInstalled() {
  try {
    return fs.readdirSync('/Applications').some((name) => /^Xcode.*\.app$/i.test(name));
  } catch {
    return false;
  }
}

// Maps what `xcode-select`/`simctl` reported to the next step the user must take.
function classifySetupFailure({ developerDir, xcodeInstalled, detail }) {
  const text = String(detail || '').toLowerCase();
  const wrongToolchain = !developerDir || /commandlinetools/i.test(developerDir)
    || /unable to find utility "simctl"|not a developer tool|no developer tools were found/.test(text);
  if (wrongToolchain) return xcodeInstalled ? 'select-xcode' : 'no-xcode';
  if (/license/.test(text)) return 'license';
  if (/first launch|runfirstlaunch|additional required components/.test(text)) return 'first-launch';
  return 'error';
}

function isExecutableFile(candidate) {
  try {
    const resolved = fs.realpathSync(candidate);
    const stat = fs.statSync(resolved);
    return stat.isFile() && (stat.mode & 0o111) !== 0 ? resolved : null;
  } catch {
    return null;
  }
}

function resolveAxeBinary({ env = process.env, resourcesPath = process.resourcesPath, dirname = __dirname, packaged = false } = {}) {
  const candidates = [];
  const packagedCandidate = resourcesPath ? path.join(resourcesPath, 'standalone', 'ios-simulator', 'axe') : null;
  if (packagedCandidate) candidates.push(packagedCandidate);
  if (packaged) return packagedCandidate ? isExecutableFile(packagedCandidate) : null;
  if (env.CORTEX_IOS_SIMULATOR_AXE) candidates.push(env.CORTEX_IOS_SIMULATOR_AXE);
  candidates.push(path.join(dirname, '..', 'node_modules', 'mobilebuildmcp', 'bundled', 'axe'));
  for (const directory of String(env.PATH || '').split(path.delimiter).filter(Boolean)) {
    const launcher = isExecutableFile(path.join(directory, 'mobilebuildmcp'));
    if (launcher) {
      const roots = [
        path.dirname(path.dirname(launcher)),
        path.join(path.dirname(path.dirname(path.dirname(launcher))), 'lib', 'node_modules', 'mobilebuildmcp'),
      ];
      for (const root of roots) {
        try {
          const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
          if (manifest?.name === 'mobilebuildmcp') candidates.push(path.join(root, 'bundled', 'axe'));
        } catch { /* Ignore launchers that are not an installed MobileBuildMCP package. */ }
      }
    }
  }
  for (const candidate of candidates) {
    const executable = candidate ? isExecutableFile(candidate) : null;
    if (executable) return executable;
  }
  return null;
}

function execFilePromise(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      timeout: 30_000,
      ...options,
    }, (error, stdout, stderr) => {
      if (!error) {
        resolve({ stdout, stderr });
        return;
      }
      const message = typeof stderr === 'string' && stderr.trim() ? stderr.trim() : error.message;
      reject(Object.assign(new Error('The iOS Simulator command failed.'), {
        code: error.code || 'IOS_SIMULATOR_COMMAND_FAILED',
        detail: message,
      }));
    });
  });
}

function parsePointSize(raw) {
  try {
    const tree = JSON.parse(raw);
    const frame = Array.isArray(tree) ? tree[0]?.frame : null;
    const width = Number(frame?.width);
    const height = Number(frame?.height);
    if (width > 0 && height > 0 && width <= 4_096 && height <= 4_096) return { width, height };
  } catch { /* AXe output is optional presentation metadata. */ }
  return null;
}

function normalizeAccessibilityTree(raw, generation) {
  let roots;
  try { roots = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(roots)) return [];
  const output = [];
  const queue = [...roots];
  while (queue.length && output.length < 250) {
    const node = queue.shift();
    if (!node || typeof node !== 'object' || Array.isArray(node)) continue;
    if (Array.isArray(node.children)) queue.push(...node.children.slice(0, 100));
    const frame = node.frame;
    const normalizedFrame = frame && [frame.x, frame.y, frame.width, frame.height].every(Number.isFinite)
      ? { x: frame.x, y: frame.y, width: frame.width, height: frame.height }
      : null;
    const label = typeof node.AXLabel === 'string' ? node.AXLabel.trim().slice(0, 256) : '';
    const identifier = typeof node.AXUniqueId === 'string' ? node.AXUniqueId.trim().slice(0, 256) : '';
    const role = typeof node.role_description === 'string'
      ? node.role_description.trim().slice(0, 80)
      : typeof node.type === 'string' ? node.type.trim().slice(0, 80) : '';
    if (!label && !identifier && !role && !normalizedFrame) continue;
    output.push({
      ref: `s${generation.slice(0, 8)}-${output.length + 1}`,
      role,
      ...(label ? { label } : {}),
      ...(identifier ? { identifier } : {}),
      ...(normalizedFrame ? { frame: normalizedFrame } : {}),
      enabled: node.enabled !== false,
    });
  }
  return output;
}

function createIosSimulatorController({
  ipcMain,
  getMainWindow,
  platform = process.platform,
  isPackaged = false,
  axePath = resolveAxeBinary({ packaged: isPackaged }),
  preferredBridgePort = Number(process.env.ELECTRON_IOS_SIMULATOR_PORT) || 0,
  bridgeLaunchToken = process.env.ELECTRON_IOS_SIMULATOR_TOKEN,
  exec = execFilePromise,
  spawnProcess = spawn,
  xcodeInstalled = defaultXcodeInstalled,
  openExternal = (url) => require('electron').shell.openExternal(url),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const attachments = new Map();
  let activeOwner = null;
  let stream = null;
  let fallbackTimer = null;
  let disposed = false;
  let sequence = 0;
  let host = null;
  const humanActions = new Set();
  const agentActions = new Map();
  const buildJobs = new Map();

  const publicBuildJob = (job) => job ? {
    id: job.id,
    state: job.state,
    phase: job.phase,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    result: job.result,
    error: job.error,
  } : null;

  const cancelBuildJob = (owner) => {
    const job = buildJobs.get(owner);
    if (!job || job.state !== 'running') return;
    job.abortController.abort();
  };

  const supported = platform === 'darwin';

  const assertMainSender = (event) => {
    const main = getMainWindow?.();
    if (!main || main.isDestroyed() || event.sender.id !== main.webContents.id) {
      throw Object.assign(new Error('The iOS Simulator pane is only available in the main Cortex window.'), { code: 'IOS_SIMULATOR_FORBIDDEN' });
    }
  };

  const send = (channel, payload) => {
    const main = getMainWindow?.();
    if (!main || main.isDestroyed()) return;
    main.webContents.send(channel, payload);
  };

  const listDevices = async () => {
    if (!supported) return [];
    const { stdout } = await exec(XCRUN, ['simctl', 'list', 'devices', 'available', '--json']);
    return parseAvailableDevices(stdout);
  };

  // Never throws: the pane needs a next step, not a generic failure.
  const inspectSetup = async () => {
    if (!supported) return { devices: [], setup: null };
    try {
      const devices = await listDevices();
      return { devices, setup: devices.length ? null : { state: 'no-runtime', detail: '' } };
    } catch (failure) {
      let developerDir = '';
      try { developerDir = (await exec(XCODE_SELECT, ['-p'], { timeout: 5_000 })).stdout.trim(); } catch { /* No developer directory is selected. */ }
      const detail = sanitizeSetupDetail(failure?.detail || failure?.message);
      const state = classifySetupFailure({ developerDir, xcodeInstalled: xcodeInstalled(), detail });
      console.warn('[ios-simulator] simulator inventory failed:', state, detail);
      return { devices: [], setup: { state, detail } };
    }
  };

  const attachmentAuthority = (ownerValue) => {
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
    interactive: Boolean(axePath && attachment.pointSize),
    keyboard: Boolean(axePath),
    streaming: activeOwner === attachment.owner && Boolean(stream || fallbackTimer),
    agentAction: agentActions.get(attachment.owner) || null,
    buildJob: publicBuildJob(buildJobs.get(attachment.owner)),
  } : null;

  const status = (owner) => ({
    available: supported,
    reason: supported ? null : 'The iOS Simulator is available only on macOS.',
    interactiveHelper: Boolean(axePath),
    attachment: publicAttachment(attachments.get(boundedOwner(owner))),
  });

  const stopStream = () => {
    if (fallbackTimer) {
      clearTimer(fallbackTimer);
      fallbackTimer = null;
    }
    if (stream) {
      stream.stdout?.removeAllListeners();
      stream.stderr?.removeAllListeners();
      stream.removeAllListeners();
      if (!stream.killed) stream.kill('SIGTERM');
      stream = null;
    }
  };

  const emitFrame = (owner, bytes) => {
    if (owner !== activeOwner || !Buffer.isBuffer(bytes) || bytes.length < 4 || bytes.length > MAX_FRAME_BYTES) return;
    sequence += 1;
    send('ios-simulator:frame', { owner, sequence, mimeType: 'image/jpeg', bytes });
  };

  const scheduleFallbackFrame = (owner, udid, delay = 0) => {
    if (owner !== activeOwner || disposed) return;
    fallbackTimer = setTimer(async () => {
      fallbackTimer = null;
      try {
        emitFrame(owner, await captureJpeg(udid));
      } catch {
        send('ios-simulator:error', { owner, message: 'Could not capture the simulator.' });
      }
      scheduleFallbackFrame(owner, udid, FALLBACK_FRAME_INTERVAL_MS);
    }, delay);
  };

  const captureJpeg = async (udid) => {
    const outputPath = path.join(os.tmpdir(), `cortex-ios-simulator-${crypto.randomUUID()}.jpg`);
    try {
      await exec(XCRUN, ['simctl', 'io', udid, 'screenshot', '--type=jpeg', outputPath], { timeout: 10_000 });
      const bytes = fs.readFileSync(outputPath);
      if (bytes.length < 4 || bytes.length > MAX_FRAME_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
        throw Object.assign(new Error('The simulator screenshot is invalid.'), { code: 'IOS_SIMULATOR_FRAME_INVALID' });
      }
      return bytes;
    } finally {
      try { fs.unlinkSync(outputPath); } catch { /* Temporary evidence is best-effort cleanup. */ }
    }
  };

  const startAxeStream = (owner, attachment) => {
    const child = spawnProcess(axePath, [
      'stream-video', '--udid', attachment.device.udid,
      '--format', 'mjpeg', '--fps', '10', '--quality', '72', '--scale', '0.5',
    ], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env } });
    stream = child;
    let pending = Buffer.alloc(0);
    child.stderr.on('data', () => { /* Drain helper diagnostics; raw output never crosses IPC. */ });
    child.stdout.on('data', (chunk) => {
      if (owner !== activeOwner || child !== stream) return;
      pending = Buffer.concat([pending, chunk]);
      while (pending.length > 0) {
        const start = pending.indexOf(Buffer.from([0xff, 0xd8]));
        if (start < 0) {
          pending = pending.length > 1 ? pending.subarray(pending.length - 1) : pending;
          break;
        }
        const end = pending.indexOf(Buffer.from([0xff, 0xd9]), start + 2);
        if (end < 0) {
          pending = pending.subarray(start);
          if (pending.length > MAX_FRAME_BYTES) pending = Buffer.alloc(0);
          break;
        }
        emitFrame(owner, pending.subarray(start, end + 2));
        pending = pending.subarray(end + 2);
      }
    });
    child.once('error', () => {
      if (child !== stream || owner !== activeOwner) return;
      stream = null;
      send('ios-simulator:error', { owner, message: 'The simulator stream could not start.' });
      scheduleFallbackFrame(owner, attachment.device.udid, 0);
    });
    child.once('exit', (code, signal) => {
      if (child !== stream || owner !== activeOwner) return;
      stream = null;
      if (code !== 0 && signal !== 'SIGTERM') {
        send('ios-simulator:error', { owner, message: 'The interactive simulator stream stopped. Falling back to snapshots.' });
      }
      scheduleFallbackFrame(owner, attachment.device.udid, 0);
    });
  };

  const activate = async (ownerValue) => {
    const owner = boundedOwner(ownerValue);
    activeOwner = owner;
    stopStream();
    const attachment = attachments.get(owner);
    if (!attachment || attachment.detached) return status(owner);
    attachment.suspended = false;
    if (attachment.shutdownTimer) {
      clearTimer(attachment.shutdownTimer);
      attachment.shutdownTimer = null;
    }
    if (axePath) startAxeStream(owner, attachment);
    else scheduleFallbackFrame(owner, attachment.device.udid, 0);
    return status(owner);
  };

  const deactivate = (ownerValue) => {
    const owner = boundedOwner(ownerValue);
    if (activeOwner === owner) {
      stopStream();
      activeOwner = null;
    }
    return status(owner);
  };

  const readPointSize = async (udid) => {
    if (!axePath) return null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const { stdout } = await exec(axePath, ['describe-ui', '--udid', udid], { timeout: 10_000 });
        const size = parsePointSize(stdout);
        if (size) return size;
      } catch { /* CoreSimulator automation can lag behind bootstatus briefly. */ }
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
    return null;
  };

  const readAccessibility = async (udid) => {
    if (!axePath) throw Object.assign(new Error('Interactive simulator helper unavailable.'), { status: 409, code: 'ios_simulator_read_only' });
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return (await exec(axePath, ['describe-ui', '--udid', udid], { timeout: 10_000 })).stdout;
      } catch (error) {
        lastError = error;
      }
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
    throw Object.assign(new Error('The simulator accessibility snapshot is unavailable.'), {
      status: 503,
      code: 'ios_simulator_ui_unavailable',
      cause: lastError,
    });
  };

  const attach = async (ownerValue, udidValue) => {
    if (!supported) throw Object.assign(new Error('The iOS Simulator is available only on macOS.'), { code: 'IOS_SIMULATOR_UNSUPPORTED' });
    const owner = boundedOwner(ownerValue);
    const udid = boundedUdid(udidValue);
    const devices = await listDevices();
    const device = devices.find((candidate) => candidate.udid === udid);
    if (!device) throw Object.assign(new Error('That simulator is no longer available.'), { code: 'IOS_SIMULATOR_DEVICE_MISSING' });
    const claimed = [...attachments.values()].find((entry) => entry.owner !== owner && entry.device.udid === udid);
    if (claimed) throw Object.assign(new Error('That simulator is attached to another Cortex session.'), { code: 'IOS_SIMULATOR_DEVICE_BUSY' });
    if (!attachments.has(owner) && attachments.size >= MAX_ATTACHMENTS) {
      throw Object.assign(new Error(`Cortex can keep at most ${MAX_ATTACHMENTS} simulator attachments.`), { code: 'IOS_SIMULATOR_LIMIT' });
    }
    const previous = attachments.get(owner);
    if (previous?.shutdownTimer) clearTimer(previous.shutdownTimer);
    if (previous && previous.device.udid !== udid) {
      cancelBuildJob(owner);
      if (activeOwner === owner) deactivate(owner);
      attachments.delete(owner);
      if (previous.bootedByCortex) {
        await exec(XCRUN, ['simctl', 'shutdown', previous.device.udid], { timeout: 30_000 }).catch(() => undefined);
      }
    }
    const needsBoot = device.state !== 'Booted';
    const bootedByCortex = previous?.device.udid === udid && previous.bootedByCortex
      ? true
      : needsBoot;
    if (needsBoot) {
      try {
        await exec(XCRUN, ['simctl', 'boot', udid], { timeout: 30_000 }).catch((error) => {
          if (!/current state: Booted|Unable to boot device in current state: Booted/i.test(error.detail || '')) throw error;
        });
        await exec(XCRUN, ['simctl', 'bootstatus', udid, '-b'], { timeout: 90_000 });
      } catch (error) {
        // The pane shows only `message`, so carry the redacted reason with it.
        const detail = sanitizeSetupDetail(error?.detail);
        console.warn('[ios-simulator] boot failed:', detail || error?.message);
        throw Object.assign(new Error(detail ? `Could not start this simulator: ${detail}` : 'Could not start this simulator.'), { code: error?.code || 'IOS_SIMULATOR_BOOT_FAILED' });
      }
      device.state = 'Booted';
    }
    const attachment = {
      owner,
      device,
      bootedByCortex,
      generation: crypto.randomUUID(),
      pointSize: await readPointSize(udid),
      shutdownTimer: null,
      detached: false,
      suspended: false,
    };
    host?.revokeOwner(owner);
    attachments.set(owner, attachment);
    await activate(owner);
    send('ios-simulator:changed', { owner, status: status(owner) });
    return status(owner);
  };

  const shutdownAttachment = async (owner, { allowExternal = false } = {}) => {
    const attachment = attachments.get(owner);
    if (!attachment) return status(owner);
    cancelBuildJob(owner);
    if (attachment.shutdownTimer) clearTimer(attachment.shutdownTimer);
    if (activeOwner === owner) deactivate(owner);
    attachments.delete(owner);
    host?.revokeOwner(owner);
    if (attachment.bootedByCortex || allowExternal) {
      await exec(XCRUN, ['simctl', 'shutdown', attachment.device.udid], { timeout: 30_000 }).catch(() => undefined);
    }
    const next = status(owner);
    send('ios-simulator:changed', { owner, status: next });
    return next;
  };

  const detach = (ownerValue) => {
    const owner = boundedOwner(ownerValue);
    const attachment = attachments.get(owner);
    if (!attachment) return status(owner);
    cancelBuildJob(owner);
    deactivate(owner);
    attachment.detached = true;
    host?.revokeOwner(owner);
    if (attachment.bootedByCortex && !attachment.shutdownTimer) {
      attachment.shutdownTimer = setTimer(() => {
        attachment.shutdownTimer = null;
        void shutdownAttachment(owner);
      }, DETACHED_SHUTDOWN_DELAY_MS);
    }
    const next = status(owner);
    send('ios-simulator:changed', { owner, status: next });
    return next;
  };

  const suspend = (ownerValue) => {
    const owner = boundedOwner(ownerValue);
    const attachment = attachments.get(owner);
    if (!attachment || attachment.detached) return status(owner);
    cancelBuildJob(owner);
    deactivate(owner);
    attachment.suspended = true;
    attachment.generation = crypto.randomUUID();
    host?.revokeOwner(owner);
    const next = status(owner);
    send('ios-simulator:changed', { owner, status: next });
    return next;
  };

  const adopt = async (fromValue, toValue) => {
    const from = boundedOwner(fromValue);
    const to = boundedOwner(toValue);
    if (!from.startsWith('draft:') || !to.startsWith('session:')) {
      throw Object.assign(new Error('Invalid simulator adoption.'), { code: 'IOS_SIMULATOR_INVALID_ADOPTION' });
    }
    const attachment = attachments.get(from);
    if (!attachment) return status(to);
    if (attachments.has(to)) throw Object.assign(new Error('The target session already has a simulator.'), { code: 'IOS_SIMULATOR_ADOPTION_BUSY' });
    const wasActive = activeOwner === from;
    if (wasActive) deactivate(from);
    attachments.delete(from);
    host?.revokeOwner(from);
    attachment.owner = to;
    attachment.generation = crypto.randomUUID();
    attachments.set(to, attachment);
    if (wasActive) await activate(to);
    send('ios-simulator:changed', { owner: from, status: status(from) });
    send('ios-simulator:changed', { owner: to, status: status(to) });
    return status(to);
  };

  const requireInteractiveAttachment = (ownerValue) => {
    const owner = boundedOwner(ownerValue);
    const attachment = attachments.get(owner);
    if (!attachment || attachment.detached || attachment.suspended) throw Object.assign(new Error('Attach a simulator first.'), { code: 'IOS_SIMULATOR_NOT_ATTACHED' });
    if (!axePath) {
      throw Object.assign(new Error('Interactive controls require the AXe helper supplied by MobileBuildMCP.'), { code: 'IOS_SIMULATOR_READ_ONLY' });
    }
    return attachment;
  };

  const boundedCoordinate = (value, max) => {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0 || number > max) {
      throw Object.assign(new Error('The simulator coordinate is outside the device screen.'), { code: 'IOS_SIMULATOR_INVALID_COORDINATE' });
    }
    return String(Math.round(number * 100) / 100);
  };

  const runCommandWithStdin = async (command, args, stdin, failureLabel) => {
    await new Promise((resolve, reject) => {
      const child = spawnProcess(command, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env } });
      const timer = setTimer(() => {
        child.kill('SIGTERM');
        reject(new Error(`${failureLabel} timed out.`));
      }, 15_000);
      child.stderr.on('data', () => { /* Drain helper diagnostics; raw output never crosses IPC. */ });
      child.once('error', () => { clearTimer(timer); reject(new Error(`${failureLabel} failed.`)); });
      child.once('exit', (code) => {
        clearTimer(timer);
        if (code === 0) resolve();
        else reject(new Error(`${failureLabel} failed.`));
      });
      child.stdin.end(stdin);
    });
  };

  const runAxe = async (attachment, args, stdin = null) => {
    const argv = [...args, '--udid', attachment.device.udid];
    if (stdin === null) return exec(axePath, argv, { timeout: 15_000 });
    return runCommandWithStdin(axePath, argv, stdin, 'Simulator input');
  };

  const tap = async (input) => {
    const attachment = requireInteractiveAttachment(input?.owner);
    if (!attachment.pointSize) throw Object.assign(new Error('The simulator point frame is unavailable.'), { code: 'IOS_SIMULATOR_POINT_FRAME_UNAVAILABLE' });
    await runAxe(attachment, ['tap', '-x', boundedCoordinate(input.x, attachment.pointSize.width), '-y', boundedCoordinate(input.y, attachment.pointSize.height)]);
    return true;
  };

  const swipe = async (input) => {
    const attachment = requireInteractiveAttachment(input?.owner);
    if (!attachment.pointSize) throw Object.assign(new Error('The simulator point frame is unavailable.'), { code: 'IOS_SIMULATOR_POINT_FRAME_UNAVAILABLE' });
    await runAxe(attachment, [
      'swipe',
      '--start-x', boundedCoordinate(input.startX, attachment.pointSize.width),
      '--start-y', boundedCoordinate(input.startY, attachment.pointSize.height),
      '--end-x', boundedCoordinate(input.endX, attachment.pointSize.width),
      '--end-y', boundedCoordinate(input.endY, attachment.pointSize.height),
      '--duration', '0.25',
    ]);
    return true;
  };

  const typeText = async (input) => {
    const attachment = requireInteractiveAttachment(input?.owner);
    if (typeof input.text !== 'string' || Array.from(input.text).length < 1 || Array.from(input.text).length > MAX_TEXT_LENGTH || INVALID_TEXT_CONTROL.test(input.text)) {
      throw Object.assign(new Error('Simulator typing supports 1–4,000 text characters.'), { code: 'IOS_SIMULATOR_INVALID_TEXT' });
    }
    if (/^[\x09\x0a\x0d\x20-\x7e]+$/.test(input.text)) {
      await runAxe(attachment, ['type', '--stdin'], input.text);
    } else {
      await runCommandWithStdin(XCRUN, ['simctl', 'pbcopy', attachment.device.udid], input.text, 'Simulator pasteboard input');
      await runAxe(attachment, ['key-combo', '--modifiers', '227', '--key', '25']);
    }
    return true;
  };

  const pressKey = async (input) => {
    const attachment = requireInteractiveAttachment(input?.owner);
    const keyCode = KEYS[input?.key];
    if (!Number.isInteger(keyCode)) {
      throw Object.assign(new Error('Unsupported simulator key.'), { code: 'IOS_SIMULATOR_INVALID_KEY' });
    }
    await runAxe(attachment, ['key', String(keyCode)]);
    return true;
  };

  const pressButton = async (input) => {
    const attachment = requireInteractiveAttachment(input?.owner);
    const button = input?.button;
    if (!['home', 'lock', 'side-button'].includes(button)) {
      throw Object.assign(new Error('Unsupported simulator button.'), { code: 'IOS_SIMULATOR_INVALID_BUTTON' });
    }
    await runAxe(attachment, ['button', button]);
    return true;
  };

  const startBuildJob = (capability, args) => {
    if (capability.mutations !== true || !capability.workspaceRoot) {
      throw Object.assign(new Error('Build, install and launch are unavailable in Plan mode or without a session workspace.'), {
        status: 403,
        code: 'ios_simulator_build_not_authorized',
      });
    }
    const keys = Object.keys(args).sort();
    if (keys.some((key) => key !== 'container' && key !== 'scheme')) {
      throw Object.assign(new Error('Invalid simulator build arguments.'), { status: 400, code: 'ios_simulator_invalid_action' });
    }
    const existing = buildJobs.get(capability.owner);
    if (existing?.state === 'running') return publicBuildJob(existing);
    if (humanActions.has(capability.owner) || agentActions.has(capability.owner)) {
      throw Object.assign(new Error('The simulator device is busy.'), { status: 409, code: 'ios_simulator_busy' });
    }
    const attachment = attachments.get(capability.owner);
    if (!attachment || attachment.detached || attachment.generation !== capability.generation) {
      throw Object.assign(new Error('The simulator attachment changed.'), { status: 409, code: 'ios_simulator_attachment_changed' });
    }
    const abortController = new AbortController();
    const abortFromCapability = () => abortController.abort();
    capability.signal?.addEventListener('abort', abortFromCapability, { once: true });
    if (capability.signal?.aborted) abortController.abort();
    const job = {
      id: crypto.randomUUID(),
      owner: capability.owner,
      generation: capability.generation,
      state: 'running',
      phase: 'queued',
      startedAt: Date.now(),
      finishedAt: null,
      result: null,
      error: null,
      abortController,
    };
    buildJobs.set(capability.owner, job);
    agentActions.set(capability.owner, 'build_run');
    send('ios-simulator:agent-activity', { owner: capability.owner, active: true, action: 'build_run' });
    send('ios-simulator:changed', { owner: capability.owner, status: status(capability.owner) });
    void buildInstallLaunch({
      workspaceRoot: capability.workspaceRoot,
      udid: attachment.device.udid,
      ...(args.container === undefined ? {} : { container: args.container }),
      ...(args.scheme === undefined ? {} : { scheme: args.scheme }),
      exec,
      signal: abortController.signal,
      onPhase: (phase) => {
        if (job.state !== 'running') return;
        job.phase = phase;
        send('ios-simulator:changed', { owner: capability.owner, status: status(capability.owner) });
      },
    }).then((result) => {
      const current = attachments.get(capability.owner);
      if (abortController.signal.aborted || !current || current.detached || current.generation !== job.generation) {
        throw Object.assign(new Error('The simulator build was stopped.'), { code: 'ios_simulator_build_cancelled' });
      }
      job.state = 'succeeded';
      job.phase = 'completed';
      job.result = result;
      send('ios-simulator:launched', {
        owner: capability.owner,
        device: current.device,
        bundleId: result.bundleId,
        scheme: result.scheme,
      });
    }).catch((error) => {
      job.state = abortController.signal.aborted || error?.code === 'ios_simulator_build_cancelled' ? 'cancelled' : 'failed';
      job.phase = job.state;
      job.error = {
        code: typeof error?.code === 'string' ? error.code : 'ios_simulator_build_failed',
        message: error instanceof Error ? error.message : 'The simulator build failed.',
      };
    }).finally(() => {
      capability.signal?.removeEventListener('abort', abortFromCapability);
      job.finishedAt = Date.now();
      if (agentActions.get(capability.owner) === 'build_run') agentActions.delete(capability.owner);
      send('ios-simulator:agent-activity', { owner: capability.owner, active: false, action: 'build_run' });
      send('ios-simulator:changed', { owner: capability.owner, status: status(capability.owner) });
    });
    return publicBuildJob(job);
  };

  const performAgentAction = async (capability, action, args) => {
    const authority = attachmentAuthority(capability.owner);
    if (!authority || authority.generation !== capability.generation) {
      throw Object.assign(new Error('The simulator attachment changed.'), { status: 409, code: 'ios_simulator_attachment_changed' });
    }
    const exact = (keys) => {
      const actual = Object.keys(args).sort();
      const expected = [...keys].sort();
      if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
        throw Object.assign(new Error('Invalid simulator action arguments.'), { status: 400, code: 'ios_simulator_invalid_action' });
      }
    };
    if (action === 'build_status') {
      exact([]);
      return publicBuildJob(buildJobs.get(capability.owner));
    }
    if (action === 'build_start') return startBuildJob(capability, args);
    if (humanActions.has(capability.owner) || agentActions.has(capability.owner)) {
      throw Object.assign(new Error('The simulator device is busy.'), { status: 409, code: 'ios_simulator_busy' });
    }
    agentActions.set(capability.owner, action);
    send('ios-simulator:agent-activity', { owner: capability.owner, active: true, action });
    send('ios-simulator:changed', { owner: capability.owner, status: status(capability.owner) });
    try {
      if (action === 'status') {
        exact([]);
        return publicAttachment(attachments.get(capability.owner));
      }
      if (action === 'screenshot') {
        exact([]);
        const bytes = await captureJpeg(authority.device.udid);
        return { mimeType: 'image/jpeg', bytes: bytes.length, data: bytes.toString('base64') };
      }
      if (action === 'describe_ui') {
        exact([]);
        const stdout = await readAccessibility(authority.device.udid);
        return { generation: authority.generation, elements: normalizeAccessibilityTree(stdout, authority.generation) };
      }
      if (action === 'tap') {
        exact(['x', 'y']);
        await tap({ owner: capability.owner, x: args.x, y: args.y });
        return { ok: true };
      }
      if (action === 'swipe') {
        exact(['startX', 'startY', 'endX', 'endY']);
        await swipe({ owner: capability.owner, ...args });
        return { ok: true };
      }
      if (action === 'type') {
        exact(['text']);
        await typeText({ owner: capability.owner, text: args.text });
        return { ok: true };
      }
      if (action === 'button') {
        exact(['button']);
        await pressButton({ owner: capability.owner, button: args.button });
        return { ok: true };
      }
      throw Object.assign(new Error('Unsupported simulator action.'), { status: 400, code: 'ios_simulator_invalid_action' });
    } finally {
      agentActions.delete(capability.owner);
      send('ios-simulator:agent-activity', { owner: capability.owner, active: false, action });
      send('ios-simulator:changed', { owner: capability.owner, status: status(capability.owner) });
    }
  };

  const runHumanAction = async (input, action) => {
    const owner = boundedOwner(input?.owner);
    if (humanActions.has(owner) || agentActions.has(owner)) {
      throw Object.assign(new Error('The simulator device is busy.'), { code: 'IOS_SIMULATOR_BUSY' });
    }
    humanActions.add(owner);
    try {
      return await action();
    } finally {
      humanActions.delete(owner);
    }
  };

  host = createIosSimulatorHost({
    ...(bridgeLaunchToken ? { launchToken: bridgeLaunchToken } : {}),
    preferredPort: preferredBridgePort,
    attachmentAuthority,
    performAction: performAgentAction,
  });

  const registerHandler = (channel, handler) => ipcMain.handle(channel, async (event, input) => {
    assertMainSender(event);
    return handler(input || {});
  });

  if (ipcMain) {
    registerHandler('ios-simulator:status', ({ owner }) => status(owner));
    registerHandler('ios-simulator:list', async () => {
      const { devices, setup } = await inspectSetup();
      return { available: supported, devices, interactiveHelper: Boolean(axePath), setup };
    });
    registerHandler('ios-simulator:open-xcode', async () => {
      if (!supported) return false;
      await openExternal(XCODE_APP_STORE_URL);
      return true;
    });
    registerHandler('ios-simulator:attach', ({ owner, udid }) => attach(owner, udid));
    registerHandler('ios-simulator:activate', ({ owner }) => activate(owner));
    registerHandler('ios-simulator:deactivate', ({ owner }) => deactivate(owner));
    registerHandler('ios-simulator:suspend', ({ owner }) => suspend(owner));
    registerHandler('ios-simulator:detach', ({ owner }) => detach(owner));
    registerHandler('ios-simulator:release', ({ owner }) => shutdownAttachment(boundedOwner(owner)));
    registerHandler('ios-simulator:adopt', ({ from, to }) => adopt(from, to));
    registerHandler('ios-simulator:shutdown', ({ owner }) => shutdownAttachment(boundedOwner(owner), { allowExternal: true }));
    registerHandler('ios-simulator:tap', (input) => runHumanAction(input, () => tap(input)));
    registerHandler('ios-simulator:swipe', (input) => runHumanAction(input, () => swipe(input)));
    registerHandler('ios-simulator:type', (input) => runHumanAction(input, () => typeText(input)));
    registerHandler('ios-simulator:key', (input) => runHumanAction(input, () => pressKey(input)));
    registerHandler('ios-simulator:button', (input) => runHumanAction(input, () => pressButton(input)));
  }

  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    stopStream();
    activeOwner = null;
    for (const owner of buildJobs.keys()) cancelBuildJob(owner);
    const owned = [...attachments.values()].filter((attachment) => attachment.bootedByCortex);
    for (const attachment of attachments.values()) {
      if (attachment.shutdownTimer) clearTimer(attachment.shutdownTimer);
    }
    attachments.clear();
    await Promise.all([
      host?.stop(),
      ...owned.map((attachment) => exec(XCRUN, ['simctl', 'shutdown', attachment.device.udid], { timeout: 30_000 }).catch(() => undefined)),
    ]);
  };

  return {
    status,
    listDevices,
    attach,
    activate,
    deactivate,
    suspend,
    detach,
    release: (owner) => shutdownAttachment(boundedOwner(owner)),
    adopt,
    tap,
    swipe,
    typeText,
    pressKey,
    pressButton,
    startBridge: () => host.start(),
    bridgeUrl: () => host.origin(),
    bridgeLaunchToken: () => host.launchToken(),
    dispose,
  };
}

module.exports = {
  createIosSimulatorController,
  parseAvailableDevices,
  classifySetupFailure,
  normalizeAccessibilityTree,
  parsePointSize,
  resolveAxeBinary,
};
