// Electron-main-side controller for the cua-driver service (Stage C).
// Owns the utilityProcess lifecycle (spawn/respawn-on-crash/terminate) and
// derives the session key from a verified identity, but never handles
// captured content itself -- that lives entirely inside the utility process
// (electron/cua-driver-service.mjs), which is crash-isolated from this
// process and from any BrowserWindow.
//
// Dependency-injected (`forkUtilityProcess`, `resolveInstall`) so this module
// is testable with a fake utility process, matching this repo's other
// controller factories in this repository.

'use strict';

const { resolveSessionPolicy } = require('./cua-driver-policy');

const DEFAULT_CALL_TIMEOUT_MS = 15000;
// Headroom above the requested driver-action timeoutMs: that value bounds how
// long the *action itself* (e.g. a `wait`) takes inside the service, not the
// IPC round trip to reach it. Reusing it verbatim as the outer transport
// timeout means the two deadlines race by design and the outer one usually
// loses. The IPC layer needs its own, larger budget.
const IPC_ROUND_TRIP_HEADROOM_MS = 5000;
const RESPAWN_BACKOFF_MS = 1000;
const MAX_RESPAWNS_PER_MINUTE = 5;

class CuaDriverControllerError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'CuaDriverControllerError';
    this.code = code;
  }
}

function controllerError(message, code) {
  throw new CuaDriverControllerError(message, code);
}

/**
 * Derived only from a verified identity (doc section 5.3): provider, slug,
 * and sessionId, unambiguously joined via JSON-array encoding rather than a
 * delimited string, so no field value can ever collide with a separator.
 */
function sessionKeyFor(identity) {
  return JSON.stringify([identity.provider, identity.slug, identity.sessionId]);
}

/**
 * @param {object} options
 * @param {() => { installed: boolean, driverExecutable: string | null }} options.resolveInstall
 * @param {string} options.launchToken unused directly here; accepted so callers can pass the same token bundle used to authenticate the loopback bridge, keeping one source of truth at the call site.
 * @param {string} options.logDir
 * @param {(entry: string, extra?: object) => void} [options.logger]
 * @param {(entry: string, args: string[], opts: object) => { postMessage: Function, on: Function, kill: Function, pid?: number }} [options.forkUtilityProcess]
 * @param {string} [options.serviceModulePath]
 * @param {() => boolean} [options.resolveMutationEnabled] Stage F flag, read
 *   fresh on every spawn (not frozen at controller-creation time) so an
 *   operator can flip it without restarting Cortex, only the driver service.
 * @param {string} [options.socketPath] Where the embedded driver daemon
 *   listens. Optional, and deliberately omitted on Windows: the transport there
 *   is a named pipe, not a filesystem socket, and the SDK mints a per-launch
 *   `\\.\pipe\cua-<pid>-<generation>` name of its own when this is absent.
 *   The driver runs as a child of *this* process via
 *   `EmbeddedCuaDriverHost` (@trycua/cua-driver), which is the vendor's
 *   documented way for a desktop app to host the driver: the daemon inherits
 *   Electron's macOS TCC responsibility chain, so the Accessibility and
 *   Screen Recording grants the user gives Cortex are the ones that apply.
 *   Launching through `open`/LaunchServices instead -- as this controller
 *   previously did -- puts the child outside that chain and cannot lend the
 *   app's grants to it.
 * @param {string} [options.hostBundleId] Bundle identifier the driver reports
 *   as its TCC host. Must be the real bundle id of the running app.
 * @param {(options: object) => object} [options.createEmbeddedHost]
 */
