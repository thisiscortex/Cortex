#!/usr/bin/env node
// Launches Next.js dev server and Electron together, and ensures both are
// fully killed (including grandchild processes) when Ctrl+C is pressed.

const { spawn, spawnSync } = require('child_process');
const { nextDevBundlerArgs } = require('./next-dev-bundler.cjs');
const { randomBytes, randomUUID } = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const { createElectronDevLauncherShutdown } = require('../electron/dev-shutdown');
const { LAUNCHER_SHUTDOWN_SIGNALS, childExitCode, localBinLaunch } = require('./electron-dev-platform');
const {
  applyCheckoutLocalLaunchProfile,
  prepareLocalConciergeDevLaunchPreset,
  readCheckoutLocalLaunchProfile,
  resolveLocalConciergeDevLaunchPreset,
} = require('./local-concierge-dev-launch-preset');
const { cleanNextEnvironment } = require('./next-clean-env.cjs');
const { pruneSelectedWindowsDevelopmentCache } = require('./electron-dev-cache.cjs');

const isWin = process.platform === 'win32';
const HOST = '127.0.0.1';
// The wrapper's zsh `${0:A}` resolves symlinks before it reports the fixed
// generated guard path. Canonicalize here too so a symlinked checkout has one
// identical guard/root identity across the Node launcher and shell preflight.
const ROOT = fs.realpathSync(path.resolve(__dirname, '..'));
const FAST_PRODUCTION_RENDERER = process.env.CORTEX_DEV_RENDERER_MODE === 'production';
if (process.env.CORTEX_DEV_RENDERER_MODE && !FAST_PRODUCTION_RENDERER) {
  throw new Error('CORTEX_DEV_RENDERER_MODE must be "production" when set.');
}
const BIN = path.join(ROOT, 'node_modules', '.bin');
const {
  applyProductEnvironment,
  resolveProductProfile,
  stateDirectoryForProductName,
} = require('../electron/product-profile');
const activeProductProfile = resolveProductProfile({
  cwd: ROOT,
  configuredIdentity: require('../package.json').build,
});
applyProductEnvironment(activeProductProfile);
const { productPortRange } = require('../lib/product/port-policy');
const DEVELOPMENT_PORT_RANGE = productPortRange(activeProductProfile, 'desktop', 'development');
// On macOS/POSIX, the `.bin/electron` entry is a Node shim whose child is the
// actual Electron main process. Signalling that shim does not forward SIGTERM
// on macOS, so retain the package-resolved native executable as the lifecycle
// owner. Windows uses the platform-total local-bin resolver below instead.
const ELECTRON_EXECUTABLE = require('electron');
require('./build-notification-permission.cjs').buildNotificationPermission();
require('./build-mac-keyboard.cjs').buildMacKeyboard();
require('./build-audio-switch.cjs').buildAudioSwitch();
require('./build-audio-switch.cjs').buildBannerText();
require('./build-audio-switch.cjs').buildCallUiProbe();
require('./build-claude-desktop-bridge.cjs').buildClaudeDesktopBridge();
if (typeof ELECTRON_EXECUTABLE !== 'string'
  || !path.isAbsolute(ELECTRON_EXECUTABLE)
  || !fs.existsSync(ELECTRON_EXECUTABLE)) {
  throw new Error('Could not resolve the Electron development executable.');
}
// macOS reads the menu-bar name from the bundle, so launch a copy of
// Electron.app named and iconed after the product profile (see the module).
const LAUNCH_ELECTRON_EXECUTABLE = require('./electron-dev-branded-app.cjs').prepareBrandedElectronApp({
  root: ROOT,
  electronExecutable: ELECTRON_EXECUTABLE,
  profile: activeProductProfile,
});
if (!FAST_PRODUCTION_RENDERER) {
  // The worker refuses a parser whose source digest changed after its ignored
  // artifact was built. Fast mode owns an immutable build + asset snapshot.
  const parserBuild = spawnSync(process.execPath, [path.join(ROOT, 'build-session-transcript-parser.mjs')], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (parserBuild.error || parserBuild.status !== 0) {
    console.error('[electron:dev] Session transcript parser artifact build failed.');
    process.exit(parserBuild.status || 1);
  }
}

// Development is scoped to the checkout being launched. Never consult the
// installed app's ~/.cortex-ai-sessions-w3i.env here: it may name another checkout
// or a replaceable Cortex Builder clone. Explicit shell overrides still win.
function resolveSharedProjectDir() {
  const candidates = [
    process.env.CORTEX_PROJECT_DIR,
    (() => {
      try {
        const match = fs.readFileSync(path.join(ROOT, '.env'), 'utf8').match(/^\s*CORTEX_PROJECT_DIR\s*=\s*["']?([^\r\n"']+)["']?\s*$/m);
        return match?.[1]?.trim() || '';
      } catch { return ''; }
    })(),
    ROOT,
  ];
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) || ROOT;
}

