// Electron-owned realtime voice bridge. It intentionally has two separate
// local-only legs: a renderer bridge for microphone PCM, and a stdio child for
// the persistent speech model. Neither accepts a network-reachable address.

const http = require('http');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');
const {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} = require('fs');
const os = require('os');
const { randomBytes, randomUUID, timingSafeEqual } = require('crypto');
const { WebSocketServer, WebSocket } = require('ws');
const { installVoiceRuntime } = require('./voice-runtime-install');
const { provisionPocketVoice } = require('./voice-pocket-install');
const { installWindowsPocketVoice } = require('./voice-windows-install');

const MAX_FRAME_BYTES = 64 * 1024;
const MAX_UTTERANCE_SECONDS = 60;
const MAX_UTTERANCE_BYTES = 16_000 * 2 * MAX_UTTERANCE_SECONDS;
const MIN_FINAL_BYTES = 3200;
const MIN_PARTIAL_BYTES = 16_000 * 2;
const PARTIAL_INTERVAL_MS = 1200;
const PARTIAL_TRANSCRIPTIONS_ENABLED = process.env.CORTEX_STT_PARTIALS === '1';
const REQUEST_TIMEOUT_MS = 90_000;
const INSTALL_TIMEOUT_MS = 15 * 60_000;
const PYTHON_PROBE_TIMEOUT_MS = 2_500;
const STT_IDLE_SHUTDOWN_MS = 60_000;
const DEFAULT_MLX_MODEL = 'mlx-community/whisper-small-mlx';
const DEFAULT_WHISPER_MODEL = 'small';
const MANAGED_STT_MARKER = 'release-provisioned';
const STARTUP_ERROR_CODES = new Set([
  'mlx_not_installed',
  'mlx_version_mismatch',
  'mlx_unsupported',
  'whisper_not_installed',
  'model_missing',
  'model_load_failed',
  'startup_failed',
  'python_missing',
]);

function parseOrigin(value) {
  try {
    return new URL(value).origin;
  } catch {
    return '';
  }
}

function isTrustedRenderer(origin, appUrl) {
  return !!origin && parseOrigin(origin) === parseOrigin(appUrl);
}

function isMatchingToken(value, expected) {
  if (typeof value !== 'string') return false;
  const actual = Buffer.from(value);
  const known = Buffer.from(expected);
  return actual.length === known.length && timingSafeEqual(actual, known);
}

function transcriptWords(value) {
  return typeof value === 'string' ? value.trim().split(/\s+/).filter(Boolean) : [];
}

/**
 * Local-agreement partials only grow after two consecutive full-window
 * transcriptions agree on a word prefix. The final may still correct text, but
 * the live display never flickers backwards or revises committed words.
 */
function stablePartial(previousCandidate, previousStable, nextCandidate) {
  const previous = transcriptWords(previousCandidate);
  const stable = transcriptWords(previousStable);
  const next = transcriptWords(nextCandidate);
  let agreed = 0;
  while (agreed < previous.length && agreed < next.length && previous[agreed].toLocaleLowerCase() === next[agreed].toLocaleLowerCase()) agreed += 1;
  if (agreed <= stable.length) return previousStable || '';
  return next.slice(0, agreed).join(' ');
}

function voiceResultIsCurrent(session, generation) {
  return generation === session.utteranceGeneration;
}

function currentMacosVersion(platform = process.platform) {
  if (platform !== 'darwin') return '';
  try {
    return typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : '';
  } catch {
    return '';
  }
}

function macosSupportsMlx(version) {
  const match = typeof version === 'string' ? version.trim().match(/^(\d+)(?:\.(\d+))?/) : null;
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2] || 0);
  return major > 13 || (major === 13 && minor >= 5);
}

function configuredSttEngine(environment = process.env) {
  const configured = typeof environment.CORTEX_STT_ENGINE === 'string'
    ? environment.CORTEX_STT_ENGINE.trim().toLowerCase()
    : '';
  return configured === 'mlx' || configured === 'whisper' ? configured : null;
}

function selectedSttEngine(
  platform = process.platform,
  arch = process.arch,
  environment = process.env,
  profile = null,
  macosVersion = currentMacosVersion(platform),
) {
  const configured = configuredSttEngine(environment);
  if (configured) return configured;
  const mlxSupported = platform === 'darwin' && arch === 'arm64' && macosSupportsMlx(macosVersion);
  if (profile?.engine === 'whisper') return 'whisper';
  if (profile?.engine === 'mlx' && mlxSupported) return 'mlx';
  return mlxSupported ? 'mlx' : 'whisper';
}

function validManagedSttProfile(profile) {
  if (profile?.engine !== 'mlx' && profile?.engine !== 'whisper') return null;
  if (typeof profile.model !== 'string' || !profile.model.trim() || profile.model.length > 512) return null;
  if (/[\r\n\0]/.test(profile.model)) return null;
  const release = typeof profile.release === 'string' && /^[A-Za-z0-9._+-]{1,128}$/.test(profile.release)
    ? profile.release
    : 'unknown';
  return { engine: profile.engine, model: profile.model.trim(), release };
}

function readManagedSttProfile(runtimeDir, readFile = readFileSync) {
  try {
    const raw = readFile(path.join(runtimeDir, MANAGED_STT_MARKER), 'utf8');
    if (typeof raw !== 'string' || raw.length > 2048) return null;
    const values = {};
    for (const line of raw.split(/\r?\n/)) {
      const separator = line.indexOf('=');
      if (separator <= 0) continue;
      values[line.slice(0, separator)] = line.slice(separator + 1);
    }
    return validManagedSttProfile(values);
  } catch {
    return null;
  }
}