function createCuaDriverController({
  resolveInstall,
  launchToken,
  logDir,
  logger = () => {},
  forkUtilityProcess,
  serviceModulePath = require('node:path').join(__dirname, 'cua-driver-service.mjs'),
  resolveMutationEnabled = () => false,
  socketPath,
  driverRoot,
  hostBundleId,
  createEmbeddedHost = defaultCreateEmbeddedHost,
  resolvePids = defaultResolvePids,
} = {}) {
  if (typeof resolveInstall !== 'function') {
    throw new TypeError('createCuaDriverController requires resolveInstall().');
  }
  const fork = forkUtilityProcess || defaultForkUtilityProcess;

  const daemon = hostBundleId
    ? createEmbeddedHostManager({ socketPath, hostBundleId, driverRoot, resolvePids, createEmbeddedHost, log })
    : null;

  let child = null;
  let childReady = null;
  const pending = new Map();
  let nextRequestId = 1;
  let respawnTimestamps = [];
  let disposed = false;

  function log(entry, extra) {
    try { logger(entry, extra); } catch { /* logging must never break the controller */ }
  }

  function rejectAllPending(code, message) {
    for (const [, resolvers] of pending) resolvers.reject(new CuaDriverControllerError(message, code));
    pending.clear();
  }

  function onChildExit(exitCode) {
    log('cua-driver service exited', { exitCode });
    rejectAllPending('cua_service_crashed', 'The computer-use driver service stopped unexpectedly.');
    child = null;
    childReady = null;
  }

  function onChildMessage(message) {
    const requestId = message && message.requestId;
    if (requestId === undefined || requestId === null) return;
    const resolvers = pending.get(requestId);
    if (!resolvers) return;
    pending.delete(requestId);
    resolvers.resolve(message);
  }

  function withinRespawnBudget() {
    const now = Date.now();
    respawnTimestamps = respawnTimestamps.filter((ts) => now - ts < 60000);
    if (respawnTimestamps.length >= MAX_RESPAWNS_PER_MINUTE) return false;
    respawnTimestamps.push(now);
    return true;
  }

  async function ensureChild() {
    if (disposed) controllerError('The computer-use driver controller has been disposed.', 'controller_disposed');
    if (child) return child;
    if (childReady) return childReady;
    const install = resolveInstall();
    if (!install || !install.installed || !install.driverExecutable) {
      controllerError('The computer-use driver is not installed.', 'not_installed');
    }
    if (!withinRespawnBudget()) {
      controllerError('The computer-use driver service is crash-looping.', 'cua_service_crash_loop');
    }
    childReady = (async () => {
      const connection = daemon ? await daemon.ensureRunning(install) : null;
      await new Promise((resolve) => setTimeout(resolve, respawnTimestamps.length > 1 ? RESPAWN_BACKOFF_MS : 0));
      const spawned = fork(serviceModulePath, [], {
        env: {
          CUA_DRIVER_EXECUTABLE: install.driverExecutable,
          CUA_DRIVER_MUTATION_ENABLED: resolveMutationEnabled() === true ? '1' : '0',
          // The embedded host tells us how to reach the daemon it started --
          // command, args and environment -- rather than us reconstructing an
          // `mcp --embedded --socket <path>` line by hand. That indirection is
          // the point: the invocation is the driver's own contract, so it
          // cannot drift when the pinned driver version moves.
          ...(connection ? { CUA_DRIVER_MCP_CONNECTION: JSON.stringify(connection.mcp) } : {}),
        },
        serviceName: 'cua-driver',
        stdio: 'pipe',
      });
      spawned.on('exit', onChildExit);
      spawned.on('message', onChildMessage);
      child = spawned;
      return spawned;
    })();
    try {
      return await childReady;
    } finally {
      childReady = null;
    }
  }

  async function send(message, timeoutMs) {
    const current = await ensureChild();
    const requestId = nextRequestId;
    nextRequestId += 1;
    const response = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new CuaDriverControllerError('The computer-use driver call timed out.', 'cua_call_timeout'));
      }, timeoutMs);
      pending.set(requestId, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      current.postMessage({ ...message, requestId });
    });
    if (!response.ok) {
      controllerError(response.message || 'The computer-use driver call failed.', response.code || 'cua_service_error');
    }
    return response.result;
  }

  /** identity must already be the output of requireCuaSessionKey(); this function never re-derives it from untrusted input. */
  async function call(identity, options) {
    const opts = options || {};
    const key = sessionKeyFor(identity);
    const actionTimeoutMs = opts.timeoutMs || DEFAULT_CALL_TIMEOUT_MS;
    return send(
      {
        type: 'call',
        key,
        action: opts.action,
        mode: opts.mode,
        timeoutMs: opts.timeoutMs,
        pid: opts.pid,
        onScreenOnly: opts.onScreenOnly,
        windowId: opts.windowId,
        deliveryMode: opts.deliveryMode,
        // Stage F mutation args. `keyCombo`, not `key` -- this envelope's
        // `key` field above is the session identity, and the two must never
        // collide in one flat wire object.
        x: opts.x,
        y: opts.y,
        elementToken: opts.elementToken,
        button: opts.button,
        count: opts.count,
        text: opts.text,
        keyCombo: opts.keyCombo,
        amount: opts.amount,
        axis: opts.axis,
        fromX: opts.fromX,
        fromY: opts.fromY,
        toX: opts.toX,
        toY: opts.toY,
        durationMs: opts.durationMs,
        steps: opts.steps,
      },
      actionTimeoutMs + IPC_ROUND_TRIP_HEADROOM_MS,
    );
  }

  /** Main-process only (Jarvis Live): one input on the main screen. No bridge route reaches this. */
  async function desktop(tool, args) {
    return send({ type: 'desktop', key: 'jarvis-live', tool, args }, DEFAULT_CALL_TIMEOUT_MS + IPC_ROUND_TRIP_HEADROOM_MS);
  }

  const installed = () => resolveInstall()?.installed === true;

  /** Releases exactly the caller's own verified session; never another identity's. */
  async function release(identity) {
    if (!child) return { released: false };
    const key = sessionKeyFor(identity);
    try {
      return await send({ type: 'release', key }, 5000);
    } catch (error) {
      // Best-effort: a release call that races a service crash is not an error.
      log('cua-driver release failed', { code: error.code });
      return { released: false };
    }
  }

  async function status() {
    if (!child) return { running: false, sessions: 0 };
    try {
      const result = await send({ type: 'status' }, 5000);
      return { running: true, ...result };
    } catch {
      return { running: false, sessions: 0 };
    }
  }

  async function dispose() {
    disposed = true;
    rejectAllPending('controller_disposed', 'The computer-use driver controller has been disposed.');
    if (child) {
      const current = child;
      child = null;
      try {
        current.postMessage({ type: 'shutdown', requestId: nextRequestId });
        nextRequestId += 1;
      } catch { /* best effort */ }
      try { current.kill(); } catch { /* best effort */ }
    }
    // Best-effort: the daemon is Cortex's own managed instance (its own
    // socketPath), launched independently of the per-session utility
    // process above, so it needs its own teardown even when `child` was
    // never created (e.g. the app quits before any turn ever used Computer).
    if (daemon) await daemon.stop();
  }

  return { call, desktop, installed, release, status, dispose, _sessionKeyFor: sessionKeyFor };
}