const SHARED_PROJECT_DIR = resolveSharedProjectDir();
const DEVELOPMENT_DATA_DIR = path.join(
  os.homedir(),
  stateDirectoryForProductName(`${activeProductProfile.productName} Development`),
);

// An installed Call Assistant grants the Local Concierge gates. Apply it to
// this launch's private environment before the development-preset resolver or
// child environment snapshots it. In development this launcher—not
// electron/main.js—mints the native host URL/token for the exact Next/Electron
// sibling pair; applying a grant after that snapshot would expose the MCP but
// leave automatic dialing unable to reach the host. Shell values are already
// present in this clone and therefore still win.
const callAssistantLaunchEnvironment = { ...process.env };
{
  const { applyCallAssistantGrant } = require('../electron/call-assistant-grant');
  const granted = applyCallAssistantGrant({
    projectDir: SHARED_PROJECT_DIR,
    env: callAssistantLaunchEnvironment,
    isPackaged: false,
  });
  if (granted.length > 0) {
    console.log(`[electron:dev] Call Assistant grant applied to ${granted.length} Local Concierge gate(s).`);
  }
}

// A local, ignored preset lets the owner use the known-good Phone development
// path with the ordinary command. It still runs the same read-only inventory /
// contention preflight as the explicit wrapper before either child exists, and
// it never persists the per-launch native-host credentials minted below.
let localConciergeDevPresetEnvironment = Object.freeze({});
let localConciergeLaunchEnvironment = callAssistantLaunchEnvironment;
try {
  // `bun run` does not consistently pass .env.local to a Node package script.
  // Read only this named, non-secret selector instead of loading a generic env
  // file or copying any credential into either child.
  localConciergeLaunchEnvironment = applyCheckoutLocalLaunchProfile({
    environment: callAssistantLaunchEnvironment,
    localProfile: readCheckoutLocalLaunchProfile({
      filePath: path.join(ROOT, '.env.local'),
    }),
  });
  const localConciergeDevPreset = resolveLocalConciergeDevLaunchPreset({
    environment: localConciergeLaunchEnvironment,
    platform: process.platform,
    nodeEnv: process.env.NODE_ENV,
  });
  if (localConciergeDevPreset) {
    localConciergeDevPresetEnvironment = prepareLocalConciergeDevLaunchPreset({
      preset: localConciergeDevPreset,
      root: ROOT,
      environment: localConciergeLaunchEnvironment,
      launcherPid: process.pid,
    });
    console.log('[electron:dev] Local Concierge macOS Phone/BlackHole development preset is ready.');
  }
} catch (error) {
  console.error(`[electron:dev] ${error?.message || 'Local Concierge development preset failed.'}`);
  process.exit(error?.exitCode || 1);
}

const launchEnvironment = {
  ...localConciergeLaunchEnvironment,
  ...localConciergeDevPresetEnvironment,
};

function resolvePort(raw) {
  if (raw === undefined || raw === '') return null;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`[electron:dev] Invalid PORT=${JSON.stringify(raw)}. Use an integer from 1 to 65535.`);
    process.exit(1);
  }
  return port;
}

const EXPLICIT_PORT = resolvePort(process.env.PORT);
let PORT = EXPLICIT_PORT ?? DEVELOPMENT_PORT_RANGE[0];