function writeManagedSttProfile(runtimeDir, profile) {
  const valid = validManagedSttProfile(profile);
  if (!valid) throw new Error('Refusing to persist an invalid speech profile');
  mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
  try { chmodSync(runtimeDir, 0o700); } catch { /* Windows does not enforce POSIX modes */ }
  const marker = path.join(runtimeDir, MANAGED_STT_MARKER);
  const temporary = `${marker}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(
      temporary,
      `engine=${valid.engine}\nmodel=${valid.model}\nrelease=${valid.release}\n`,
      { encoding: 'utf8', mode: 0o600 },
    );
    try { chmodSync(temporary, 0o600); } catch { /* Windows does not enforce POSIX modes */ }
    renameSync(temporary, marker);
  } finally {
    try { rmSync(temporary, { force: true }); } catch { /* rename already consumed it */ }
  }
  return valid;
}

function sttInstallEngines(preferred, environment = process.env) {
  if (configuredSttEngine(environment)) return [preferred];
  return preferred === 'mlx' ? ['mlx', 'whisper'] : ['whisper'];
}

function startupIssue(message) {
  const code = STARTUP_ERROR_CODES.has(message?.code) ? message.code : 'startup_failed';
  const issue = {
    code,
    message: typeof message?.error === 'string' && message.error.trim()
      ? message.error.trim()
      : 'Local speech recognition could not start',
  };
  if (message?.engine === 'mlx' || message?.engine === 'whisper') issue.engine = message.engine;
  if (typeof message?.model === 'string' && message.model.trim()) issue.model = message.model.trim();
  if (typeof message?.install_command === 'string' && message.install_command.trim()) {
    issue.installCommand = message.install_command.trim();
  }
  return issue;
}

function exitIssue(existingIssue, stderr, code, signal) {
  // `startup_error` is the daemon's actionable diagnosis. Its normal nonzero
  // exit must not replace that explanation with an unhelpful process status.
  if (existingIssue) return existingIssue;
  const detail = stderr.trim() || `Local speech recognition exited (${signal || code || 'unknown'})`;
  return { code: 'daemon_exited', message: detail.slice(0, 500) };
}

function isInstallableIssue(issue) {
  return issue?.code === 'mlx_not_installed'
    || issue?.code === 'mlx_version_mismatch'
    || issue?.code === 'whisper_not_installed'
    || issue?.code === 'model_missing'
    || issue?.code === 'model_load_failed'
    || issue?.code === 'install_failed';
}

/**
 * A packaged macOS application is not launched from the user's login shell,
 * so Homebrew's directories are commonly absent from PATH. Resolve the usual
 * absolute locations first instead of assuming `python3` is discoverable. The
 * final bare candidates keep Linux and Windows Python launchers working where
 * they are intentionally installed on PATH.
 */
function pythonRuntimeCandidates(pythonBin, platform = process.platform, environment = process.env) {
  const configured = typeof pythonBin === 'string' && pythonBin.trim()
    ? pythonBin.trim()
    : typeof environment.CORTEX_VOICE_PYTHON === 'string' && environment.CORTEX_VOICE_PYTHON.trim()
      ? environment.CORTEX_VOICE_PYTHON.trim()
      : null;
  if (configured) return [{ executable: configured, args: [] }];

  if (platform === 'darwin') {
    const voiceTtsPython = typeof environment.CORTEX_VOICE_TTS_PYTHON === 'string'
      ? environment.CORTEX_VOICE_TTS_PYTHON.trim()
      : '';
    const candidates = [
      voiceTtsPython,
      path.join(
        environment.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex-ai-sessions-w3i'),
        'voice-tts',
        '.venv',
        'bin',
        'python3',
      ),
      '/opt/homebrew/bin/python3.12',
      '/usr/local/bin/python3.12',
      '/opt/homebrew/bin/python3.11',
      '/usr/local/bin/python3.11',
      '/opt/homebrew/bin/python3.10',
      '/usr/local/bin/python3.10',
      { executable: '/opt/homebrew/bin/python3', args: [] },
      { executable: '/usr/local/bin/python3', args: [] },
      { executable: '/usr/bin/python3', args: [] },
      { executable: 'python3', args: [] },
    ];
    const seen = new Set();
    return candidates
      .map((candidate) => typeof candidate === 'string' ? { executable: candidate, args: [] } : candidate)
      .filter((candidate) => {
        if (!candidate.executable || seen.has(candidate.executable)) return false;
        seen.add(candidate.executable);
        return true;
      });
  }
  if (platform === 'win32') {
    return [
      { executable: 'py', args: ['-3'] },
      { executable: 'python', args: [] },
      { executable: 'python3', args: [] },
    ];
  }
  return [
    { executable: '/usr/local/bin/python3', args: [] },
    { executable: '/usr/bin/python3', args: [] },
    { executable: 'python3', args: [] },
  ];
}

function resolvePythonRuntimes(pythonBin, platform = process.platform, exists = existsSync, environment = process.env) {
  const candidates = pythonRuntimeCandidates(pythonBin, platform, environment);
  const installed = candidates.filter((candidate) => path.isAbsolute(candidate.executable) && exists(candidate.executable));
  const pathCandidates = candidates.filter((candidate) => !path.isAbsolute(candidate.executable));
  return [...installed, ...pathCandidates];
}

function resolvePythonRuntime(pythonBin, platform = process.platform, exists = existsSync, environment = process.env) {
  return resolvePythonRuntimes(pythonBin, platform, exists, environment)[0] || null;
}

function managedSttRuntime(runtimeDir, platform = process.platform) {
  const targetPath = platform === 'win32' ? path.win32 : path.posix;
  return {
    executable: platform === 'win32'
      ? targetPath.join(runtimeDir, 'Scripts', 'python.exe')
      : targetPath.join(runtimeDir, 'bin', 'python3'),
    args: [],
  };
}

function includeManagedSttRuntime(runtimes, runtimeDir, platform = process.platform, exists = existsSync) {
  const managed = managedSttRuntime(runtimeDir, platform);
  if (!exists(managed.executable)) return runtimes;
  return [
    managed,
    ...runtimes.filter((runtime) => runtime.executable !== managed.executable),
  ];
}

function runtimeHasSttBackend(runtime, engine = selectedSttEngine()) {
  return new Promise((resolve) => {
    let proc;
    try {
      const moduleName = engine === 'mlx' ? 'mlx_whisper' : 'whisper';
      proc = spawn(runtime.executable, [
        ...runtime.args,
        '-c',
        "import importlib.util, sys; module = sys.argv[1]; sys.exit(0 if importlib.util.find_spec('numpy') and importlib.util.find_spec(module) else 1)",
        moduleName,
      ], {
        env: process.env,
        stdio: 'ignore',
        windowsHide: true,
      });
    } catch {
      resolve(false);
      return;
    }
    let settled = false;
    const finish = (available) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(available);
    };
    const timeout = setTimeout(() => {
      try { proc.kill(); } catch { /* probe may have already exited */ }
      finish(false);
    }, PYTHON_PROBE_TIMEOUT_MS);
    proc.once('error', () => finish(false));
    proc.once('exit', (code) => finish(code === 0));
  });
}

async function selectPythonRuntime(runtimes, engine = selectedSttEngine()) {
  for (const runtime of runtimes) {
    if (await runtimeHasSttBackend(runtime, engine)) return runtime;
  }
  // First-time setup has no compatible site-packages yet. Keep the stable
  // absolute-priority choice so the explicit installer has one interpreter to
  // target, then give the renderer the normal install button.
  return runtimes[0] || null;
}

function pythonMissingIssue(platform = process.platform) {
  const platformHint = platform === 'win32'
    ? 'Install a supported Python 3 release, then reopen Cortex.'
    : 'Install a supported Python 3 release, then reopen Cortex.';
  return {
    code: 'python_missing',
    message: `Local speech recognition needs Python before it can be installed. ${platformHint}`,
    installCommand: 'https://www.python.org/downloads/',
  };
}

function sendJson(socket, payload) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
}

function parseControl(raw) {
  try {
    const value = JSON.parse(raw.toString());
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function createVoiceController({
  ipcMain,
  getAppUrl,
  scriptsDir,
  pythonBin,
  sttRuntimeDir = path.join(
    process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex-ai-sessions-w3i'),
    'voice-stt',
  ),
  idleShutdownMs = STT_IDLE_SHUTDOWN_MS,
  externalRuntime = null,
  runtimeInstaller = installVoiceRuntime,
  pocketProvisioner = provisionPocketVoice,
  windowsPocketInstaller = installWindowsPocketVoice,
  platform = process.platform,
  // Called when the daemon detects the start of an utterance. Pointer context
  // records the cursor here: the user points first, then speaks.
  onSpeechStart = () => {},
}) {
  const bridgeToken = randomBytes(32).toString('hex');
  const pending = new Map();
  let bridgeServer = null;
  let webSocketServer = null;
  let bridgeUrl = null;
  let daemon = null;
  let installer = null;
  let installPromise = null;
  let readyPromise = null;
  let resolveReady = null;
  let rejectReady = null;
  const installReporters = new Set();
  let lastInstallProgress = null;
  const ttsInstallReporters = new Set();
  let ttsInstallPromise = null;
  let lastTtsInstallProgress = null;
  let disposed = false;
  let ipcRegistered = false;
  let sttProfile = readManagedSttProfile(sttRuntimeDir);
  let idleTimer = null;
  let idleStopPromise = null;
  let resolveIdleStop = null;
  let idleStopForceTimer = null;
  const activeVoiceSessions = new Set();

  function cancelIdleShutdown() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
  }

  function scheduleIdleShutdown() {
    cancelIdleShutdown();
    if (disposed || installer || !daemon?.proc || daemon.state !== 'ready'
      || activeVoiceSessions.size > 0 || pending.size > 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (disposed || installer || !daemon?.proc || daemon.state !== 'ready'
        || activeVoiceSessions.size > 0 || pending.size > 0) return;
      const proc = daemon.proc;
      daemon.idleShutdown = true;
      daemon.state = 'stopped';
      daemon.warm = false;
      idleStopPromise = new Promise((resolve) => { resolveIdleStop = resolve; });
      idleStopForceTimer = setTimeout(() => {
        if (daemon?.proc === proc) proc.kill('SIGKILL');
      }, 3_000);
      idleStopForceTimer.unref?.();
      try { proc.stdin.write(`${JSON.stringify({ id: randomUUID(), op: 'close' })}\n`); } catch { /* child may have exited */ }
      proc.kill();
    }, Math.max(0, idleShutdownMs));
    idleTimer.unref?.();
  }

  function activeSttEngine() {
    return selectedSttEngine(
      process.platform,
      process.arch,
      process.env,
      sttProfile,
      currentMacosVersion(),
    );
  }

  function modelForEngine(engine) {
    return engine === 'mlx' ? DEFAULT_MLX_MODEL : DEFAULT_WHISPER_MODEL;
  }

  function useExternalRuntime(engine) {
    return engine === 'mlx' && externalRuntime?.python && externalRuntime?.script
      && activeSttEngine() === 'mlx';
  }

  function scriptForEngine(engine) {
    return useExternalRuntime(engine) ? externalRuntime.script : path.join(scriptsDir, 'stt_daemon.py');
  }

  function sttEnvironment(engine) {
    return {
      ...process.env,
      CORTEX_STT_ENGINE: engine,
      ...(useExternalRuntime(engine) ? { CORTEX_STT_IMMUTABLE_RUNTIME: '1' } : {}),
    };
  }

  function emitInstallProgress(progress) {
    lastInstallProgress = progress;
    for (const report of installReporters) {
      try { report(progress); } catch { /* a dismissed renderer is no longer an install owner */ }
    }
  }

  function emitTtsInstallProgress(progress) {
    lastTtsInstallProgress = progress;
    for (const report of ttsInstallReporters) {
      try { report(progress); } catch { /* dismissed view; installer continues */ }
    }
  }

  async function installLocalTts(progressReporter = null) {
    if (typeof progressReporter === 'function') {
      if (ttsInstallReporters.size >= 8) throw new Error('Too many Jarvis setup observers');
      ttsInstallReporters.add(progressReporter);
      if (lastTtsInstallProgress) progressReporter(lastTtsInstallProgress);
    }
    if (ttsInstallPromise) return ttsInstallPromise;
    ttsInstallPromise = (async () => {
      try {
        if (platform === 'win32') {
          return await windowsPocketInstaller({ scriptsDir, candidates: resolvePythonRuntimes(pythonBin),
            onProgress: emitTtsInstallProgress });
        }
        return await runtimeInstaller('tts', {
          onProgress: emitTtsInstallProgress,
          qualify: (candidate) => pocketProvisioner(candidate, {
            bundledAssets: path.join(scriptsDir, 'voice-assets'),
            onProgress: emitTtsInstallProgress,
          }),
        });
      } finally {
        ttsInstallPromise = null;
        ttsInstallReporters.clear();
        lastTtsInstallProgress = null;
      }
    })();
    return ttsInstallPromise;
  }

  function daemonStatus() {
    if (installer) {
      return {
        state: 'installing',
        engine: installer.engine || activeSttEngine(),
        model: installer.model || null,
        warm: false,
        ...(lastInstallProgress ? { progress: lastInstallProgress } : {}),
      };
    }
    if (!daemon) {
      return {
        // The bridge starts with Electron, but the model starts only after
        // the user requests local voice. A dormant daemon is not a failure.
        state: 'stopped',
        engine: activeSttEngine(),
        model: sttProfile?.model || null,
        warm: false,
      };
    }
    return {
      state: daemon.state,
      engine: daemon.engine || activeSttEngine(),
      model: daemon.model || null,
      warm: daemon.warm === true,
      ...(daemon.issue ? {
        error: daemon.issue.message,
        code: daemon.issue.code,
        ...(daemon.issue.installCommand ? { installCommand: daemon.issue.installCommand } : {}),
      } : {}),
    };
  }

  function rejectPending(error) {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    pending.clear();
  }

  function markDaemonUnavailable(issue) {
    daemon = {
      proc: null,
      state: 'unavailable',
      engine: issue.engine || activeSttEngine(),
      model: null,
      warm: false,
      issue,
    };
    readyPromise = Promise.reject(new Error(issue.message));
    // Startup begins before a renderer may request voice. Keep the expected
    // readiness rejection observed while preserving it for waitForDaemon().
    readyPromise.catch(() => {});
    resolveReady = null;
    rejectReady = null;
  }

  function handleDaemonLine(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message?.type === 'ready') {
      daemon.state = 'ready';
      daemon.engine = message.engine === 'mlx' || message.engine === 'whisper'
        ? message.engine
        : activeSttEngine();
      daemon.model = typeof message.model === 'string' ? message.model : null;
      daemon.warm = message.warm === true;
      daemon.issue = null;
      resolveReady?.(daemonStatus());
      resolveReady = null;
      rejectReady = null;
      scheduleIdleShutdown();
      return;
    }
    if (message?.type === 'startup_error') {
      const issue = startupIssue(message);
      daemon.state = 'unavailable';
      daemon.engine = issue.engine || activeSttEngine();
      daemon.model = issue.model || null;
      daemon.issue = issue;
      const error = new Error(issue.message);
      rejectReady?.(error);
      resolveReady = null;
      rejectReady = null;
      rejectPending(error);
      return;
    }
    const id = typeof message?.id === 'string' ? message.id : '';
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    clearTimeout(entry.timer);
    if (typeof message.error === 'string') entry.reject(new Error(message.error));
    else entry.resolve(message);
  }

  function launchDaemon(runtime, engine) {
    const script = scriptForEngine(engine);
    const model = modelForEngine(engine);
    const proc = spawn(runtime.executable, [...runtime.args, script], {
      env: sttEnvironment(engine),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    daemon = {
      proc,
      runtime,
      state: 'warming',
      engine,
      model,
      warm: false,
      issue: null,
    };
    const output = readline.createInterface({ input: proc.stdout });
    output.on('line', handleDaemonLine);
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      stderr = (stderr + String(chunk)).slice(-1000);
    });
    proc.on('error', (error) => {
      if (!daemon || daemon.proc !== proc) return;
      daemon.state = 'unavailable';
      daemon.issue = daemon.issue || (error?.code === 'ENOENT'
        ? pythonMissingIssue()
        : {
            code: 'launch_failed',
            message: error.message || 'Could not launch local speech recognition',
          });
      const failure = new Error(daemon.issue.message);
      rejectReady?.(failure);
      rejectPending(failure);
    });
    proc.on('exit', (code, signal) => {
      if (!daemon || daemon.proc !== proc) return;
      if (daemon.idleShutdown) {
        if (idleStopForceTimer) clearTimeout(idleStopForceTimer);
        idleStopForceTimer = null;
        daemon = null;
        readyPromise = null;
        resolveReady = null;
        rejectReady = null;
        resolveIdleStop?.();
        resolveIdleStop = null;
        idleStopPromise = null;
        return;
      }
      const issue = exitIssue(daemon.issue, stderr, code, signal);
      const error = new Error(issue.message);
      daemon.state = disposed ? 'stopped' : 'unavailable';
      daemon.issue = disposed ? null : issue;
      rejectReady?.(error);
      resolveReady = null;
      rejectReady = null;
      rejectPending(error);
    });
  }

  function startDaemon() {
    if (daemon || disposed) return;
    const engine = activeSttEngine();
    const runtimes = useExternalRuntime(engine)
      ? [{ executable: externalRuntime.python, args: [] }]
      : includeManagedSttRuntime(resolvePythonRuntimes(pythonBin), sttRuntimeDir);
    if (!runtimes.length) {
      markDaemonUnavailable(pythonMissingIssue());
      return;
    }
    daemon = {
      proc: null,
      runtime: null,
      state: 'warming',
      engine,
      model: null,
      warm: false,
      issue: null,
    };
    readyPromise = new Promise((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    // The daemon can fail during Electron startup before a renderer asks for
    // status. Keep that expected readiness rejection from becoming an
    // unhandled-rejection process error; `waitForDaemon()` still observes and
    // returns the same failure to the requesting voice session.
    readyPromise.catch(() => {});
    void selectPythonRuntime(runtimes, engine).then((runtime) => {
      if (disposed || daemon?.proc || daemon?.state !== 'warming') return;
      if (!runtime) {
        markDaemonUnavailable(pythonMissingIssue());
        return;
      }
      launchDaemon(runtime, engine);
    }).catch((error) => {
      if (disposed || daemon?.proc || daemon?.state !== 'warming') return;
      const issue = {
        code: 'launch_failed',
        message: error instanceof Error && error.message ? error.message : 'Could not select a local Python runtime',
      };
      daemon.state = 'unavailable';
      daemon.issue = issue;
      rejectReady?.(new Error(issue.message));
      resolveReady = null;
      rejectReady = null;
    });
  }

  async function waitForDaemon() {
    if (idleStopPromise) await idleStopPromise;
    startDaemon();
    if (!daemon || !readyPromise) throw new Error('Local speech recognition is unavailable');
    if (daemon.state === 'ready') return daemonStatus();
    let timeout;
    try {
      return await Promise.race([
        readyPromise,
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Local speech recognition is still warming up')), REQUEST_TIMEOUT_MS);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }

  function prepareManagedSttRuntime(baseRuntime) {
    emitInstallProgress({ stage: 'preparing_runtime' });
    return new Promise((resolve, reject) => {
      try {
        mkdirSync(path.dirname(sttRuntimeDir), { recursive: true });
      } catch (error) {
        reject(error);
        return;
      }
      const proc = spawn(baseRuntime.executable, [
        ...baseRuntime.args,
        '-m',
        'venv',
        sttRuntimeDir,
      ], {
        env: process.env,
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
      });
      if (installer) installer.proc = proc;
      let stderr = '';
      proc.stderr.on('data', (chunk) => {
        stderr = (stderr + String(chunk)).slice(-500);
      });
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (error) reject(error);
        else resolve(managedSttRuntime(sttRuntimeDir));
      };
      const timeout = setTimeout(() => {
        try { proc.kill(); } catch { /* venv setup may have already exited */ }
        finish(new Error('Preparing the speech runtime timed out'));
      }, PYTHON_PROBE_TIMEOUT_MS * 8);
      proc.on('error', (error) => finish(error));
      proc.on('exit', (code, signal) => {
        if (code === 0) {
          finish();
          return;
        }
        finish(new Error(stderr.trim() || `Preparing the speech runtime exited (${signal || code || 'unknown'})`));
      });
    });
  }

  async function runSttInstaller(engine) {
    let runtime;
    if (useExternalRuntime(engine)) {
      runtime = { executable: externalRuntime.python, args: [] };
    } else {
      const baseRuntime = resolvePythonRuntime(pythonBin);
      if (!baseRuntime) throw new Error(pythonMissingIssue().message);
      runtime = await prepareManagedSttRuntime(baseRuntime);
    }
    const script = scriptForEngine(engine);
    const model = modelForEngine(engine);
    return new Promise((resolve, reject) => {
      const proc = spawn(runtime.executable, [...runtime.args, script, '--install'], {
        env: sttEnvironment(engine),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      if (installer) installer.proc = proc;
      let reportedError = '';
      let completed = null;
      const output = readline.createInterface({ input: proc.stdout });
      output.on('line', (line) => {
        try {
          const message = JSON.parse(line);
          if (message?.type === 'install_progress'
            && (message.stage === 'package' || message.stage === 'package_repair' || message.stage === 'model')
            && (message.engine === 'mlx' || message.engine === 'whisper')) {
            emitInstallProgress({
              stage: message.stage,
              engine: message.engine,
              ...(typeof message.model === 'string' ? { model: message.model } : {}),
            });
          }
          if (message?.type === 'install_error' && typeof message.error === 'string') {
            const detail = typeof message.detail === 'string' && message.detail.trim()
              ? `: ${message.detail.trim()}`
              : '';
            reportedError = `${message.error}${detail}`.slice(0, 500);
          }
          if (message?.type === 'install_complete' && message.engine === engine) {
            completed = validManagedSttProfile({
              engine,
              model: typeof message.model === 'string' ? message.model : model,
              release: 'interactive',
            });
          }
        } catch {
          // Ignore malformed helper output. Only the allowlisted, structured
          // progress stages above cross back to the trusted renderer.
        }
      });
      // pip and the model loaders can be verbose. Drain stderr even though the renderer
      // deliberately receives only the helper's bounded structured outcome.
      proc.stderr.on('data', () => {});
      let settled = false;
      const finish = (error, result = null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (error) reject(error);
        else resolve(result);
      };
      const timeout = setTimeout(() => {
        try { proc.kill(); } catch { /* the installer may already have exited */ }
        finish(new Error('Speech model installation timed out'));
      }, INSTALL_TIMEOUT_MS);
      proc.on('error', (error) => finish(error));
      proc.on('exit', (code, signal) => {
        if (code === 0 && completed) {
          finish(null, completed);
          return;
        }
        finish(new Error(
          reportedError
          || (code === 0
            ? 'Speech model installer exited without a verified completion event'
            : `Speech model installation exited (${signal || code || 'unknown'})`),
        ));
      });
    });
  }

  async function installSpeechModel(progressReporter = null) {
    const issue = daemon?.issue;
    if (!installPromise && !isInstallableIssue(issue)) {
      throw new Error('Speech recognition is not in an installable setup state');
    }
    if (typeof progressReporter === 'function') {
      if (installReporters.size >= 8) throw new Error('Too many speech setup observers');
      installReporters.add(progressReporter);
      if (lastInstallProgress) progressReporter(lastInstallProgress);
    }
    if (installPromise) return installPromise;
    const preferredEngine = issue.engine === 'mlx' || issue.engine === 'whisper'
      ? issue.engine
      : activeSttEngine();
    const installEngines = sttInstallEngines(preferredEngine);
    installer = {
      proc: null,
      engine: preferredEngine,
      model: modelForEngine(preferredEngine),
    };
    installPromise = (async () => {
      const previousProfile = sttProfile;
      let attemptedEngine = preferredEngine;
      let attemptedModel = modelForEngine(preferredEngine);
      try {
        if (preferredEngine === 'mlx' && !externalRuntime) {
          const release = await runtimeInstaller('stt', { onProgress: emitInstallProgress });
          if (release.state === 'ready') externalRuntime = release.runtime;
        }
        // This is the only model-download path. It is reached exclusively from
        // the trusted renderer's explicit IPC action; no daemon startup ever
        // downloads packages or models on its own.
        const failures = [];
        let installedProfile = null;
        for (const engine of installEngines) {
          attemptedEngine = engine;
          attemptedModel = modelForEngine(engine);
          installer.engine = engine;
          installer.model = attemptedModel;
          try {
            const candidateProfile = await runSttInstaller(engine);
            if (disposed) throw new Error('Voice controller stopped');
            sttProfile = candidateProfile;
            if (daemon?.proc && !daemon.proc.killed) {
              try { daemon.proc.kill(); } catch { /* failed startup process is already exiting */ }
            }
            daemon = null;
            readyPromise = null;
            resolveReady = null;
            rejectReady = null;
            emitInstallProgress({ stage: 'verifying', engine, model: candidateProfile.model });
            startDaemon();
            await waitForDaemon();
            installedProfile = writeManagedSttProfile(sttRuntimeDir, candidateProfile);
            emitInstallProgress({ stage: 'complete', engine, model: candidateProfile.model });
            break;
          } catch (error) {
            if (disposed) throw error;
            failures.push({
              engine,
              message: error instanceof Error && error.message ? error.message : 'installation failed',
            });
            sttProfile = previousProfile;
            if (daemon?.proc && !daemon.proc.killed) {
              try { daemon.proc.kill(); } catch { /* failed candidate process is already exiting */ }
            }
            daemon = null;
            readyPromise = null;
            resolveReady = null;
            rejectReady = null;
            if (engine !== installEngines[installEngines.length - 1]) {
              emitInstallProgress({ stage: 'fallback' });
            }
          }
        }
        if (!installedProfile) {
          throw new Error(failures.map(({ engine, message }) => `${engine}: ${message}`).join('; '));
        }
        sttProfile = installedProfile;
      } catch (error) {
        sttProfile = previousProfile;
        if (!previousProfile) {
          try { rmSync(path.join(sttRuntimeDir, MANAGED_STT_MARKER), { force: true }); } catch { /* stale profile is best-effort cleanup */ }
        }
        if (daemon?.proc && daemon.state === 'ready' && !daemon.proc.killed) {
          try { daemon.proc.kill(); } catch { /* failed verification process is already exiting */ }
        }
        const failureIssue = {
          code: 'install_failed',
          message: error instanceof Error && error.message
            ? error.message
            : 'Could not install the speech model. Check your internet connection and free disk space, then try again.',
          engine: attemptedEngine,
          model: attemptedModel,
          ...(issue.installCommand ? { installCommand: issue.installCommand } : {}),
        };
        if (daemon) {
          daemon.state = 'unavailable';
          daemon.issue = failureIssue;
        } else markDaemonUnavailable(failureIssue);
      } finally {
        installer = null;
        installPromise = null;
        installReporters.clear();
        lastInstallProgress = null;
      }
      return daemonStatus();
    })();
    return installPromise;
  }

  async function daemonRequest(operation, payload = {}) {
    await waitForDaemon();
    if (!daemon?.proc || daemon.proc.killed || daemon.state !== 'ready') {
      throw new Error(daemon?.issue?.message || 'Local speech recognition is unavailable');
    }
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Local speech recognition timed out'));
      }, REQUEST_TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer });
      try {
        daemon.proc.stdin.write(`${JSON.stringify({ id, op: operation, ...payload })}\n`);
      } catch (error) {
        pending.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  function resetUtterance(session) {
    session.chunks = [];
    session.bytes = 0;
    session.lastPartial = '';
    session.lastCandidate = '';
  }

  function sendFinalTranscript(session, result, generation) {
    // A newer speech_start supersedes every older Whisper request. The daemon
    // cannot cancel an inference already running, but its result must never
    // clear or finalize audio that belongs to the next utterance.
    if (!voiceResultIsCurrent(session, generation)) return false;
    const text = typeof result.text === 'string' ? result.text.trim() : '';
    sendJson(session.socket, {
      t: 'final',
      text,
      ...(typeof result.detected_language === 'string' ? { language: result.detected_language } : {}),
      ...(typeof result.language_confidence === 'number' ? { languageConfidence: result.language_confidence } : {}),
      ...(typeof result.confidence === 'number' ? { confidence: result.confidence } : {}),
    });
    resetUtterance(session);
    return true;
  }

  async function transcribeSnapshot(session, final) {
    const generation = session.utteranceGeneration;
    if (session.transcribing) {
      if (final) session.pendingFinalGeneration = generation;
      return;
    }
    const audio = Buffer.concat(session.chunks, session.bytes);
    const snapshotBytes = session.bytes;
    if (audio.length < MIN_FINAL_BYTES) { // Ignore sub-100 ms VAD misfires.
      if (final) sendFinalTranscript(session, { text: '' }, generation);
      return;
    }
    session.transcribing = true;
    try {
      const result = await daemonRequest('transcribe_pcm', {
        audio: audio.toString('base64'),
        sample_rate: 16_000,
      });
      const text = typeof result.text === 'string' ? result.text.trim() : '';
      if (!voiceResultIsCurrent(session, generation)) return;
      if (final) {
        sendFinalTranscript(session, result, generation);
      } else {
        if (session.pendingFinalGeneration === generation && session.bytes === snapshotBytes) {
          session.pendingFinalGeneration = null;
          sendFinalTranscript(session, result, generation);
          return;
        }
        const stable = stablePartial(session.lastCandidate, session.lastPartial, text);
        session.lastCandidate = text;
        if (stable && stable !== session.lastPartial) {
          session.lastPartial = stable;
          sendJson(session.socket, { t: 'partial', text: stable });
        }
      }
    } catch (error) {
      sendJson(session.socket, {
        t: 'error',
        message: error instanceof Error ? error.message : 'Local speech transcription failed',
        recoverable: true,
      });
    } finally {
      session.transcribing = false;
      const pendingGeneration = session.pendingFinalGeneration;
      session.pendingFinalGeneration = null;
      if (pendingGeneration === session.utteranceGeneration) {
        void transcribeSnapshot(session, true);
      }
    }
  }

  function schedulePartial(session) {
    if (!PARTIAL_TRANSCRIPTIONS_ENABLED || session.partialTimer || session.transcribing || session.bytes < MIN_PARTIAL_BYTES) return;
    session.partialTimer = setTimeout(() => {
      session.partialTimer = null;
      void transcribeSnapshot(session, false);
    }, PARTIAL_INTERVAL_MS);
  }

  function closeVoiceSession(session) {
    if (session.partialTimer) clearTimeout(session.partialTimer);
    session.partialTimer = null;
    session.utteranceGeneration += 1;
    session.pendingFinalGeneration = null;
    resetUtterance(session);
  }

  async function handleControl(session, control) {
    switch (control.t) {
      case 'start': {
        if (session.started) return;
        session.started = true;
        sendJson(session.socket, { t: 'warming' });
        try {
          const status = await daemonRequest('health');
          if (session.socket.readyState === WebSocket.OPEN) {
            activeVoiceSessions.add(session);
            cancelIdleShutdown();
          }
          sendJson(session.socket, {
            t: 'ready',
            engine: status.engine === 'mlx' || status.engine === 'whisper' ? status.engine : null,
            model: typeof status.model === 'string' ? status.model : null,
            warm: status.warm === true,
          });
        } catch (error) {
          sendJson(session.socket, {
            t: 'error',
            message: error instanceof Error ? error.message : 'Local speech recognition is unavailable',
            recoverable: true,
          });
        }
        return;
      }
      case 'speech_start':
        if (session.partialTimer) clearTimeout(session.partialTimer);
        session.partialTimer = null;
        session.utteranceGeneration += 1;
        session.pendingFinalGeneration = null;
        resetUtterance(session);
        try { onSpeechStart(); } catch { /* never let an observer break recognition */ }
        return;
      case 'endpoint':
        if (session.partialTimer) clearTimeout(session.partialTimer);
        session.partialTimer = null;
        await transcribeSnapshot(session, true);
        return;
      case 'bargein':
        // The fallback is half-duplex until a PCM TTS provider is available.
        // Keep this acknowledgement so the renderer protocol stays forward
        // compatible with full-duplex playback.
        sendJson(session.socket, { t: 'bargein_ack' });
        return;
      case 'cancel':
        closeVoiceSession(session);
        sendJson(session.socket, { t: 'cancelled' });
        return;
      case 'stop':
        closeVoiceSession(session);
        session.socket.close(1000, 'voice stopped');
        return;
      default:
        sendJson(session.socket, { t: 'error', message: 'Unknown voice control message', recoverable: true });
    }
  }

  function onBridgeConnection(socket) {
    const session = {
      socket,
      started: false,
      chunks: [],
      bytes: 0,
      lastPartial: '',
      lastCandidate: '',
      partialTimer: null,
      transcribing: false,
      utteranceGeneration: 0,
      pendingFinalGeneration: null,
    };
    socket.on('message', (raw, binary) => {
      if (binary) {
        if (!session.started) {
          sendJson(socket, { t: 'error', message: 'Voice session was not started', recoverable: true });
          return;
        }
        const frame = Buffer.from(raw);
        if (!frame.length || frame.length > MAX_FRAME_BYTES || frame.length % 2) {
          sendJson(socket, { t: 'error', message: 'Invalid PCM frame', recoverable: true });
          return;
        }
        if (session.bytes + frame.length > MAX_UTTERANCE_BYTES) {
          closeVoiceSession(session);
          sendJson(socket, {
            t: 'error',
            message: `Voice utterance exceeded ${MAX_UTTERANCE_SECONDS} seconds`,
            recoverable: true,
          });
          return;
        }
        session.chunks.push(frame);
        session.bytes += frame.length;
        schedulePartial(session);
        return;
      }
      const control = parseControl(raw);
      if (!control) {
        sendJson(socket, { t: 'error', message: 'Invalid voice control message', recoverable: true });
        return;
      }
      void handleControl(session, control);
    });
    socket.on('close', () => {
      activeVoiceSessions.delete(session);
      closeVoiceSession(session);
      scheduleIdleShutdown();
    });
    socket.on('error', () => {
      activeVoiceSessions.delete(session);
      closeVoiceSession(session);
      scheduleIdleShutdown();
    });
  }

  async function startBridge() {
    if (bridgeServer) return bridgeUrl;
    bridgeServer = http.createServer((req, res) => {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Voice bridge endpoint not found' }));
    });
    webSocketServer = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
    bridgeServer.on('upgrade', (request, socket, head) => {
      const host = `http://${request.headers.host || '127.0.0.1'}`;
      let token = '';
      try {
        token = new URL(request.url || '/', host).searchParams.get('token') || '';
      } catch {
        socket.destroy();
        return;
      }
      if (!isTrustedRenderer(request.headers.origin, getAppUrl()) || !isMatchingToken(token, bridgeToken)) {
        socket.destroy();
        return;
      }
      webSocketServer.handleUpgrade(request, socket, head, (client) => {
        webSocketServer.emit('connection', client, request);
      });
    });
    webSocketServer.on('connection', onBridgeConnection);
    await new Promise((resolve, reject) => {
      bridgeServer.once('error', reject);
      bridgeServer.listen(0, '127.0.0.1', () => {
        bridgeServer.off('error', reject);
        resolve();
      });
    });
    const address = bridgeServer.address();
    if (!address || typeof address === 'string') throw new Error('Voice bridge did not bind a loopback port');
    bridgeUrl = `ws://127.0.0.1:${address.port}/voice`;
    return bridgeUrl;
  }

  function isApprovedRenderer(event) {
    const frameUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || '';
    return isTrustedRenderer(frameUrl, getAppUrl());
  }

  function registerIpc() {
    if (ipcRegistered) return;
    ipcRegistered = true;
    ipcMain.handle('voice:get-connection', async (event) => {
      if (!isApprovedRenderer(event)) throw new Error('Voice bridge is only available to the Cortex renderer');
      await startBridge();
      // This IPC is requested when the user chooses local voice. Surface a
      // structured setup issue before the renderer opens the PCM connection.
      try { await waitForDaemon(); } catch { /* daemonStatus carries the issue */ }
      return { url: bridgeUrl, token: bridgeToken, status: daemonStatus() };
    });
    ipcMain.handle('voice:get-status', async (event) => {
      if (!isApprovedRenderer(event)) throw new Error('Voice status is only available to the Cortex renderer');
      return daemonStatus();
    });
    ipcMain.handle('voice:install', async (event) => {
      if (!isApprovedRenderer(event)) throw new Error('Voice installation is only available to the Cortex renderer');
      const sendProgress = (payload) => {
        if (!event.sender.isDestroyed()) event.sender.send('voice:install-progress', payload);
      };
      return installSpeechModel(sendProgress);
    });
    ipcMain.handle('voice:get-tts-install-status', async (event) => {
      if (!isApprovedRenderer(event)) throw new Error('Jarvis status is only available to the Cortex renderer');
      return ttsInstallPromise ? { state: 'installing', progress: lastTtsInstallProgress } : { state: 'idle' };
    });
    ipcMain.handle('voice:install-tts', async (event) => {
      if (!isApprovedRenderer(event)) throw new Error('Jarvis installation is only available to the Cortex renderer');
      return installLocalTts((progress) => {
        if (!event.sender.isDestroyed()) event.sender.send('voice:tts-install-progress', progress);
      });
    });
  }

  return {
    async start() {
      if (disposed) throw new Error('Voice controller was disposed');
      await startBridge();
      registerIpc();
      return bridgeUrl;
    },
    connectionInfo() {
      return bridgeUrl ? { url: bridgeUrl, token: bridgeToken, status: daemonStatus() } : null;
    },
    status: daemonStatus,
    install: installSpeechModel,
    async dispose() {
      if (disposed) return;
      disposed = true;
      cancelIdleShutdown();
      if (idleStopForceTimer) clearTimeout(idleStopForceTimer);
      if (ipcRegistered) {
        ipcMain.removeHandler('voice:get-connection');
        ipcMain.removeHandler('voice:get-status');
        ipcMain.removeHandler('voice:install');
        ipcMain.removeHandler('voice:get-tts-install-status');
        ipcMain.removeHandler('voice:install-tts');
      }
      if (webSocketServer) {
        for (const client of webSocketServer.clients) client.close(1001, 'voice bridge closing');
        webSocketServer.close();
      }
      if (bridgeServer) await new Promise((resolve) => bridgeServer.close(() => resolve()));
      if (daemon?.proc && !daemon.proc.killed) {
        try { daemon.proc.stdin.write(`${JSON.stringify({ id: randomUUID(), op: 'close' })}\n`); } catch { /* process may have exited */ }
        daemon.proc.kill();
      }
      if (installer?.proc && !installer.proc.killed) installer.proc.kill();
      rejectPending(new Error('Voice controller stopped'));
      bridgeServer = null;
      webSocketServer = null;
      bridgeUrl = null;
    },
  };
}

module.exports = {
  DEFAULT_MLX_MODEL,
  DEFAULT_WHISPER_MODEL,
  MAX_FRAME_BYTES,
  MAX_UTTERANCE_BYTES,
  createVoiceController,
  exitIssue,
  isInstallableIssue,
  isMatchingToken,
  isTrustedRenderer,
  macosSupportsMlx,
  readManagedSttProfile,
  pythonMissingIssue,
  pythonRuntimeCandidates,
  resolvePythonRuntime,
  resolvePythonRuntimes,
  selectedSttEngine,
  sttInstallEngines,
  managedSttRuntime,
  includeManagedSttRuntime,
  stablePartial,
  startupIssue,
  voiceResultIsCurrent,
  writeManagedSttProfile,
};