function defaultForkUtilityProcess(modulePath, args, options) {
  const { utilityProcess } = require('electron');
  return utilityProcess.fork(modulePath, args, {
    env: { ...process.env, ...options.env },
    stdio: options.stdio || 'inherit',
    serviceName: options.serviceName,
  });
}

const DAEMON_START_TIMEOUT_MS = 15000;
const DAEMON_SHUTDOWN_TIMEOUT_MS = 5000;

/**
 * Lifecycle for the embedded cua-driver daemon, hosted by
 * `EmbeddedCuaDriverHost` from @trycua/cua-driver. One daemon per Cortex
 * launch, independent of the per-session utility process / MCP clients that
 * talk to it.
 *
 * The host owns readiness, restart detection (`connection.generation`) and
 * teardown, so this manager no longer probes a socket, removes stale socket
 * files, or shells out to `open` and `stop` -- all of which were Cortex
 * reimplementing daemon lifecycle against CLI flags that could drift with the
 * pinned driver version.
 */
function createEmbeddedHostManager({ socketPath, hostBundleId, driverRoot, resolvePids, createEmbeddedHost, log }) {
  let host = null;
  let connection = null;
  let starting = null;
  let launchTimestamps = [];

  function withinLaunchBudget() {
    const now = Date.now();
    launchTimestamps = launchTimestamps.filter((ts) => now - ts < 60000);
    if (launchTimestamps.length >= MAX_RESPAWNS_PER_MINUTE) return false;
    launchTimestamps.push(now);
    return true;
  }

  /** Bounded mode when the user has authored a session policy, standard mode
   * otherwise. A malformed policy must not silently fall back to standard --
   * that would quietly widen authority the user asked to narrow -- so
   * resolveSessionPolicy throws and the launch fails instead. */
  function policyOptions() {
    if (!driverRoot) return null;
    return resolveSessionPolicy({ driverRoot, resolvePids, log });
  }

  /** `install` is the caller's already-resolved resolveInstall() result -- never re-resolved here. */
  async function ensureRunning(install) {
    if (connection) return connection;
    if (starting) return starting;
    starting = (async () => {
      if (!withinLaunchBudget()) {
        controllerError('The computer-use driver daemon is crash-looping.', 'cua_daemon_crash_loop');
      }
      // Resolved per launch, not per controller: a bounded policy scopes
      // desktop resources by concrete pid, so it must be minted against the
      // processes that are live right now.
      const policy = policyOptions();
      log('cua-driver embedded daemon starting', { socketPath, bounded: !!policy, hostBundleId });
      host = await createEmbeddedHost({
        // The bare CLI binary, not the copy inside CuaDriver.app: the daemon
        // is our child now and gets its identity from hostBundleId.
        binaryPath: install.driverBinary || install.driverExecutable,
        hostBundleId,
        socketPath,
        sessionPolicyPath: policy ? policy.policyPath : undefined,
        bounded: !!policy,
      });
      connection = await host.start();
      log('cua-driver embedded daemon ready', {
        pid: connection?.pid,
        generation: connection?.generation,
        driverVersion: connection?.driverVersion,
      });
      return connection;
    })();
    try {
      return await starting;
    } catch (error) {
      host = null;
      connection = null;
      throw error;
    } finally {
      starting = null;
    }
  }

  async function stop() {
    const current = host;
    host = null;
    connection = null;
    if (!current) return;
    try {
      await current.stop();
    } catch (err) {
      log('cua-driver daemon stop failed', { error: err?.message });
    } finally {
      // UniFFI objects hold a Rust-side handle that the JS GC does not free.
      try { current.uniffiDestroy(); } catch { /* teardown must not block quit */ }
    }
  }

  return { ensureRunning, stop, connection: () => connection };
}