const LOCAL_CONCIERGE_PHONE_HANDOFF_DEV = (
  (process.platform === 'darwin'
    && launchEnvironment.CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF === '1')
  || (process.platform === 'win32'
    && launchEnvironment.CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF === '1')
)
  && launchEnvironment.CORTEX_LOCAL_CONCIERGE_ENABLED === '1'
  && launchEnvironment.CORTEX_LOCAL_CONCIERGE_UI === '1'
  && launchEnvironment.CORTEX_LOCAL_CONCIERGE_DIRECT_CALL === '1'
  && launchEnvironment.CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL === '1'
  && launchEnvironment.CORTEX_LOCAL_CONCIERGE_DEV_ASSISTED_HANDOFF === '1';

const baseEnv = {
  ...cleanNextEnvironment(launchEnvironment, 'dev'),
  PORT: String(PORT),
  NODE_ENV: 'development',
  CORTEX_ELECTRON_DEV_INSTANCE: '1',
  APP_PRODUCT_ID: activeProductProfile.id,
  NEXT_PUBLIC_APP_PRODUCT_ID: activeProductProfile.id,
  APP_BROWSER_PARTITION: activeProductProfile.browserPartition,
  APP_BROWSER_NAME: activeProductProfile.browserName,
  CORTEX_PROJECT_DIR: SHARED_PROJECT_DIR,
  ELECTRON_CLAUDE_DESKTOP_HOST_TOKEN: randomBytes(32).toString('hex'),
  ELECTRON_CLAUDE_DESKTOP_HOOK_TOKEN: randomBytes(32).toString('hex'),
  // Ships on by default (see electron/main.js) — mirrored here so a plain
  // `bun electron:dev` matches the packaged app instead of needing this
  // exported by hand. An explicit shell value (including to disable it)
  // still wins.
  CORTEX_CHAT_HUD: process.env.CORTEX_CHAT_HUD ?? '1',
  // Shared only by the two children from this launch. The Next server uses it
  // to authenticate fixed web-history reads against Electron's loopback bridge.
  ELECTRON_WEB_CONVERSATION_TOKEN: randomUUID(),
  // Product-scoped token for the AI Trader MCP -> Electron bridge. It is never
  // exposed to the renderer or persisted beyond this desktop launch.
  ELECTRON_AI_TRADER_TOKEN: randomUUID(),
  // A distinct token authenticates Electron main to private AI Trader Next
  // routes. It is deliberately unavailable to both renderer preloads.
  ELECTRON_AI_TRADER_UI_TOKEN: randomUUID(),
  // Electron main writes this only into the internal browser's scoped monitor
  // cookie; it is never included in a browser URL or renderer preload.
  ELECTRON_AI_TRADER_MONITOR_TOKEN: randomUUID(),
  ELECTRON_CHAT_LOCK_TOKEN: randomBytes(32).toString('hex'),
  // Development Next is not an Electron utilityProcess, so it has no private
  // parentPort for the Google vault key. Electron main delivers the key to this
  // launch's Next over loopback with this per-launch token instead.
  ELECTRON_GOOGLE_VAULT_TOKEN: randomBytes(32).toString('hex'),
  ELECTRON_HOST_QUIT_TOKEN: randomBytes(32).toString('hex'),
  ELECTRON_TASK_NOTIFICATION_TOKEN: randomBytes(32).toString('hex'),
  ELECTRON_INSTALLED_APPS_TOKEN: randomBytes(32).toString('hex'),
  // Launch-only signer for provider -> Cortex Internal Browser capabilities.
  // Both Next and Electron inherit it; it is never persisted.
  CORTEX_BROWSER_CAPABILITY_SECRET: randomUUID(),
  // The CRM listener uses a per-launch free port selected before either child
  // starts, because development Next is an older sibling of Electron rather
  // than an Electron-owned utility process.
  ELECTRON_COMP_CRM_HOST_TOKEN: randomBytes(32).toString('hex'),
  ELECTRON_APP_APPROVAL_TOKEN: randomBytes(32).toString('hex'),
  ELECTRON_NOTIFICATION_SETTINGS_TOKEN: randomBytes(32).toString('hex'),
  ELECTRON_SWEET_DASHBOARD_BRIDGE_TOKEN: randomBytes(32).toString('hex'),
  ELECTRON_SESSION_OPEN_TOKEN: randomBytes(32).toString('hex'),
  ELECTRON_COMP_CRM_DESKTOP: '1',
  // Next starts before Electron, so the exact computer-control address is
  // allocated below and shared with both children alongside this token.
  ELECTRON_COMPUTER_CONTROL_TOKEN: randomUUID(),
  // Keep mutable W3I state separate from a concurrently running packaged app.
  // Provider homes such as ~/.codex remain provider-owned and shared, so the
  // development app can still inspect the same local sessions. Pinning this
  // also keeps both dev children on one directory: left unset, Next and
  // Electron's /cua/* bridge disagree on where per-app state lives.
  CORTEX_DATA_DIR: DEVELOPMENT_DATA_DIR,
  // Same rationale again: lib/cua/mcp-authorization.ts mints the
  // CC_SESSION_KEY HMAC in the Next process, electron/cua-session-key.js
  // verifies it in the Electron process. Both sides fall back to minting
  // their own random secret (`||=`) when unset, which in dev's split-process
  // setup means two different secrets and every session key failing
  // verification with `cua_session_invalid`. Pre-seed so both processes
  // read the one value.
  CORTEX_CUA_MCP_SECRET: randomUUID(),
};
// Both dev children use this app's own Claude login, as the packaged app does.
require('../electron/claude-login-store').applyClaudeLoginStore(baseEnv, baseEnv.CORTEX_DATA_DIR);
// A normal development launch must not inherit an arbitrary native listener
// from the parent shell. The only dev exception is the deliberately explicit
// macOS Continuity handoff gate below, whose host URL/token/key are minted for
// this exact pair of Next/Electron siblings before either one starts.
if (!LOCAL_CONCIERGE_PHONE_HANDOFF_DEV && !isWin) {
  delete baseEnv.ELECTRON_LOCAL_CONCIERGE_HOST_URL;
  delete baseEnv.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN;
  delete baseEnv.ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY;
}
// Codex/VS Code extension hosts can export this so Electron behaves like plain
// Node. That makes `require('electron').app` undefined in the main process.
delete baseEnv.ELECTRON_RUN_AS_NODE;

function spawnGroup(cmd, args, extraEnv = {}, windowsVerbatimArguments = false) {
  return spawn(cmd, args, {
    env: { ...baseEnv, ...extraEnv },
    cwd: ROOT,
    stdio: 'inherit',
    detached: !isWin,
    windowsVerbatimArguments,
  });
}

function killGroup(child) {
  if (!child?.pid) return Promise.resolve();
  if (!isWin) {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { }
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    try {
      const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.once('error', () => resolve());
      killer.once('exit', () => resolve());
    } catch {
      resolve();
    }
  });
}

let nextProc = null;
let electronProc = null;
const shutdownCoordinator = createElectronDevLauncherShutdown({
  getElectronProcess: () => electronProc,
  getNextProcess: () => nextProc,
  // A positive PID targets Electron main only. Its renderer/helper process
  // group must stay alive until main has awaited Local Concierge cleanup.
  signalElectronMain: (child) => process.kill(child.pid, 'SIGTERM'),
  killGroup,
  exit: (code) => process.exit(code),
});

function shutdown(exitCode = 0) {
  return shutdownCoordinator.shutdown(exitCode);
}

for (const [signal, exitCode] of Object.entries(LAUNCHER_SHUTDOWN_SIGNALS)) {
  process.on(signal, () => { void shutdown(exitCode); });
}

// The readiness probe below can connect to any listener, not necessarily this
// launch's Next child. Fail before spawning so Electron never attaches to a
// stale server when the selected development port is occupied.
function portAvailabilityError(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', (error) => resolve(error));
    probe.listen(port, HOST, () => {
      probe.close(() => resolve(null));
    });
  });
}

async function selectDevelopmentPort() {
  for (let port = DEVELOPMENT_PORT_RANGE[0]; port <= DEVELOPMENT_PORT_RANGE[1]; port += 1) {
    const error = await portAvailabilityError(port);
    if (!error) return port;
    if (error.code !== 'EADDRINUSE') throw error;
  }
  throw new Error(
    `No free ${activeProductProfile.marketingName} development port exists from `
      + `${DEVELOPMENT_PORT_RANGE[0]} to ${DEVELOPMENT_PORT_RANGE[1]}.`,
  );
}