/**
 * Entry specifier for @trycua/cua-driver that keeps its native dylib on a
 * real filesystem path. Inside a packaged app the bare specifier resolves
 * into app.asar; the driver's resolver then builds the dylib path from that
 * `import.meta.url` and dlopen fails because libraries cannot load from
 * inside an asar archive. The asarUnpack copy has the identical layout, so
 * importing it by file URL makes every relative resolution land on real
 * files. Dev and unpackaged layouts fall back to the bare specifier.
 */
function cuaDriverPackageSpecifier() {
  try {
    const path = require('node:path');
    const fs = require('node:fs');
    const { pathToFileURL } = require('node:url');
    const resourcesPath = typeof process.resourcesPath === 'string' ? process.resourcesPath : '';
    if (resourcesPath) {
      const entry = path.join(
        resourcesPath, 'app.asar.unpacked', 'node_modules',
        '@trycua', 'cua-driver', 'dist', 'index.js',
      );
      if (fs.existsSync(entry)) return pathToFileURL(entry).href;
    }
  } catch { /* fall through to the bare specifier */ }
  return '@trycua/cua-driver';
}

/**
 * Real `EmbeddedCuaDriverHost`. @trycua/cua-driver is ESM-only (no CJS export
 * condition), so this main-process CommonJS module has to reach it through a
 * dynamic import -- hence the async factory. Importing lazily also means
 * requiring this module, in tests or on a platform whose optional native
 * package is absent, never pulls in the native addon.
 */
async function defaultCreateEmbeddedHost({ binaryPath, hostBundleId, socketPath, sessionPolicyPath, bounded }) {
  const { EmbeddedCuaDriverHost, EmbeddedPermissionMode } = await import(cuaDriverPackageSpecifier());
  return EmbeddedCuaDriverHost.withOptions({
    binaryPath,
    hostBundleId,
    socketPath,
    capabilityManifestPath: sessionPolicyPath,
    permissionMode: bounded ? EmbeddedPermissionMode.Bounded : EmbeddedPermissionMode.Standard,
    // The daemon refuses to start in bounded mode without this trusted-startup
    // acknowledgement. Safe to assert precisely because Cortex, not the model,
    // authored the policy file being approved.
    approveCapabilityManifest: !!bounded,
    approveSessionPolicy: false, // Deprecated SDK alias.
    noOverlay: false,
    captureStderr: false,
    dangerouslyBypassApprovals: false,
    startupTimeoutMs: BigInt(DAEMON_START_TIMEOUT_MS),
    shutdownTimeoutMs: BigInt(DAEMON_SHUTDOWN_TIMEOUT_MS),
    // Same allowlist discipline as the utility process's own driver env: the
    // daemon is a child of Electron now, so it would otherwise inherit every
    // provider credential in this process's environment.
    environment: buildSanitizedDaemonEnv(process.env),
    inheritStderr: false,
  });
}

/**
 * Independent CJS copy of electron/cua-driver-service.mjs's
 * buildSanitizedDriverEnv (D2: each runtime/trust boundary keeps its own copy
 * rather than sharing a module across them). Shaped as the SDK's
 * `EmbeddedEnvironmentVariable` records rather than a plain object.
 */