function allocateLoopbackPort() {
  return new Promise((resolve, reject) => {
    const reservation = net.createServer();
    reservation.once('error', reject);
    reservation.listen(0, HOST, () => {
      const address = reservation.address();
      if (!address || typeof address === 'string') {
        reservation.close();
        reject(new Error('Could not allocate the Comp AI CRM lifecycle port.'));
        return;
      }
      reservation.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}

function startNext() {
  if (FAST_PRODUCTION_RENDERER) {
    console.log('[electron:dev] Using the prebuilt production renderer (no HMR).');
  } else {
    try {
      const cacheCleanup = pruneSelectedWindowsDevelopmentCache({
        root: ROOT,
        port: PORT,
      });
      if (cacheCleanup.removed) {
        console.log(`[electron:dev] Cleared stale Windows development cache for port ${PORT}.`);
      }
    } catch (error) {
      console.error(`[electron:dev] Cannot safely clear the Windows development cache: ${error.message}`);
      process.exitCode = 1;
      return false;
    }
  }
  // Exec args are inherited by Next's forked server, not by provider CLI
  // environments (unlike injecting a global NODE_OPTIONS preload).
  const rendererArgs = FAST_PRODUCTION_RENDERER
    ? [path.join(ROOT, '.next', 'standalone', 'server.js')]
    : [require.resolve('next/dist/bin/next'), 'dev', ...nextDevBundlerArgs(), '-H', HOST, '-p', String(PORT)];
  nextProc = spawnGroup(process.execPath, [
    '--require', path.join(__dirname, 'electron-dev-diagnostics.cjs'),
    ...rendererArgs,
  ], {
    CORTEX_DEV_DIAGNOSTIC_FILE: path.join(ROOT, '.next', 'cortex-dev-errors.jsonl'),
    ...(FAST_PRODUCTION_RENDERER ? { NODE_ENV: 'production', HOSTNAME: HOST } : {}),
  });

  nextProc.on('exit', (code, signal) => {
    if (!shutdownCoordinator.shuttingDown) {
      console.log(`[electron:dev] next exited (${code}), shutting down`);
      void shutdown(childExitCode(code, signal));
    }
  });
  return true;
}

// Poll until port is open, then launch Electron
function waitForPort(retries = 60) {
  if (shutdownCoordinator.shuttingDown) return;
  const sock = new net.Socket();
  sock.setTimeout(500);
  sock.once('connect', () => {
    sock.destroy();
    console.log('[electron:dev] Next.js ready — starting Electron');
    if (isWin) {
      const launch = localBinLaunch(BIN, 'electron', ['.']);
      electronProc = spawnGroup(launch.command, launch.args, {}, launch.windowsVerbatimArguments);
    } else {
      electronProc = spawnGroup(LAUNCH_ELECTRON_EXECUTABLE, ['.']);
    }
    electronProc.on('exit', (code, signal) => {
      if (!shutdownCoordinator.shuttingDown) {
        console.log(`[electron:dev] electron exited (${code}), shutting down`);
        void shutdown(childExitCode(code, signal));
      }
    });
  });
  sock.once('error', () => {
    sock.destroy();
    if (retries <= 0) {
      console.error('[electron:dev] Next.js did not become ready — giving up');
      void shutdown(1);
      return;
    }
    setTimeout(() => waitForPort(retries - 1), 1000);
  });
  sock.connect(PORT, HOST);
}

async function main() {
  if (EXPLICIT_PORT === null) {
    try {
      PORT = await selectDevelopmentPort();
      baseEnv.PORT = String(PORT);
    } catch (error) {
      console.error(`[electron:dev] ${error.message}`);
      process.exitCode = 1;
      return;
    }
  }
  const portError = EXPLICIT_PORT === null ? null : await portAvailabilityError(PORT);
  if (portError) {
    const address = `${HOST}:${PORT}`;
    if (portError.code === 'EADDRINUSE') {
      console.error(`[electron:dev] Cannot start: ${address} is already in use.`);
      console.error('[electron:dev] Stop the existing server or choose another explicit PORT, then retry.');
    } else {
      console.error(`[electron:dev] Cannot reserve ${address}: ${portError.message}`);
    }
    process.exitCode = 1;
    return;
  }

  try {
    const observabilityPort = await allocateLoopbackPort();
    baseEnv.ELECTRON_OBSERVABILITY_URL = `http://${HOST}:${observabilityPort}`;
    baseEnv.ELECTRON_OBSERVABILITY_TOKEN = randomBytes(32).toString('hex');
    const internalBrowserPort = await allocateLoopbackPort();
    baseEnv.ELECTRON_INTERNAL_BROWSER_PORT = String(internalBrowserPort);
    baseEnv.ELECTRON_INTERNAL_BROWSER_URL = `http://${HOST}:${internalBrowserPort}/api/internal-browser`;
    const computerControlPort = await allocateLoopbackPort();
    baseEnv.ELECTRON_COMPUTER_CONTROL_URL = `http://${HOST}:${computerControlPort}/api/computer-control`;
    const crmLifecyclePort = await allocateLoopbackPort();
    baseEnv.ELECTRON_COMP_CRM_HOST_URL = `http://${HOST}:${crmLifecyclePort}`;
    const appApprovalPort = await allocateLoopbackPort();
    baseEnv.ELECTRON_APP_APPROVAL_URL = `http://${HOST}:${appApprovalPort}`;
    const notificationSettingsPort = await allocateLoopbackPort();
    baseEnv.ELECTRON_NOTIFICATION_SETTINGS_URL = `http://${HOST}:${notificationSettingsPort}`;
    const sweetDashboardBridgePort = await allocateLoopbackPort();
    baseEnv.ELECTRON_SWEET_DASHBOARD_BRIDGE_URL = `http://${HOST}:${sweetDashboardBridgePort}`;
    const sessionOpenPort = await allocateLoopbackPort();
    baseEnv.ELECTRON_SESSION_OPEN_URL = `http://${HOST}:${sessionOpenPort}`;
    if (process.platform === 'darwin') {
      const iosSimulatorPort = await allocateLoopbackPort();
      baseEnv.ELECTRON_IOS_SIMULATOR_PORT = String(iosSimulatorPort);
      baseEnv.ELECTRON_IOS_SIMULATOR_URL = `http://${HOST}:${iosSimulatorPort}`;
      baseEnv.ELECTRON_IOS_SIMULATOR_TOKEN = randomBytes(32).toString('base64url');
      const desktopHostPort = await allocateLoopbackPort();
      baseEnv.ELECTRON_CLAUDE_DESKTOP_HOST_URL = `http://${HOST}:${desktopHostPort}`;
    }
    if (process.platform === 'darwin' || (process.platform === 'win32' && process.arch === 'x64')) {
      const androidEmulatorPort = await allocateLoopbackPort();
      baseEnv.ELECTRON_ANDROID_EMULATOR_PORT = String(androidEmulatorPort);
      baseEnv.ELECTRON_ANDROID_EMULATOR_URL = `http://${HOST}:${androidEmulatorPort}`;
      baseEnv.ELECTRON_ANDROID_EMULATOR_TOKEN = randomBytes(32).toString('base64url');
    }
  } catch (error) {
    console.error(`[electron:dev] Cannot allocate a native loopback service port: ${error.message}`);
    process.exitCode = 1;
    return;
  }

  if (LOCAL_CONCIERGE_PHONE_HANDOFF_DEV || isWin) {
    try {
      const conciergeHostPort = await allocateLoopbackPort();
      baseEnv.ELECTRON_LOCAL_CONCIERGE_HOST_URL = `http://${HOST}:${conciergeHostPort}/`;
      baseEnv.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN = randomBytes(32).toString('base64url');
      // AES-256-GCM key shared only by this Electron main process and its
      // local Next sibling. It seals one E.164 target into an opaque native
      // handoff capability and is scrubbed before every provider child.
      baseEnv.ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY = randomBytes(32).toString('base64url');
    } catch (error) {
      console.error(`[electron:dev] Cannot allocate the Local Concierge native host port: ${error.message}`);
      process.exitCode = 1;
      return;
    }
  }

  if (startNext()) waitForPort();
}

void main();