const CUA_DAEMON_ALLOWED_ENV_KEYS = Object.freeze([
  'PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'USER',
  'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'XAUTHORITY',
  'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT',
]);

function buildSanitizedDaemonEnv(sourceEnv) {
  const env = CUA_DAEMON_ALLOWED_ENV_KEYS
    .filter((name) => sourceEnv[name] !== undefined)
    .map((name) => ({ name, value: sourceEnv[name] }));
  // Let the pinned driver fall back to /usr/sbin/screencapture -l for the
  // same window after its 3s ScreenCaptureKit deadline. Keep identity,
  // consent and screenshot scaling inside the driver.
  if (process.platform === 'darwin') env.push({ name: 'CUA_DRIVER_DISABLE_SCREENCAPTURE', value: '0' });
  return env;
}

/**
 * Live pids for one session-policy application identity.
 *
 * The identity vocabulary is platform-shaped, and so is the lookup. An
 * `executable` identity works everywhere: `pgrep -x` on POSIX and `tasklist`
 * filtered by image name on Windows, both matching the basename exactly. A
 * `bundleId` identity is a macOS concept with no Windows equivalent -- there is
 * no registry of running processes keyed by bundle id -- so on Windows it
 * resolves to no pids at all.
 *
 * Contributing no pid is the safe direction: bounded mode grants window scope
 * only for the pids named here, so an unresolvable identity narrows authority
 * rather than widening it.
 */
function defaultResolvePids({ bundleId, executable }) {
  const { execFileSync } = require('node:child_process');
  const path = require('node:path');
  const read = (command, args) => {
    try {
      return execFileSync(command, args, { encoding: 'utf8', timeout: 5000 });
    } catch {
      // A non-zero exit just means "no match"; an absent policy app is not an
      // error, it simply contributes no pid and so grants no window scope.
      return '';
    }
  };
  if (process.platform === 'win32') {
    if (!executable) return [];
    // /NH drops the header row and /FO CSV keeps the pid in a fixed column even
    // when the image name itself contains spaces.
    const listing = read('tasklist', ['/FI', `IMAGENAME eq ${path.basename(executable)}`, '/FO', 'CSV', '/NH']);
    return parseTasklistPids(listing);
  }
  if (executable) {
    return read('pgrep', ['-x', path.basename(executable)])
      .split('\n').map((line) => Number.parseInt(line.trim(), 10)).filter((pid) => Number.isInteger(pid) && pid > 0);
  }
  if (!bundleId) return [];
  // One `lsappinfo list` pass carries both fields per entry, in this order:
  //   N) "Name" ASN:0x0-0x1001:
  //       bundleID="com.example.app"
  //       pid = 410 type="UIElement" ...
  // so track the bundleID last seen and attribute the next `pid =` to it.
  // (`lsappinfo info -only bundleid,pid <asn>` per process would be one exec
  // per running app -- hundreds -- on a path that blocks daemon startup.)
  return parseLsAppInfoPids(read('lsappinfo', ['list']), bundleId);
}

/**
 * `tasklist /FO CSV /NH` rows look like:
 *   "chrome.exe","4784","Console","1","250,144 K"
 * The pid is the second quoted field. A no-match run prints an INFO line
 * instead of CSV rows, which parses to no pids.
 */
function parseTasklistPids(listing) {
  const pids = [];
  for (const line of String(listing).split('\n')) {
    const match = /^"[^"]*","(\d+)"/.exec(line.trim());
    if (!match) continue;
    const value = Number.parseInt(match[1], 10);
    if (Number.isInteger(value) && value > 0 && !pids.includes(value)) pids.push(value);
  }
  return pids;
}

function parseLsAppInfoPids(listing, bundleId) {
  const pids = [];
  let current = null;
  for (const line of String(listing).split('\n')) {
    const bundle = /^\s*bundleID="([^"]*)"/.exec(line);
    if (bundle) { current = bundle[1]; continue; }
    const pid = /^\s*pid\s*=\s*(\d+)/.exec(line);
    if (pid && current === bundleId) {
      const value = Number.parseInt(pid[1], 10);
      if (Number.isInteger(value) && value > 0 && !pids.includes(value)) pids.push(value);
    }
  }
  return pids;
}

module.exports = {
  createCuaDriverController,
  CuaDriverControllerError,
  sessionKeyFor,
  defaultResolvePids,
  parseLsAppInfoPids,
  parseTasklistPids,
  buildSanitizedDaemonEnv,
  cuaDriverPackageSpecifier,
};
