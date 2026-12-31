const electronStartupStartedAt = Date.now();
const {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  nativeImage,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  Notification,
  Tray,
  powerMonitor,
  powerSaveBlocker,
  protocol,
  screen,
  safeStorage,
  session,
  shell,
  net: electronNet,
  WebContentsView,
  systemPreferences,
  utilityProcess,
  webContents,
} = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { installProcessOutputErrorGuards } = require('./process-output');
installProcessOutputErrorGuards();
const {
  applyProductEnvironment,
  productSharedStateDirectory,
  productStateDirectory,
  resolveProductProfile,
} = require('./product-profile');
const { applyDevelopmentInstanceIdentity } = require('./development-instance');
const { createInternalBrowserWebAuthn } = require('./internal-browser-webauthn');
const { productPortRange } = require('../lib/product/port-policy');
const { electronProductExtensions } = require('./product-extensions');
const { internalBrowserBridgePort } = require('./internal-browser-bridge-config');
const { applyInstalledAppShellIdentity, installedAppShellProductId, readInstalledAppShellDescriptor } = require('./installed-app-shell');
const INSTALLED_APP_SHELL = readInstalledAppShellDescriptor();
const ACTIVE_PRODUCT_PROFILE = resolveProductProfile({
  explicitId: app.isPackaged ? null : (process.platform === 'win32' ? installedAppShellProductId() : null) || process.env.APP_PRODUCT_ID,
  resourcesPath: app.isPackaged ? process.resourcesPath : undefined,
  cwd: path.join(__dirname, '..'),
  configuredIdentity: require('../package.json').build,
});
applyProductEnvironment(ACTIVE_PRODUCT_PROFILE);
// Source-map credentials belong to the build/upload step, never desktop children.
delete process.env.SENTRY_AUTH_TOKEN;
const RELEASE_SMOKE_ISOLATED = require('./release-smoke-isolation').applyReleaseSmokeIsolation(app);
const ACTIVE_INSTANCE_IDENTITY = applyDevelopmentInstanceIdentity(app, ACTIVE_PRODUCT_PROFILE);
const ACTIVE_PRODUCT_USER_DATA = app.getPath('userData');
const INSTALLED_APP_SHELL_IDENTITY = applyInstalledAppShellIdentity({ app, profile: ACTIVE_PRODUCT_PROFILE, descriptor: INSTALLED_APP_SHELL });
if (process.platform === 'win32' && !INSTALLED_APP_SHELL_IDENTITY) app.setAppUserModelId(ACTIVE_INSTANCE_IDENTITY.appUserModelId);
const INTERNAL_BROWSER_WEBAUTHN = createInternalBrowserWebAuthn({ app });
const { createObservability } = require('./observability/main');
const reportingSmoke = require('./observability/packaged-smoke').createPackagedReportingSmoke(app, RELEASE_SMOKE_ISOLATED, ACTIVE_PRODUCT_PROFILE.id);
const observability = createObservability({ app, ipcMain, productId: ACTIVE_PRODUCT_PROFILE.id,
  ...(reportingSmoke ? { send: reportingSmoke.send } : {}),
  getAppUrl: () => APP_URL, getMainWebContents: () => mainWindow?.webContents });
const { createInternalBrowserController } = require('./internal-browser-main');
const { createAiTraderController } = require('./ai-trader-main');
const { createAccountantController } = require('./accountant-main');
const { createCallAssistantWindow } = require('./call-assistant-window');
const { createCrucixController } = require('./crucix-main');
const { createOpenbotController } = require('./openbot-main');
const { createAppSurfaceController } = require('./app-surface-main');
const {
  createInstalledAppController,
  deepLinkFromArgs: installedAppDeepLinkFromArgs,
  sourceDeepLink: installedAppSourceDeepLink,
  sourceDeepLinkFromArgs: installedAppSourceDeepLinkFromArgs,
} = require('./installed-app-main');
const { createCompCrmController } = require('./comp-crm-main');
const { createGoogleAccountSetup } = require('./google-account-setup');
const { createHtmlPreviewController } = require('./html-preview-main');
const { createPreviewComputerServices } = require('./html-preview-computer');
const { createBuilderDevDebugController } = require('./builder-dev-debug-main');
const { createFileViewerController } = require('./file-viewer-main');
const { createTerminalController } = require('./terminal-main');
const { createObsidianInstallController, installedInstallPath: installedObsidianPath } = require('./obsidian-install-main');
const { createComputerControlBridge, currentCuaMacPermissionStatus } = require('./computer-control-main');
const { createDeskDiveHost } = require('./deskdive-host');
const { registerDeskDiveIpc } = require('./deskdive-ipc');
const { createDeskDiveDoctor } = require('./deskdive-doctor');
const { resolveDeskDive } = require('./deskdive-resolve');
const { revealCuaDriverPermission } = require('./cua-driver-permissions');
const { createPermissionFlow } = require('./permission-flow-main');
const { setupJarvisLive } = require('./jarvis-live/setup');
// On by default; CORTEX_JARVIS_LIVE=0 turns it off.
const JARVIS_LIVE_ENABLED = process.env.CORTEX_JARVIS_LIVE !== '0';
const { createCuaDriverController } = require('./cua-driver-main');
const { resolveCuaDriverInstall } = require('./cua-driver-resolve');
const { createNativeAutomationController } = require('./native-automation-main');
const { createTaskNotificationController, presentationFor } = require('./task-notification-main');
const { createTaskNotificationPermissionController } = require('./task-notification-permission-main');
const { createTaskNotificationPreferencesController } = require('./task-notification-preferences-main');
const { createTaskNotificationActivation } = require('./task-notification-activation');
const { createChatLockController } = require('./chat-lock-main');
const { createChatPopupController } = require('./chat-popup-main');
const { createSessionOpenHost } = require('./session-open-main');
const { createSidebarAgent } = require('./sidebar-agent-main');
const { createProjectOpenWith } = require('./project-open-with');
const { registerMainClipboardIpc } = require('./main-clipboard-ipc');
const { createVoiceController, isTrustedRenderer } = require('./voice-main');
const { createSkydiveController } = require('./skydive-main');
const { createPointerContextController } = require('./pointer-context-main');
const { installedVoiceRuntime } = require('./voice-runtime-main');
const { createChatHudController } = require('./chat-hud-main');
const { createDesktopPetController } = require('./pet-main');
const { createKeepAwakeController } = require('./keep-awake-main');
const { createDesktopOverlayArbitration } = require('./desktop-overlay-arbitration');
const { createAttachedViewCoordinator } = require('./attached-view-coordinator');
const { createIosSimulatorController } = require('./ios-simulator-main');
const { createAndroidEmulatorController } = require('./android-emulator-main');
const { startLocalConciergeHost } = require('./local-concierge-host');
const { createLocalConciergeCallController } = require('./local-concierge-main');
const {
  createMacosContinuityAssistedAdapter, usesFaceTimeCalling, usesSpotlightDialing,
} = require('./local-concierge-macos');
const { createMacosFaceTimeAutomationRunner } = require('./local-concierge-facetime-automation');
const { createSpotlightDialer } = require('./local-concierge-spotlight-dial');
const { createVoiceReadyGate } = require('./local-concierge-voice-ready');
const { registerCallUiProbeIpc } = require('./local-concierge-call-ui-probe');
const { createWindowsPhoneLinkAdapter } = require('./local-concierge-windows');
const {
  readWindowsCallAudioStatus,
  runWindowsCallAudioProbe,
  selectedProfile: selectedWindowsCallAudioProfile,
  WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER,
  createWindowsCallAudioRoute,
} = require('./local-concierge-windows-call-audio');
const { createWindowsVoiceMeeterEngine } = require('./local-concierge-windows-voicemeeter-engine');
const { createLocalConciergeCallMediaPreflight } = require('./local-concierge-call-media-preflight');
const { createMacosBlackHoleUsageGuard } = require('./local-concierge-blackhole-usage-guard');
const { createMacosPhoneAutomationRunner } = require('./local-concierge-phone-automation');
const { createWindowsPhoneAutomationRunner } = require('./local-concierge-windows-phone-automation');
const { createWindowsInboundWatcher } = require('./local-concierge-windows-inbound-watcher');
const { createWindowsInboundStateStore } = require('./local-concierge-windows-inbound-state');
const { createWindowsInboundMediaWindow } = require('./local-concierge-windows-inbound-media-window');
const { createWindowsInboundRuntime } = require('./local-concierge-windows-inbound-runtime');
const { createCuaKeypadOpener } = require('./local-concierge-cua-keypad');
const {
  createMacosSystemAudioRoute,
  recoverAbandonedMacosSystemAudioRoute,
} = require('./local-concierge-system-audio-route');
const {
  createCallAudioInstallerController,
  createPackagedCallAudioInstalledStateReader,
  enablePackagedCallAudioFeatureDefaults,
  isExactTrustedTopFrame,
} = require('./local-concierge-call-audio-assets');
const { registerMainMediaPermissionPolicy } = require('./main-media-permission-policy');
const { createCameraCaptureLease } = require('./camera-capture-lease');
const {
  installElectronLocalConciergeBeforeQuit,
  installElectronMainDevSignalShutdown,
} = require('./dev-shutdown');
const { createMainWindowRecovery } = require('./main-window-recovery');
const { buildMainWindowOptions } = require('./main-window-options');
const { createStartupWindow } = require('./startup-window');
const { waitForServer } = require('./server-readiness');
const { claimSingleInstance, installSecondInstanceFocusHandler } = require('./single-instance');
const { resolveWindowOpenTarget } = require('./external-link-routing');
const {
  createWorkbenchWindowMenu,
  resolveWorkbenchCloseTarget,
  validWorkbenchFocusOwner,
} = require('./workbench-shortcuts');
const appLocale = require('./app-locale');

// The chat HUD ships enabled by default (plans/cortex-chat-hud) — every reader
// of this flag (the View-menu item below, chat-hud-main.js's isFlagEnabled,
// and the Next server's own approval/live-turn routes) checks the literal
// string '1', not "is this app new enough to have the feature". A packaged
// release launched by double-clicking the .app has no shell to export the
// var from, so it was permanently off outside a dev run where someone
// happened to set it manually. Set the default here, before anything reads
// it and before `startServer()` spreads `process.env` into the bundled
// Next server's child process env — so both processes see the same value.
// An operator who explicitly sets CORTEX_CHAT_HUD (to '1' or to disable it
// with anything else) still wins; this only fills the gap when it's unset.
if (typeof process.env.CORTEX_CHAT_HUD !== 'string') process.env.CORTEX_CHAT_HUD = '1';

// Each Electron process owns one WebContentsView browser and one loopback
// bridge. Refuse a second process for this same profile so its renderer cannot
// accidentally proxy browser actions into the first process's hidden dock.
const isPrimaryCortexInstance = claimSingleInstance(app);
const http = require('http');
const net = require('net');
const { execFile, execSync, spawn } = require('child_process');
const { randomUUID, randomBytes } = require('crypto');
console.log(`[cortex] Electron version: ${process.versions?.electron || 'unknown'}`);

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'cortex-notification-sound',
    privileges: { standard: true, secure: true, corsEnabled: true, supportFetchAPI: true },
  },
  {
    scheme: `${ACTIVE_PRODUCT_PROFILE.id}-installed-app`,
    privileges: { standard: true, secure: true, corsEnabled: true, supportFetchAPI: true },
  },
  {
    scheme: `${ACTIVE_PRODUCT_PROFILE.id}-html-preview`,
    privileges: { standard: true, secure: true, corsEnabled: true, supportFetchAPI: true },
  },
]);

// A GUI/Finder-launched app inherits a minimal PATH (/usr/bin:/bin:...), so
// `python3` resolves to system Python, which lacks the `cryptography` module the
// cookie-extraction script needs — silently dropping every claude.ai cookie.
// Resolve the user's real login-shell PATH so spawned Python finds the right
// interpreter (and its installed packages), matching `next dev` from a terminal.
function resolveUserPath() {
  if (process.platform === 'win32') return;
  try {
    // -ilc sources the user's rc files (so PATH matches a real terminal), but
    // those can print banners ("Restored session: …") to stdout. Wrap the value
    // in a sentinel and extract only what's between the markers, so banner/MOTD
    // noise doesn't get prepended to PATH.
    const shellBin = process.env.SHELL || '/bin/zsh';
    const out = execSync(`${shellBin} -ilc 'printf "<<CSPATH:%s:CSPATH>>" "$PATH"'`, {
      encoding: 'utf8',
      timeout: 5000,
    });
    const m = out.match(/<<CSPATH:(.*?):CSPATH>>/s);
    if (m && m[1].trim()) process.env.PATH = m[1].trim();
  } catch {
    const extra = ['/opt/homebrew/bin', '/usr/local/bin'];
    process.env.PATH = [process.env.PATH, ...extra].filter(Boolean).join(':');
  }
}

// Opt-in only, for manual e2e testing of voice flows without a real
// microphone: feeds a WAV file to every getUserMedia() call via Chromium's
// built-in fake-audio-capture switches. Must be set before app 'ready'.
// Never enabled unless the env var is explicitly set.
if (process.env.CORTEX_FAKE_MIC_WAV) {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
  app.commandLine.appendSwitch('use-file-for-fake-audio-capture', process.env.CORTEX_FAKE_MIC_WAV);
}

// In dev, Next is served by `next dev` (started by the electron:dev script).
// In a packaged build, we spawn the standalone server bundled under resources.
const isDev = !app.isPackaged;
const HOST = '127.0.0.1';
// Next's development server canonicalizes Request.url to localhost even when
// it listens on 127.0.0.1. Load the development renderer from that same exact
// origin so loopback Host/URL/Origin guards do not reject Cortex itself.
// Packaged Electron keeps the fixed numeric loopback host it owns directly.
const RENDERER_HOST = isDev ? 'localhost' : HOST;
const APP_PORT_RANGE = productPortRange(
  ACTIVE_PRODUCT_PROFILE,
  'desktop',
  isDev ? 'development' : 'production',
);
let PORT = Number(process.env.PORT) || APP_PORT_RANGE[0];
let APP_URL = `http://${RENDERER_HOST}:${PORT}`;
// Separate from the MCP/worker bridge token. This launch-only secret is shared
// only by Electron main and the local Next process; it is never exposed through
// either renderer preload.
process.env.ELECTRON_AI_TRADER_UI_TOKEN ||= randomUUID();
process.env.ELECTRON_AI_TRADER_MONITOR_TOKEN ||= randomUUID();
process.env.ELECTRON_TASK_NOTIFICATION_TOKEN ||= randomBytes(32).toString('hex');
process.env.ELECTRON_INSTALLED_APPS_TOKEN = /^[a-f0-9]{64}$/.test(process.env.ELECTRON_INSTALLED_APPS_TOKEN || '')
  ? process.env.ELECTRON_INSTALLED_APPS_TOKEN : randomBytes(32).toString('hex');
process.env.ELECTRON_CHAT_LOCK_TOKEN = /^[a-f0-9]{64}$/.test(process.env.ELECTRON_CHAT_LOCK_TOKEN || '')
  ? process.env.ELECTRON_CHAT_LOCK_TOKEN : randomBytes(32).toString('hex');
// Shared only by Electron main and its local Next server. `scripts/electron-dev.js` pre-seeds this
// so the dev-mode Next child (started before Electron, as a separate sibling
// process) authenticates against the same bearer token Electron's
// computer-control bridge (electron/computer-control-main.js) actually
// verifies, instead of each process minting its own and never matching.
process.env.ELECTRON_COMPUTER_CONTROL_TOKEN ||= randomUUID();
if (!isDev) delete process.env.ELECTRON_SESSION_OPEN_URL;
process.env.ELECTRON_SESSION_OPEN_TOKEN = isDev && /^[a-f0-9]{64}$/.test(process.env.ELECTRON_SESSION_OPEN_TOKEN || '')
  ? process.env.ELECTRON_SESSION_OPEN_TOKEN : randomBytes(32).toString('hex');
process.env.CORTEX_BROWSER_CAPABILITY_SECRET ||= randomUUID();
// Shared only by Electron main and its local Next server (development seeds it
// in scripts/electron-dev.js): authenticates the before-quit call that stops
// Codex daemon turns. No preload exposes it.
process.env.ELECTRON_HOST_QUIT_TOKEN = /^[a-f0-9]{64}$/.test(process.env.ELECTRON_HOST_QUIT_TOKEN || '')
  ? process.env.ELECTRON_HOST_QUIT_TOKEN : randomBytes(32).toString('hex');

function setAppPort(port) {
  PORT = port;
  APP_URL = `http://${RENDERER_HOST}:${PORT}`;
}

function exactLaunchLoopbackPort(raw, pathname, label) {
  if (!raw) return undefined;
  let url;
  try { url = new URL(raw); } catch { throw new Error(`${label} URL is invalid.`); }
  const port = Number(url.port);
  if (url.protocol !== 'http:' || url.hostname !== HOST || url.pathname !== pathname
    || url.username || url.password || url.search || url.hash
    || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${label} URL must be an exact IPv4 loopback address.`);
  }
  return port;
}

// Mirrors app_data_dir() in install.sh. A development build ships under its own
// product name (customizeCortexDevelopAppIdentity in lib/cortex-develop-source.ts)
// and is a separate app, so it owns a separate config file and data dir rather
// than writing over the released app's settings, sessions and bot state.
const DATA_DIR = process.env.CORTEX_DATA_DIR || productStateDirectory(ACTIVE_PRODUCT_PROFILE);
const CONFIG_FILE = `${DATA_DIR}.env`;
// This app's own Claude login (electron/claude-login-store.js). Set before the
// Next child is spawned so it and every Claude CLI it starts inherit it.
require('./claude-login-store').applyClaudeLoginStore(process.env, DATA_DIR);

// Minted once per launch, before the Next child is spawned, so it inherits
// this exact value via env passthrough (startServer()'s `...process.env`).
// lib/cua/mcp-authorization.ts's mintCuaSessionKey() only lazily generates
// its own secret when this env var is absent, so setting it here is what
// lets electron/cua-session-key.js verify tokens the Next side minted (Stage
// C loopback auth retrofit).
process.env.CORTEX_CUA_MCP_SECRET = process.env.CORTEX_CUA_MCP_SECRET || require('crypto').randomBytes(32).toString('base64url');

// Electron's main process doesn't auto-load .env. Development is deliberately
// isolated to this checkout's .env; a stale installed-app config must never
// redirect a source run into another checkout or a Builder-managed clone.
// Packaged/Finder launches use the fixed user config written by setup.command.
// Explicit process environment variables retain precedence in both modes.
function loadConfigEnv() {
  const files = isDev
    ? [path.join(__dirname, '..', '.env')]
    : [CONFIG_FILE];
  for (const file of files) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue; // missing/unreadable — fine
    }
    for (const line of text.split('\n')) {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (!m) continue;
      const key = m[1];
      const val = m[2].replace(/^["']|["']$/g, '');
      if (process.env[key] === undefined) process.env[key] = val;
    }
  }
}
loadConfigEnv();
if (process.platform === 'win32') {
  const skyreverse = require('./skyreverse-resolve').resolveSkyreverse({
    resourcesPath: isDev ? undefined : process.resourcesPath,
  });
  process.env.CORTEX_SKYREVERSE_AVAILABLE = process.arch === 'x64' && skyreverse.ok ? '1' : '0';
}

// Where shared state (settings.json, sessions.json, bot files) lives.
// In development, loadConfigEnv resolves configuration only from this
// checkout's .env. Packaged apps may resolve the fixed user config and fall
// back to ~/.cortex-ai-sessions-w3i, created on demand for a bare .app download.
// A configured-but-missing dir falls through instead of becoming a dead path.
function resolveProjectDir() {
  const configured = process.env.CORTEX_PROJECT_DIR;
  if (configured && fs.existsSync(configured)) return configured;
  if (isDev) return path.join(__dirname, '..');
  const fallback = DATA_DIR;
  try {
    fs.mkdirSync(fallback, { recursive: true });
  } catch {
    // Leave creation errors to surface on first write, with the real path in
    // the error message.
  }
  return fallback;
}
const PROJECT_DIR = resolveProjectDir();
// Native surfaces (menu, tray, dialogs) follow the same settings.json locale
// the renderer reads through next-intl. Missing/corrupt file falls back to en.
appLocale.initLocale(PROJECT_DIR);
const googleCloudCredentialHost = require('./google-cloud-credential-host').createGoogleCloudCredentialHost({
  safeStorage,
  dataDir: DATA_DIR,
  scriptsDir: path.join(isDev ? path.join(__dirname, '..') : path.join(process.resourcesPath, 'standalone'), 'scripts'),
});

// Fork lineage (lib/paths.ts SESSION_FORKS_DIR/SESSION_MERGES_DIR) lives in a root
// both released products share, since both list the same provider transcripts.
// Development and renamed develop builds keep it in their own PROJECT_DIR.
function resolveSharedStateDir() {
  const configured = process.env.CORTEX_SHARED_STATE_DIR;
  if (configured && path.isAbsolute(configured)) return configured;
  if (isDev) return PROJECT_DIR;
  return productSharedStateDirectory(ACTIVE_PRODUCT_PROFILE) || PROJECT_DIR;
}
const SHARED_STATE_DIR = resolveSharedStateDir();
try {
  const migrated = require('./shared-session-fork-state').migrateSessionForkStateToShared({
    projectDir: PROJECT_DIR,
    sharedDir: SHARED_STATE_DIR,
  });
  if (migrated.copied || migrated.failed) {
    console.log(`[shared-fork-state] copied=${migrated.copied} failed=${migrated.failed}${migrated.errors.length ? ` errors=${JSON.stringify(migrated.errors)}` : ''}`);
  }
} catch (error) {
  // Forks still open in the product that made them; only cross-product lineage is missing.
  console.warn('[shared-fork-state] migration failed:', error instanceof Error ? error.message : error);
}

function appendAppStoreInstallLog(productId, action, message) {
  if (typeof productId !== 'string' || !/^[a-z0-9][a-z0-9-]*$/i.test(productId)) return;
  try {
    const logDir = path.join(DATA_DIR, 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(
      path.join(logDir, `install-${productId}.log`),
      `[${new Date().toISOString()}] [${action}] ${message}\n`,
    );
  } catch {
    // Diagnostics must never change the result of an App Store action.
  }
}

// An installed Call Assistant grants the Local Concierge gates. This must run
// before the concierge host, the BlackHole usage guard, and the audio adapters
// are constructed below, and before startServer() spreads process.env into the
// Next server child — that spread is how the Next side sees the same values.
// An operator-set value (a development launcher run) always wins.
{
  const { applyCallAssistantGrant } = require('./call-assistant-grant');
  const granted = applyCallAssistantGrant({ projectDir: PROJECT_DIR, isPackaged: app.isPackaged });
  if (granted.length > 0) {
    console.log(`[cortex] Call Assistant grant applied to ${granted.length} Local Concierge gate(s).`);
  }
}

const RECORDINGS_DIR = path.join(PROJECT_DIR, 'recordings');
const MACRO_HUD_BOUNDS_FILE = path.join(RECORDINGS_DIR, '.macro-hud-bounds.json');
const INTERNAL_BROWSER_DIR = process.env.CORTEX_INTERNAL_BROWSER_DIR || (() => {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', ACTIVE_PRODUCT_PROFILE.electronUserDataName, 'internal-browser');
  }
  if (process.platform === 'win32') {
    return path.join(
      process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
      ACTIVE_PRODUCT_PROFILE.electronUserDataName,
      'internal-browser',
    );
  }
  return path.join(
    process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'),
    ACTIVE_PRODUCT_PROFILE.id,
    'internal-browser',
  );
})();
process.env.CORTEX_INTERNAL_BROWSER_DIR = INTERNAL_BROWSER_DIR;

let serverProcess = null;
let serverStopping = false;
const takeServerRespawn = require('./server-respawn').createRespawnBudget();
let mainWindow = null;
let startupWindow = null;

function logStartupMilestone(name) {
  console.log(`[startup] ${name} +${Date.now() - electronStartupStartedAt}ms`);
}

function closeStartupWindow() {
  startupWindow?.close?.();
  startupWindow = null;
}
let aboutWindow = null;
let internalBrowser = null;
let sessionWorkbenchFocusedOwner = null;
// The session the main window is showing; chat links open in its browser dock.
let sessionWorkbenchCurrentOwner = null;
let workspaceCloseConfirmationActive = false;
let aiTraderController = null;
let accountantController = null;
let callAssistantWindow = null;
let crucixController = null;
let openbotController = null;
let appSurfaceController = null;
let installedAppController = null;
let pendingInstalledAppDeepLink = installedAppDeepLinkFromArgs(process.argv, ACTIVE_PRODUCT_PROFILE.id);
let pendingInstalledAppSourceDeepLink = installedAppSourceDeepLinkFromArgs(process.argv, ACTIVE_PRODUCT_PROFILE.id);
let productExtensionControllers = [];
let compCrmController = null;
let googleAccountSetup = null;
let resolvePreviewCuaDriver = null;
let htmlPreviewController = null;
let builderDevDebugController = null;
let fileViewerController = null;
let obsidianInstallController = null;
let terminalController = null;
let computerControlBridge = null;
let cuaDriverController = null;
let deskDiveHost = null;
let nativeAutomationController = null;
let taskNotificationController = null;
let taskNotificationActivation = null;
let sessionOpenHost = null;
let pendingSessionOpenDraft = null;
let taskNotificationPermissionController = null;
let taskNotificationPreferencesController = null;
let chatLockController = null;
let chatPopupController = null;
let taskNotificationFocusedAttention = { activation: null, pendingKind: null };
let voiceController = null;
let skydiveController = null;
let chatHudController = null;
let iosSimulatorController = null;
let androidEmulatorController = null;
const releaseSmokeTerminalEvents = [];
let petController = null;
let keepAwakeController = null;
let pointerContextController = null;
let callAudioInstallerController = null;
let desktopOverlayArbitration = null;
// This host is intentionally Electron-main-only. Its per-launch URL/token go
// only to the packaged Next child, never to a preload, IPC payload, URL,
// renderer state, or provider MCP configuration.
let localConciergeHost = null;
let localConciergeWindowsCallAudioRoute = null;
let localConciergeWindowsInboundCallAudioRoute = null;
let localConciergeWindowsVoiceMeeterEngine = null;
let localConciergeWindowsPhoneAutomation = null;
let localConciergeWindowsInboundRuntime = null;
let localConciergeWindowsInboundWatcher = null;
let localConciergeWindowsInboundMediaWindow = null;
let localConciergeWindowsInboundTray = null;
let lastWindowsInboundTrayState = null;
// Development-only, explicit no-call diagnostic. It is set only while the
// strict automated host is being built, then consumed after the real renderer
// has loaded; it is never an IPC or HTTP surface.
let localConciergeDevCallMediaSelfTest = null;
// This function exists only while a strict no-call media preflight is in
// flight. The renderer bridge below has no arguments and is additionally bound
// to the live Cortex top frame, so it can only trigger the fixed native tone
// after the preflight's exact BlackHole capture is ready to inspect it.
let localConciergeCallMediaPreflight = null;
let localConciergeSystemAudioRoute = null;
ipcMain.handle('local-concierge-media-preflight:capture-ready', async (event, ...args) => {
  if (args.length !== 0
    || !localConciergeCallMediaPreflight
    || !isExactTrustedTopFrame(event, mainWindow, APP_URL)) return false;
  try {
    return await localConciergeCallMediaPreflight.captureReady() === true;
  } catch {
    return false;
  }
});
// Installing the Call Assistant grants the Local Concierge call gates, but this
// process read them once at startup and minted the native host for this launch
// only, so nothing can arm calling in place. Offer the one restart that can.
// This takes no arguments and cannot enable, disable, or configure anything.
ipcMain.handle('call-assistant:restart', async (event, ...args) => {
  if (args.length !== 0 || !isExactTrustedTopFrame(event, mainWindow, APP_URL)) {
    return { ok: false, reason: 'forbidden' };
  }
  // A development run is started by scripts/electron-dev.js, which mints the
  // loopback pair before either child exists. Relaunching Electron alone would
  // inherit that same gate-less env, so the launcher is what has to restart.
  // Say so rather than performing a restart that cannot enable calling.
  if (isDev) return { ok: false, reason: 'dev_launcher' };
  // Windows setup can provision the shared vendor drivers from the packaged
  // App Store, but the physical Phone Link/VoiceMeeter route is not certified
  // for production yet. Do not relaunch while pretending that it is enabled.
  if (process.platform === 'win32') return { ok: false, reason: 'windows_packaged' };
  app.relaunch();
  // Deliberately app.quit(), never app.exit(): the before-quit interlock must
  // still drain the native host and restore any process-global audio lease.
  app.quit();
  return { ok: true };
});
// Normal Cmd-Q/Dock/OS quit must stop at before-quit until the host has drained
// its controller and restored any process-global call-audio lease. The later
// quit event is too late to await this physical cleanup.
installElectronLocalConciergeBeforeQuit({
  app,
  getLocalConciergeHost: () => localConciergeHost,
});
// In development the parent launcher signals this Electron main PID before it
// touches either detached process group. Await the host's existing trusted
// close/dispose path so semantic cleanup and system-audio restoration finish
// before Electron enters its normal app-quit lifecycle. Packaged lifecycle is
// intentionally unchanged.
installElectronMainDevSignalShutdown({
  enabled: isDev,
  signalSource: process,
  app,
  getLocalConciergeHost: () => localConciergeHost,
});
const attachedViewCoordinator = createAttachedViewCoordinator();
let macroHudWindow = null;
let macroHudLoaded = false;
let macroHudPendingStatus = null;
let macroHudPollTimer = null;
let macroHudHideTimer = null;
let macroHudActiveMode = null;
let macroHudLastStatus = null;
let macroHudMinimizedMainWindow = false;
let macroHudLastPosition = null;

function exactFlag(name) {
  return process.env[name] === '1';
}

/**
 * This is intentionally narrower than the generic Concierge assisted-dial
 * gate. It gives macOS one user-confirmed `tel:` handoff only; it does not
 * enable AppleScript, accessibility automation, audio routing, or call state
 * observation. Development additionally needs an explicit separate gate so a
 * normal `electron:dev` can never expose an external-call path by accident.
 */
function macosContinuityHandoffEnabled() {
  return process.platform === 'darwin'
    && exactFlag('CORTEX_LOCAL_CONCIERGE_ENABLED')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_UI')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_DIRECT_CALL')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF')
    && (!isDev || exactFlag('CORTEX_LOCAL_CONCIERGE_DEV_ASSISTED_HANDOFF'));
}

function windowsPhoneLinkHandoffEnabled() {
  return process.platform === 'win32'
    && exactFlag('CORTEX_LOCAL_CONCIERGE_ENABLED')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_UI')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_DIRECT_CALL')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF')
    && (!isDev || exactFlag('CORTEX_LOCAL_CONCIERGE_DEV_ASSISTED_HANDOFF'));
}

function windowsCallAudioEnabled() {
  return process.platform === 'win32'
    && isDev
    && exactFlag('CORTEX_LOCAL_CONCIERGE_ENABLED')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_UI')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_DIRECT_CALL')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_WINDOWS_CALL_AUDIO')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_DEV_ASSISTED_HANDOFF');
}

function localConciergePhoneHandoffEnabled() {
  return macosContinuityHandoffEnabled() || windowsPhoneLinkHandoffEnabled();
}

function macosPhoneAutomationEnabled() {
  return macosContinuityHandoffEnabled()
    && exactFlag('CORTEX_LOCAL_CONCIERGE_PHONE_AUTOMATION')
    && (!isDev || exactFlag('CORTEX_LOCAL_CONCIERGE_DEV_PHONE_AUTOMATION'));
}

function windowsPhoneAutomationEnabled() {
  return isDev
    && windowsPhoneLinkHandoffEnabled()
    && exactFlag('CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_AUTOMATION')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_WINDOWS_CALL_AUDIO')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER');
}

const localConciergeVoiceReady = createVoiceReadyGate();
ipcMain.on('local-concierge:voice-ready', (event, campaignId) => {
  if (isExactTrustedTopFrame(event, mainWindow, APP_URL)) localConciergeVoiceReady.signal(campaignId);
});

function macosPhoneDialStrategy() {
  // `open tel:` can stop at macOS's "Click to Call" confirmation, so it stays
  // an explicit diagnostic opt-in, never an automatic retry. The same link
  // entered in Spotlight dials at once; older Phone-app Macs keep the Keypad.
  if (process.env.CORTEX_LOCAL_CONCIERGE_DEV_PHONE_DIAL_STRATEGY === 'tel') return 'tel';
  return process.platform === 'darwin' && usesSpotlightDialing() ? 'spotlight' : 'keypad';
}

function validLocalConciergeLaunchToken(value) {
  return typeof value === 'string'
    && Buffer.byteLength(value, 'utf8') >= 32
    && Buffer.byteLength(value, 'utf8') <= 512
    && /^[A-Za-z0-9._-]+$/.test(value);
}

function validLocalConciergeCapabilityKey(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) return false;
  try {
    return Buffer.from(value, 'base64url').length === 32;
  } catch {
    return false;
  }
}

/**
 * In development Next starts before Electron. `scripts/electron-dev.js`
 * pre-seeds the exact loopback listener/token/key for both siblings. A raw
 * shell value is never trusted as an arbitrary host URL.
 */
function localConciergeDevHostPort() {
  const raw = process.env.ELECTRON_LOCAL_CONCIERGE_HOST_URL;
  try {
    const url = new URL(raw || '');
    const port = Number(url.port);
    if (url.protocol !== 'http:'
      || url.hostname !== '127.0.0.1'
      || !url.port
      || url.pathname !== '/'
      || url.search
      || url.hash
      || url.username
      || url.password
      || !Number.isSafeInteger(port)
      || port < 1
      || port > 65_535) return null;
    return port;
  } catch {
    return null;
  }
}

function localConciergePhoneHostOptions() {
  if (!localConciergePhoneHandoffEnabled() && process.platform !== 'win32') return null;
  if (isDev) {
    const port = localConciergeDevHostPort();
    const token = process.env.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN;
    const capabilityKey = process.env.ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY;
    if (!port || !validLocalConciergeLaunchToken(token) || !validLocalConciergeCapabilityKey(capabilityKey)) return null;
    return {
      port,
      token,
      capabilityKey,
      phonePlatform: process.platform,
      automatedPhoneEnabled: process.platform === 'win32' ? windowsPhoneAutomationEnabled() : macosPhoneAutomationEnabled(),
      automatedDialStrategy: macosPhoneDialStrategy(),
    };
  }
  const token = process.env.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN || randomBytes(32).toString('base64url');
  const capabilityKey = process.env.ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY || randomBytes(32).toString('base64url');
  if (!validLocalConciergeLaunchToken(token) || !validLocalConciergeCapabilityKey(capabilityKey)) return null;
  process.env.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN = token;
  process.env.ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY = capabilityKey;
  return {
    port: 0,
    token,
    capabilityKey,
    phonePlatform: process.platform,
    automatedPhoneEnabled: process.platform === 'win32' ? windowsPhoneAutomationEnabled() : macosPhoneAutomationEnabled(),
    automatedDialStrategy: macosPhoneDialStrategy(),
  };
}

function updateWindowsInboundTray(state) {
  if (process.platform !== 'win32') return;
  if (!state?.enabled) {
    localConciergeWindowsInboundTray?.destroy();
    localConciergeWindowsInboundTray = null;
    try { app.setLoginItemSettings({ openAtLogin: false }); } catch { }
    return;
  }
  try { app.setLoginItemSettings({ openAtLogin: true }); } catch { }
  if (!localConciergeWindowsInboundTray) {
    localConciergeWindowsInboundTray = new Tray(path.join(__dirname, '..', 'public', 'cortex-logo.png'));
    localConciergeWindowsInboundTray.setToolTip('Cortex Call Assistant');
  }
  const statusWord = state.activeCall
    ? appLocale.t('trayStInCall')
    : state.service === 'watching'
      ? appLocale.t('trayStWatching')
      : state.service === 'enabled_not_ready' || state.service === 'recovering'
        ? appLocale.t('trayStNotReady')
        : appLocale.t('trayStStarting');
  const statusLabel = appLocale.t('trayStatus', { s: statusWord });
  lastWindowsInboundTrayState = state;
  localConciergeWindowsInboundTray.setToolTip(`Cortex Call Assistant — ${statusWord}`);
  const items = [
    { label: statusLabel, enabled: false },
    { type: 'separator' },
    { label: appLocale.t('trayOpenCortex'), click: () => { void restoreCortexWorkspace(); } },
    ...(state.activeCall ? [{ label: appLocale.t('trayEndCall'), click: () => { void localConciergeWindowsInboundRuntime?.endActive(); } }] : []),
    { type: 'separator' },
    { label: appLocale.t('trayTurnOff'), click: () => { void localConciergeWindowsInboundRuntime?.disable(); } },
    { label: appLocale.t('trayQuit'), click: () => app.quit() },
  ];
  localConciergeWindowsInboundTray.setContextMenu(Menu.buildFromTemplate(items));
}

function previewText(value, max, fallback, multiline) {
  if (typeof value !== 'string') return fallback;
  const lines = value.split(/\r\n|\r|\n/).map((line) => line.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const text = (multiline ? lines.slice(0, 4).join('\n') : lines.join(' ')).slice(0, max).trim();
  return text || fallback;
}

// A sample alert shown with the current settings, so a change made by chat or
// voice can be seen and heard right away. Clicking it only dismisses it.
function previewTaskNotification(input) {
  const preferences = taskNotificationPreferencesController.getPreferences();
  const { sound, placement, durationSec } = presentationFor({ kind: 'app_alert', alert: {} }, preferences);
  const contents = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
  if (!contents || contents.isDestroyed?.()) return { shown: false, reason: 'window_unavailable' };
  contents.send('task-notifications:in-app', {
    kind: 'app_alert',
    preview: true,
    providerLabel: 'Cortex',
    label: 'Cortex',
    activation: { type: 'draft', provider: 'claude', draftId: 'notification-preview' },
    pendingKind: null,
    emittedAt: Date.now(),
    alert: {
      title: previewText(input?.title, 80, 'Notification preview', false),
      body: previewText(input?.body, 300, 'Alerts will appear here.', true),
    },
    presentation: { placement, durationSec },
  });
  if (sound.id !== 'none') contents.send('task-notifications:play-sound', sound);
  const visible = mainWindow.isVisible?.() !== false && mainWindow.isMinimized?.() !== true;
  return { shown: true, windowVisible: visible, placement, sound: sound.id, volume: sound.volume, durationSec };
}

function startServer() {
  if (process.platform === 'darwin' && app.isPackaged) {
    process.env.CORTEX_AUDIO_SWITCH_PATH = path.join(process.resourcesPath, 'cortex-audio-switch');
    process.env.CORTEX_BANNER_TEXT_PATH = path.join(process.resourcesPath, 'cortex-banner-text');
  }
  if (isDev) return; // next dev is already running on PORT

  const standaloneDir = path.join(process.resourcesPath, 'standalone');
  const serverEntry = path.join(standaloneDir, 'server.js');

  // utilityProcess.fork runs the standalone server as a managed Node child using
  // Electron's bundled Node — and, unlike spawning the app binary with
  // ELECTRON_RUN_AS_NODE, it does NOT register a second Dock tile. cwd is kept at
  // the standalone dir so the server's process.cwd()-derived SCRIPTS_DIR still
  // resolves the bundled Python helpers.
  serverProcess = utilityProcess.fork(serverEntry, [], {
    cwd: standaloneDir,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      CORTEX_MIGRATE_LEGACY_MCPS: ACTIVE_PRODUCT_PROFILE.id === 'cortex' ? '1' : '0',
      PORT: String(PORT),
      HOSTNAME: HOST,
      // Point the UI's settings.json / sessions.json at the project dir so they
      // are shared with the WhatsApp bot (which runs from that same dir).
      CORTEX_PROJECT_DIR: PROJECT_DIR,
      // Session fork lineage shared by Cortex and W3I (lib/paths.ts SHARED_STATE_DIR).
      CORTEX_SHARED_STATE_DIR: SHARED_STATE_DIR,
      // Home-anchored paths the server owns (the update log, the voice config
      // file) belong to this app, not to whichever Cortex was installed first.
      CORTEX_DATA_DIR: DATA_DIR,
      // Folders Settings > Storage measures; the server cannot ask Electron for them.
      CORTEX_USER_DATA_DIR: ACTIVE_PRODUCT_USER_DATA,
      CORTEX_INSTALLED_APPS_DIR: path.join(ACTIVE_PRODUCT_USER_DATA, 'installed-apps'),
      CORTEX_LOGS_DIR: app.getPath('logs'),
      CORTEX_CRASH_DUMPS_DIR: app.getPath('crashDumps'),
      APP_PRODUCT_ID: ACTIVE_PRODUCT_PROFILE.id,
      NEXT_PUBLIC_APP_PRODUCT_ID: ACTIVE_PRODUCT_PROFILE.id,
      APP_BROWSER_PARTITION: ACTIVE_PRODUCT_PROFILE.browserPartition,
      APP_BROWSER_NAME: ACTIVE_PRODUCT_PROFILE.browserName,
      // Child Node scripts that need macOS privacy grants (desktop recorder,
      // computer-control MCP) should run under the app executable with
      // ELECTRON_RUN_AS_NODE=1, not the user's shell Node binary.
      CORTEX_NODE_BIN: process.execPath,
      // Manifest App Store products run against a complete official Node
      // distribution (including npm/npx), not whichever Node a GUI launch
      // happened to inherit from the user's shell.
      CORTEX_APPSTORE_NODE_RUNTIME_DIR: path.join(process.resourcesPath, 'appstore-node'),
      ELECTRON_COMPUTER_CONTROL_URL: computerControlBridge?.url() || process.env.ELECTRON_COMPUTER_CONTROL_URL || '',
      ELECTRON_COMPUTER_CONTROL_TOKEN: computerControlBridge?.launchToken() || process.env.ELECTRON_COMPUTER_CONTROL_TOKEN || '',
      ELECTRON_ACTION_MACRO_URL: computerControlBridge?.actionMacroUrl() || process.env.ELECTRON_ACTION_MACRO_URL || '',
      ELECTRON_INTERNAL_BROWSER_URL: internalBrowser?.bridgeUrl() || process.env.ELECTRON_INTERNAL_BROWSER_URL || '',
      ELECTRON_IOS_SIMULATOR_URL: iosSimulatorController?.bridgeUrl() || process.env.ELECTRON_IOS_SIMULATOR_URL || '',
      ELECTRON_IOS_SIMULATOR_TOKEN: iosSimulatorController?.bridgeLaunchToken() || process.env.ELECTRON_IOS_SIMULATOR_TOKEN || '',
      ELECTRON_ANDROID_EMULATOR_URL: androidEmulatorController?.bridgeUrl() || process.env.ELECTRON_ANDROID_EMULATOR_URL || '',
      ELECTRON_ANDROID_EMULATOR_TOKEN: androidEmulatorController?.bridgeLaunchToken() || process.env.ELECTRON_ANDROID_EMULATOR_TOKEN || '',
      ELECTRON_WEB_CONVERSATION_TOKEN: internalBrowser?.webConversationToken() || process.env.ELECTRON_WEB_CONVERSATION_TOKEN || '',
      ELECTRON_AI_TRADER_TOKEN: internalBrowser?.aiTraderToken() || process.env.ELECTRON_AI_TRADER_TOKEN || '',
      ELECTRON_AI_TRADER_UI_TOKEN: process.env.ELECTRON_AI_TRADER_UI_TOKEN,
      ELECTRON_AI_TRADER_MONITOR_TOKEN: process.env.ELECTRON_AI_TRADER_MONITOR_TOKEN,
      ELECTRON_CHAT_LOCK_TOKEN: process.env.ELECTRON_CHAT_LOCK_TOKEN,
      ELECTRON_HOST_QUIT_TOKEN: process.env.ELECTRON_HOST_QUIT_TOKEN,
      ELECTRON_TASK_NOTIFICATION_TOKEN: process.env.ELECTRON_TASK_NOTIFICATION_TOKEN,
      ELECTRON_INSTALLED_APPS_TOKEN: process.env.ELECTRON_INSTALLED_APPS_TOKEN,
      ELECTRON_COMP_CRM_HOST_URL: process.env.ELECTRON_COMP_CRM_HOST_URL || '',
      ELECTRON_COMP_CRM_HOST_TOKEN: process.env.ELECTRON_COMP_CRM_HOST_TOKEN || '',
      ELECTRON_APP_APPROVAL_URL: process.env.ELECTRON_APP_APPROVAL_URL || '',
      ELECTRON_APP_APPROVAL_TOKEN: process.env.ELECTRON_APP_APPROVAL_TOKEN || '',
      ELECTRON_NOTIFICATION_SETTINGS_URL: process.env.ELECTRON_NOTIFICATION_SETTINGS_URL || '',
      ELECTRON_NOTIFICATION_SETTINGS_TOKEN: process.env.ELECTRON_NOTIFICATION_SETTINGS_TOKEN || '',
      ELECTRON_CLAUDE_DESKTOP_HOST_URL: process.env.ELECTRON_CLAUDE_DESKTOP_HOST_URL || '',
      ELECTRON_CLAUDE_DESKTOP_HOST_TOKEN: process.env.ELECTRON_CLAUDE_DESKTOP_HOST_TOKEN || '',
      ELECTRON_CLAUDE_DESKTOP_HOOK_TOKEN: process.env.ELECTRON_CLAUDE_DESKTOP_HOOK_TOKEN || '',
      ELECTRON_SESSION_OPEN_URL: process.env.ELECTRON_SESSION_OPEN_URL || '',
      ELECTRON_SESSION_OPEN_TOKEN: process.env.ELECTRON_SESSION_OPEN_TOKEN || '',
      ELECTRON_COMP_CRM_DESKTOP: '1',
      // Never forward an inherited arbitrary concierge host. Only the
      // Electron-main host minted for this packaged launch is trusted.
      ELECTRON_LOCAL_CONCIERGE_HOST_URL: localConciergeHost?.url || '',
      ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN: localConciergeHost?.token || '',
      // The one-launch encryption key is used only to seal a direct E.164
      // target to Electron main. Provider children are scrubbed of every
      // ELECTRON_LOCAL_CONCIERGE_* value.
      ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY: localConciergePhoneHandoffEnabled()
        ? (process.env.ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY || '')
        : '',
    },
    stdio: 'inherit',
  });

  googleCloudCredentialHost.attachUtilityProcess(serverProcess);
  serverProcess.on('exit', (code) => {
    serverProcess = null;
    if (serverStopping) return;
    if (!takeServerRespawn()) {
      console.error(`[server] exited (code ${code}) too often; not restarting.`);
      return;
    }
    // Same port and env, so open windows recover on their next request.
    console.error(`[server] exited unexpectedly (code ${code}); restarting.`);
    setTimeout(() => { if (!serverStopping && !serverProcess) startServer(); }, 500);
  });
  observability.observeServer(serverProcess);
}

function canListenOnPort(port) {
  return new Promise((resolve) => {
    const server = net.createServer()
      .once('error', () => resolve(false))
      .once('listening', () => {
        server.close(() => resolve(true));
      })
      .listen(port, HOST);
  });
}

async function findAvailablePort(startPort, endPort) {
  for (let port = startPort; port <= endPort; port += 1) {
    if (await canListenOnPort(port)) return port;
  }
  throw new Error(`No free local port found from ${startPort} to ${endPort}`);
}

async function startInstalledAppShell() {
  resolveUserPath();
  if (!isDev && !process.env.PORT) setAppPort(await findAvailablePort(APP_PORT_RANGE[0], APP_PORT_RANGE[1]));
  process.env.CORTEX_INSTALLED_APPS_DIR = path.join(ACTIVE_PRODUCT_USER_DATA, 'installed-apps');
  const shellTitle = INSTALLED_APP_SHELL.title || `${ACTIVE_PRODUCT_PROFILE.marketingName} App`;
  app.setName(shellTitle);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: shellTitle, submenu: [
      { role: 'about', label: appLocale.t('appMenuAbout', { app: shellTitle }) },
      { type: 'separator' },
      { role: 'hide', label: appLocale.t('shellHide', { app: shellTitle }) },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit', label: appLocale.t('shellQuit', { app: shellTitle }) },
    ] },
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ]));
  let shellQuitRequested = false;
  installedAppController = createInstalledAppController({
    app,
    BrowserWindow,
    dialog,
    globalShortcut,
    ipcMain,
    Menu,
    nativeImage,
    Notification,
    protocol,
    session,
    shell,
    Tray,
    getMainWindow: () => null,
    getAppUrl: () => APP_URL,
    productProfile: ACTIVE_PRODUCT_PROFILE,
    storageDir: ACTIVE_PRODUCT_USER_DATA,
    reconcileLaunchers: false,
    registerDeepLinks: false,
    openSourceProject: async (_conversation, record) => {
      const link = installedAppSourceDeepLink(record?.id, ACTIVE_PRODUCT_PROFILE.id);
      if (!link) throw new Error('The installed app source link is invalid.');
      await shell.openExternal(link);
    },
    onUserClosedLastWindow: () => {
      if (shellQuitRequested) return;
      shellQuitRequested = true;
      app.quit();
    },
  });
  await installedAppController.start();
  startServer();
  await waitForServer(APP_URL);
  try {
    await installedAppController.open(INSTALLED_APP_SHELL.id);
  } catch (error) {
    dialog.showErrorBox(INSTALLED_APP_SHELL.title || appLocale.t('errInstalledAppTitle'), error?.message || appLocale.t('errInstalledAppOpen'));
    app.quit();
    return;
  }
  app.on('activate', () => { void installedAppController?.open(INSTALLED_APP_SHELL.id); });
}

async function createWindow() {
  const hideForWindowsReleaseSmoke = process.platform === 'win32'
    && app.isPackaged
    && !!process.env.CORTEX_WINDOWS_RELEASE_SMOKE_FILE;
  const win = new BrowserWindow(buildMainWindowOptions({
    preloadPath: path.join(__dirname, 'preload.js'),
    productId: ACTIVE_PRODUCT_PROFILE.id,
  }));
  mainWindow = win;

  let workspaceRevealed = false;
  const revealWorkspace = () => {
    if (workspaceRevealed || win.isDestroyed()) return;
    workspaceRevealed = true;
    if (!hideForWindowsReleaseSmoke) {
      win.show();
      win.focus();
    }
    closeStartupWindow();
    logStartupMilestone('workspace-visible');
  };
  win.once('ready-to-show', revealWorkspace);

  win.on('close', (event) => {
    if (process.platform === 'win32' && localConciergeWindowsInboundRuntime?.state?.().enabled && !electronExplicitQuit) {
      event.preventDefault();
      win.hide();
    }
  });

  // Open target=_blank / external links in the user's default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    const destination = resolveWindowOpenTarget(url, {
      internalBrowserAvailable: !!internalBrowser,
    });
    if (destination === 'internal') {
      // navigate() reveals the dock itself, so a click is visible immediately
      // even while a slow page is still loading. The page belongs to the
      // session on screen; an ownerless page is hidden from every session dock.
      const opening = sessionWorkbenchCurrentOwner && typeof internalBrowser.navigateForWorkspace === 'function'
        ? internalBrowser.navigateForWorkspace(sessionWorkbenchCurrentOwner, url)
        : internalBrowser.navigate(url);
      Promise.resolve(opening).catch((error) => {
        // A page that fails or is superseded by a second click (ERR_ABORTED)
        // is a load failure the dock already shows. Only a browser that could
        // not start at all falls back to the system browser; otherwise every
        // extra click would open another external tab.
        if (typeof error?.code === 'string' && error.code.startsWith('ERR_')) {
          console.warn('Internal browser could not finish loading the link:', error.code);
          return;
        }
        console.error('Failed to open link in the internal browser:', error);
        void shell.openExternal(url);
      });
    } else if (destination === 'external') {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.on('closed', () => {
    if (mainWindow !== win) return;
    sessionWorkbenchFocusedOwner = null;
    sessionWorkbenchCurrentOwner = null;
    mainWindow = null;
    // On Windows/Linux the persistent pet would otherwise keep the process
    // alive after the workspace closes. macOS intentionally keeps both the app
    // and its system-global pet alive until the user explicitly quits Cortex.
    if (process.platform !== 'darwin') petController?.suspendForMainClose();
    else petController?.setActivity({ activity: 'idle', contextId: null, outcome: 'stopped' });
  });
  win.on('restore', () => {
    if (macroHudActiveMode) macroHudMinimizedMainWindow = false;
  });
  win.on('show', () => {
    if (macroHudActiveMode && mainWindow === win && !win.isMinimized()) {
      macroHudMinimizedMainWindow = false;
    }
  });

  try {
    await win.loadURL(APP_URL);
    // `ready-to-show` normally fires first. Keep a deterministic fallback for
    // GPU/driver combinations that complete navigation without emitting it.
    revealWorkspace();
  } catch (error) {
    closeStartupWindow();
    if (mainWindow === win) mainWindow = null;
    if (!win.isDestroyed()) win.destroy();
    throw error;
  }
  return win;
}

const mainWindowRecovery = createMainWindowRecovery({
  getMainWindow: () => mainWindow,
  createWindow,
});

async function restoreCortexWorkspace() {
  // Chat HUD deliberately hides the workspace and its attached views. Closing
  // it first uses its own restore sequence rather than exposing a hidden view
  // above a newly shown workspace.
  // The Jarvis HUD hides nothing, so it stays while the workspace comes forward.
  if (chatHudController?.status?.().open && !chatHudController.status().target?.jarvis) {
    try {
      await chatHudController.close();
    } catch (error) {
      console.error('Failed to close Chat HUD while restoring Cortex workspace:', error);
    }
  }
  const recovered = await mainWindowRecovery.ensureMainWindowVisible();
  try {
    await petController?.start();
  } catch (error) {
    // The workspace is usable even if the auxiliary pet cannot be recreated.
    console.error('Failed to restore desktop pet with Cortex workspace:', error);
  }
  return recovered;
}

async function openCompletedSession(activation, pendingKind = null) {
  return taskNotificationActivation.activate(activation, pendingKind);
}

// A ChatGPT dot message opens the workspace and that dot's panel, not a session.
async function openDotFromNotification(activation) {
  const recovered = await restoreCortexWorkspace();
  const contents = recovered?.window?.webContents;
  if (!contents || contents.isDestroyed?.()) return false;
  contents.send('dots:open', { dotId: activation.dotId });
  return true;
}

if (isPrimaryCortexInstance) {
  if (INSTALLED_APP_SHELL) {
    app.on('second-instance', () => { if (installedAppController) void installedAppController.open(INSTALLED_APP_SHELL.id); });
  } else {
    installSecondInstanceFocusHandler(app, restoreCortexWorkspace, console.error, async (argv) => {
      const link = installedAppDeepLinkFromArgs(argv, ACTIVE_PRODUCT_PROFILE.id);
      if (link) {
        if (installedAppController) await installedAppController.handleDeepLink(link);
        else pendingInstalledAppDeepLink = link;
        return true;
      }
      const sourceLink = installedAppSourceDeepLinkFromArgs(argv, ACTIVE_PRODUCT_PROFILE.id);
      if (!sourceLink) return false;
      if (installedAppController && taskNotificationActivation) await installedAppController.handleSourceDeepLink(sourceLink);
      else pendingInstalledAppSourceDeepLink = sourceLink;
      return true;
    });
  }
}

if (!INSTALLED_APP_SHELL) app.on('open-url', (event, url) => {
  const link = installedAppDeepLinkFromArgs([url], ACTIVE_PRODUCT_PROFILE.id);
  if (link) {
    event.preventDefault();
    if (installedAppController) void installedAppController.handleDeepLink(link);
    else pendingInstalledAppDeepLink = link;
    return;
  }
  const sourceLink = installedAppSourceDeepLinkFromArgs([url], ACTIVE_PRODUCT_PROFILE.id);
  if (!sourceLink) return;
  event.preventDefault();
  if (installedAppController && taskNotificationActivation) void installedAppController.handleSourceDeepLink(sourceLink);
  else pendingInstalledAppSourceDeepLink = sourceLink;
});

function smokeCheck(condition, message) {
  if (!condition) throw new Error(message);
}

async function fetchSmokeJson(url, options) {
  const response = await fetch(url, options);
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { /* reported below */ }
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}: ${text.slice(0, 400)}`);
  return payload;
}

async function waitForSmokeTerminal(id, predicate, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const events = releaseSmokeTerminalEvents.filter((event) => event.payload?.id === id);
    if (predicate(events)) return events;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for packaged terminal ${id}`);
}

async function runWindowsReleaseSmoke() {
  const reportFile = process.env.CORTEX_WINDOWS_RELEASE_SMOKE_FILE;
  if (!reportFile || !app.isPackaged || process.platform !== 'win32') return false;
  const startedAt = new Date().toISOString();
  const report = { ok: false, startedAt, appUrl: APP_URL, checks: {} };
  try {
    const rootResponse = await fetch(APP_URL);
    smokeCheck(rootResponse.ok, `Root UI returned HTTP ${rootResponse.status}`);
    const rootText = await rootResponse.text();
    smokeCheck(/<html/i.test(rootText), 'Root UI did not return HTML');
    report.checks.rootUi = true;

    const status = await fetchSmokeJson(`${APP_URL}/api/status`);
    smokeCheck(status?.settings && typeof status.settings === 'object', 'Status route did not return settings');
    report.checks.status = true;

    const localStatus = await fetchSmokeJson(`${APP_URL}/api/local-llm/status`);
    smokeCheck(localStatus?.configured === true, 'Packaged server did not load the configured local endpoint');
    smokeCheck(localStatus?.reachable === true, `Configured local endpoint was not reachable: ${localStatus?.error || 'unknown'}`);
    smokeCheck(Array.isArray(localStatus?.models) && localStatus.models.includes('cortex-smoke:latest'), 'Deterministic local model was not discovered');
    report.checks.localDiscovery = true;

    const inference = await fetchSmokeJson(`${APP_URL}/api/local-llm/release-smoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Return the deterministic release smoke response.' }),
    });
    smokeCheck(inference?.ok === true, 'Local adapter smoke route did not complete');
    smokeCheck(JSON.stringify(inference.response).includes('CORTEX_LOCAL_SMOKE_OK'), 'Local adapter did not return the deterministic inference response');
    report.checks.localInference = true;

    const browserSnapshot = await fetchSmokeJson(internalBrowser?.bridgeUrl());
    smokeCheck(browserSnapshot && typeof browserSnapshot === 'object', 'Internal browser bridge did not return a snapshot');
    report.checks.internalBrowserBridge = true;

    const computerResult = await fetchSmokeJson(computerControlBridge?.url(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'wait', args: { ms: 10 } }),
    });
    smokeCheck(JSON.stringify(computerResult).includes('Waited 10ms'), 'Computer-control bridge wait action failed');
    report.checks.computerControl = true;

    const first = terminalController.create({ cwd: PROJECT_DIR, cols: 90, rows: 25 });
    smokeCheck(terminalController.resize({ id: first.id, cols: 100, rows: 30 }), 'Packaged terminal resize failed');
    smokeCheck(terminalController.write({ id: first.id, data: 'echo CORTEX_PTY_SMOKE && exit\r' }), 'Packaged terminal write failed');
    const firstEvents = await waitForSmokeTerminal(first.id, (events) =>
      events.some((event) => event.channel === 'terminal:exit')
      && events.some((event) => event.channel === 'terminal:data' && String(event.payload.data).includes('CORTEX_PTY_SMOKE')),
    );
    smokeCheck(terminalController.kill({ id: first.id }) === true, 'Kill-after-exit was not harmless');
    const second = terminalController.create({ cwd: PROJECT_DIR, cols: 80, rows: 20 });
    smokeCheck(terminalController.write({ id: second.id, data: 'exit\r' }), 'Recreated packaged terminal write failed');
    await waitForSmokeTerminal(second.id, (events) => events.some((event) => event.channel === 'terminal:exit'));
    report.checks.terminal = {
      firstPid: first.pid,
      secondPid: second.pid,
      firstEventCount: firstEvents.length,
      recreated: true,
    };

    const standalone = path.join(process.resourcesPath, 'standalone');
    for (const relative of [
      'server.js',
      path.join('scripts', 'computer-mcp', 'server.mjs'),
      path.join('scripts', 'cortex-mcp', 'server.mjs'),
      path.join('addons', 'cua-driver', 'runtime-descriptor.json'),
      path.join('node_modules', 'node-pty', 'package.json'),
    ]) {
      smokeCheck(fs.existsSync(path.join(standalone, relative)), `Packaged asset is missing: ${relative}`);
    }
    report.checks.packagedAssets = true;
    report.ok = true;
  } catch (error) {
    report.error = error instanceof Error ? error.stack || error.message : String(error);
  }
  report.completedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(reportFile), { recursive: true });
  const temporary = `${reportFile}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(report, null, 2)}\n`);
  fs.renameSync(temporary, reportFile);
  if (!report.ok) console.error('[windows-release-smoke]', report.error);
  return true;
}

function runElectronDevelopmentSmoke() {
  const reportFile = process.env.CORTEX_ELECTRON_DEV_SMOKE_FILE;
  if (!reportFile || !isDev) return false;
  const loadedUrl = mainWindow?.webContents.getURL() || '';
  const report = {
    ok: Boolean(
      mainWindow
      && !mainWindow.isDestroyed()
      && loadedUrl
      && new URL(loadedUrl).origin === new URL(APP_URL).origin,
    ),
    platform: process.platform,
    electron: process.versions.electron,
    appUrl: APP_URL,
    loadedUrl,
  };
  fs.mkdirSync(path.dirname(reportFile), { recursive: true });
  const temporary = `${reportFile}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(report, null, 2)}\n`);
  fs.renameSync(temporary, reportFile);
  return true;
}

function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function pluralize(count, singular, plural = `${singular}s`) {
  return Number(count) === 1 ? singular : plural;
}

function liveFresh(live, mode) {
  return !!(
    live &&
    live.mode === mode &&
    live.action &&
    typeof live.action.label === 'string' &&
    typeof live.updatedAt === 'number' &&
    Date.now() - live.updatedAt <= 2000
  );
}

function recorderStateAlive(state) {
  if (!state || state.status !== 'recording') return false;
  if (state.pid === process.pid) {
    try {
      return computerControlBridge?.actionMacroStatus?.().recording === true;
    } catch {
      return false;
    }
  }
  return pidAlive(state.pid);
}

function readMacroHudSnapshot() {
  const recorderState = readJsonFile(path.join(RECORDINGS_DIR, '.recorder-state.json'));
  const replayState = readJsonFile(path.join(RECORDINGS_DIR, '.replay-state.json'));
  const live = readJsonFile(path.join(RECORDINGS_DIR, '.macro-live.json'));
  const recordingActive = recorderStateAlive(recorderState);
  const replayActive = replayState?.status === 'replaying' && pidAlive(replayState.pid);

  if (recordingActive) {
    const action = liveFresh(live, 'recording') ? live.action : { kind: 'idle', label: appLocale.t('macroRecording') };
    return {
      active: true,
      status: {
        visible: true,
        mode: 'recording',
        updatedAt: Date.now(),
        recordingName: recorderState.name,
        action,
      },
      recorderState,
      replayState,
    };
  }

  if (replayActive) {
    const fallbackLabel = replayState.stepIndex && replayState.stepCount
      ? `Replaying step ${replayState.stepIndex}/${replayState.stepCount}...`
      : 'Replaying...';
    const action = liveFresh(live, 'replaying') ? live.action : { kind: 'idle', label: fallbackLabel };
    return {
      active: true,
      status: {
        visible: true,
        mode: 'replaying',
        updatedAt: Date.now(),
        recordingName: replayState.recordingName,
        stepIndex: replayState.stepIndex,
        stepCount: replayState.stepCount,
        action,
      },
      recorderState,
      replayState,
    };
  }

  return { active: false, recorderState, replayState };
}

function terminalMacroHudStatus(mode, snapshot) {
  if (mode === 'replaying') {
    const replay = snapshot.replayState;
    if (replay?.status === 'error') {
      return {
        visible: true,
        mode: 'replaying',
        terminal: true,
        error: true,
        action: {
          kind: 'idle',
          label: replay.stepIndex ? `Replay failed at step ${replay.stepIndex}` : 'Replay failed',
        },
      };
    }
    if (replay?.status === 'done') {
      return {
        visible: true,
        mode: 'replaying',
        terminal: true,
        action: { kind: 'idle', label: appLocale.t('macroComplete') },
      };
    }
    return {
      visible: true,
      mode: 'replaying',
      terminal: true,
      error: true,
      action: { kind: 'idle', label: appLocale.t('macroStopped') },
    };
  }

  const recorder = snapshot.recorderState;
  if (recorder?.status === 'error') {
    return {
      visible: true,
      mode: 'recording',
      terminal: true,
      error: true,
      action: { kind: 'idle', label: appLocale.t('macroFailed') },
    };
  }
  if (recorder?.status === 'done') {
    const stepCount = Number(recorder.stepCount) || 0;
    return {
      visible: true,
      mode: 'recording',
      terminal: true,
      action: { kind: 'idle', label: `Saved · ${stepCount} ${pluralize(stepCount, 'step')}` },
    };
  }
  return {
    visible: true,
    mode: 'recording',
    terminal: true,
    action: { kind: 'idle', label: appLocale.t('macroEnd') },
  };
}

function ensureMacroHudWindow() {
  if (macroHudWindow && !macroHudWindow.isDestroyed()) return macroHudWindow;
  macroHudLoaded = false;
  macroHudWindow = new BrowserWindow({
    width: 430,
    height: 56,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: process.platform === 'win32',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'macro-hud-preload.js'),
    },
  });
  try {
    if (process.platform === 'darwin') macroHudWindow.setAlwaysOnTop(true, 'screen-saver');
    else macroHudWindow.setAlwaysOnTop(true);
  } catch {}
  try {
    macroHudWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {}
  macroHudWindow.setIgnoreMouseEvents(false);
  macroHudWindow.on('closed', () => {
    macroHudWindow = null;
    macroHudLoaded = false;
  });
  macroHudWindow.webContents.once('did-finish-load', () => {
    macroHudLoaded = true;
    if (macroHudPendingStatus) sendMacroHudStatus(macroHudPendingStatus);
  });
  macroHudWindow.loadFile(path.join(__dirname, 'macro-hud.html')).catch((err) => {
    console.error('Failed to load macro HUD:', err);
  });
  return macroHudWindow;
}

function positionMacroHudWindow() {
  if (!macroHudWindow || macroHudWindow.isDestroyed()) return;
  const display = screen.getPrimaryDisplay();
  const { x, y, width } = display.workArea;
  const [windowWidth] = macroHudWindow.getSize();
  const next = {
    x: Math.round(x + width / 2 - windowWidth / 2),
    y: Math.round(y + 8),
  };
  if (macroHudLastPosition && macroHudLastPosition.x === next.x && macroHudLastPosition.y === next.y) return;
  macroHudWindow.setPosition(next.x, next.y, false);
  macroHudLastPosition = next;
  writeMacroHudBounds();
}

function writeMacroHudBounds() {
  if (process.platform !== 'win32') return;
  if (!macroHudWindow || macroHudWindow.isDestroyed()) return;
  try {
    const bounds = macroHudWindow.getBounds();
    const display = screen.getDisplayMatching(bounds);
    const scaleFactor = Number(display?.scaleFactor) || 1;
    const stopBounds = {
      x: bounds.x + bounds.width - 76,
      y: bounds.y + 8,
      width: 64,
      height: bounds.height - 16,
    };
    fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
    fs.writeFileSync(MACRO_HUD_BOUNDS_FILE, JSON.stringify({
      updatedAt: Date.now(),
      bounds,
      stopBounds,
      physicalBounds: {
        x: Math.round(bounds.x * scaleFactor),
        y: Math.round(bounds.y * scaleFactor),
        width: Math.round(bounds.width * scaleFactor),
        height: Math.round(bounds.height * scaleFactor),
      },
      physicalStopBounds: {
        x: Math.round(stopBounds.x * scaleFactor),
        y: Math.round(stopBounds.y * scaleFactor),
        width: Math.round(stopBounds.width * scaleFactor),
        height: Math.round(stopBounds.height * scaleFactor),
      },
      scaleFactor,
    }));
  } catch {}
}

function clearMacroHudBounds() {
  if (process.platform !== 'win32') return;
  try {
    fs.unlinkSync(MACRO_HUD_BOUNDS_FILE);
  } catch {}
}

function sendMacroHudStatus(status) {
  macroHudPendingStatus = status;
  if (!macroHudWindow || macroHudWindow.isDestroyed() || !macroHudLoaded) return;
  macroHudWindow.webContents.send('macro-hud:status', status);
}

async function stopActionMacroFromHud() {
  if (computerControlBridge?.actionMacroStop) {
    return computerControlBridge.actionMacroStop();
  }
  const actionMacroUrl = computerControlBridge?.actionMacroUrl?.() || process.env.ELECTRON_ACTION_MACRO_URL;
  if (!actionMacroUrl) throw new Error('Action macro bridge unavailable');
  const res = await fetch(actionMacroUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'stop' }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload?.error || 'Could not stop action macro recording');
  return payload;
}

ipcMain.handle('macro-hud:stop-recording', () => stopActionMacroFromHud());

function showMacroHud(status) {
  if (macroHudHideTimer) {
    clearTimeout(macroHudHideTimer);
    macroHudHideTimer = null;
  }
  const hud = ensureMacroHudWindow();
  positionMacroHudWindow();
  writeMacroHudBounds();
  if (!hud.isVisible()) hud.showInactive();
  sendMacroHudStatus(status);
  if (!macroHudActiveMode && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMinimized()) {
    macroHudMinimizedMainWindow = true;
    mainWindow.minimize();
  }
  macroHudActiveMode = status.mode;
  macroHudLastStatus = status;
}

function hideMacroHud() {
  if (macroHudWindow && !macroHudWindow.isDestroyed()) {
    sendMacroHudStatus({ ...(macroHudLastStatus || {}), visible: false });
    setTimeout(() => {
      if (macroHudWindow && !macroHudWindow.isDestroyed()) macroHudWindow.hide();
    }, 160).unref?.();
  }
  if (macroHudMinimizedMainWindow && mainWindow && !mainWindow.isDestroyed() && mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  macroHudMinimizedMainWindow = false;
  macroHudActiveMode = null;
  macroHudLastStatus = null;
  clearMacroHudBounds();
}

function tickMacroHud() {
  const snapshot = readMacroHudSnapshot();
  if (snapshot.active) {
    showMacroHud(snapshot.status);
    return;
  }
  if (!macroHudActiveMode || macroHudHideTimer) return;
  const terminal = terminalMacroHudStatus(macroHudActiveMode, snapshot);
  ensureMacroHudWindow();
  positionMacroHudWindow();
  if (macroHudWindow && !macroHudWindow.isDestroyed() && !macroHudWindow.isVisible()) {
    macroHudWindow.showInactive();
  }
  sendMacroHudStatus(terminal);
  macroHudLastStatus = terminal;
  macroHudHideTimer = setTimeout(() => {
    macroHudHideTimer = null;
    hideMacroHud();
  }, 1200);
  macroHudHideTimer.unref?.();
}

function startMacroHudController() {
  if (macroHudPollTimer) return;
  macroHudPollTimer = setInterval(tickMacroHud, 250);
  macroHudPollTimer.unref?.();
  screen.on('display-metrics-changed', positionMacroHudWindow);
  screen.on('display-added', positionMacroHudWindow);
  screen.on('display-removed', positionMacroHudWindow);
  tickMacroHud();
}

function stopMacroHudController() {
  if (macroHudPollTimer) clearInterval(macroHudPollTimer);
  if (macroHudHideTimer) clearTimeout(macroHudHideTimer);
  macroHudPollTimer = null;
  macroHudHideTimer = null;
  screen.off('display-metrics-changed', positionMacroHudWindow);
  screen.off('display-added', positionMacroHudWindow);
  screen.off('display-removed', positionMacroHudWindow);
  if (macroHudWindow && !macroHudWindow.isDestroyed()) macroHudWindow.destroy();
  macroHudWindow = null;
  macroHudLoaded = false;
  macroHudLastPosition = null;
  clearMacroHudBounds();
}

// Workspace/sidebar panels the View menu can show or hide. The renderer
// owns the actual visibility state; these checkbox items mirror it and forward
// user clicks back as toggle requests. Keys match the renderer's switch.
const VIEW_ITEMS = [
  { key: 'terminal', labelKey: 'viewTerminal', accelerator: 'CmdOrCtrl+J' },
  { key: 'browser', labelKey: 'viewBrowser', accelerator: 'CmdOrCtrl+Shift+B' },
  { key: 'simulator', labelKey: 'viewSimulator', accelerator: 'CmdOrCtrl+Shift+I', visible: process.platform === 'darwin' || process.platform === 'win32' },
  { key: 'changes', labelKey: 'viewChanges', accelerator: 'CmdOrCtrl+Shift+G' },
  { key: 'whatsapp', labelKey: 'viewWhatsapp', accelerator: null },
  { key: 'telegram', labelKey: 'viewTelegram', accelerator: null },
  { key: 'remoteResume', labelKey: 'viewReflex', accelerator: null },
];

const viewItemId = (key) => `view-${key}`;

// Electron's native About panel (app.setAboutPanelOptions) only renders
// plain, unstyled text — no custom font weights, no links, no interactive
// content. This instead opens a real window pointed at the app's own
// `/about` page (same origin as the main window, so it can call `/api/*`
// directly), reusing the exact self-update and CLI-updates UI already built
// for the in-app About panel.
//
// Deliberately NOT parented to mainWindow: this is also the recovery path
// for "Check for Updates…" when the main window has crashed or won't open —
// it only needs the local Next server (independent of any renderer), so it
// must stay usable even when mainWindow is destroyed, hung, or missing.
function showAboutWindow() {
  if (aboutWindow && !aboutWindow.isDestroyed()) {
    aboutWindow.show();
    aboutWindow.focus();
    return;
  }

  aboutWindow = new BrowserWindow({
    width: 520,
    height: 760,
    minWidth: 460,
    minHeight: 480,
    title: `About ${ACTIVE_PRODUCT_PROFILE.marketingName}`,
    backgroundColor: '#111111',
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'about-preload.js'),
    },
  });
  aboutWindow.setMenuBarVisibility(false);
  // The page's own <title> (from the Next.js layout) would otherwise
  // overwrite this once it loads.
  aboutWindow.on('page-title-updated', (event) => event.preventDefault());
  aboutWindow.once('closed', () => {
    aboutWindow = null;
  });
  aboutWindow.loadURL(`${APP_URL}/about`);
}

// Runs the same check the in-app updater uses (GET /api/update against the
// local Next server). If an update is available it starts it immediately and
// opens the About panel so progress is visible; otherwise it confirms the app
// is current. Shared by the macOS app menu and the Windows/Linux Help menu.
// This is the manual fallback for a user who wants to update without waiting
// on the background auto-updater (e.g. after the app crashed mid-update).
/** For Jarvis Live: the same check, answered in words instead of a native dialog it cannot read. */
async function checkForUpdatesForVoice(install) {
  const response = await fetch(`${APP_URL}/api/update`);
  if (!response.ok) throw new Error(appLocale.t('dlgUpdateCheckFailMsg'));
  const check = await response.json();
  if (check?.updateAvailable) {
    if (!install) return 'An update is available and was not installed. Ask the user whether to install it.';
    await checkForUpdatesFromMenu();
    return 'The update is installing; its progress is in the About window.';
  }
  return check?.current
    ? appLocale.t('dlgUpToDateVer', { app: ACTIVE_PRODUCT_PROFILE.marketingName, v: check.current })
    : appLocale.t('dlgUpToDatePlain', { app: ACTIVE_PRODUCT_PROFILE.marketingName });
}

async function checkForUpdatesFromMenu() {
  try {
    const checkRes = await fetch(`${APP_URL}/api/update`);
    if (!checkRes.ok) throw new Error(`HTTP ${checkRes.status}`);
    const check = await checkRes.json();
    if (check?.checkFailure) {
      await dialog.showMessageBox(mainWindow ?? undefined, {
        type: check.checkFailure === 'empty' ? 'info' : 'error',
        title: appLocale.t(check.checkFailure === 'empty' ? 'dlgNoUpdatesTitle' : 'dlgUpdateCheckFailTitle'),
        message: appLocale.t(check.checkFailure === 'empty' ? 'w3iNoRelease' : 'w3iReleaseAccess'),
      });
      return;
    }
    if (check?.updateAvailable) {
      const startRes = await fetch(`${APP_URL}/api/update`, { method: 'POST' });
      if (!startRes.ok) throw new Error(`HTTP ${startRes.status}`);
      showAboutWindow();
    } else {
      await dialog.showMessageBox(mainWindow ?? undefined, {
        type: 'info',
        title: appLocale.t('dlgNoUpdatesTitle'),
        message: check?.current
          ? appLocale.t('dlgUpToDateVer', { app: ACTIVE_PRODUCT_PROFILE.marketingName, v: check.current })
          : appLocale.t('dlgUpToDatePlain', { app: ACTIVE_PRODUCT_PROFILE.marketingName }),
      });
    }
  } catch (error) {
    console.error('Check for Updates failed:', error);
    await dialog.showMessageBox(mainWindow ?? undefined, {
      type: 'error',
      title: appLocale.t('dlgUpdateCheckFailTitle'),
      message: appLocale.t('dlgUpdateCheckFailMsg'),
    });
  }
}

// The list lives in the workspace renderer, so bring that window back first: on
// macOS the app keeps running after it closes. Chat HUD visibility is only known
// here, so it travels with the request.
async function showKeyboardShortcuts() {
  try {
    await restoreCortexWorkspace();
    mainWindow?.webContents.send('keyboard-shortcuts:show', { chatHud: process.env.CORTEX_CHAT_HUD === '1' });
  } catch (error) {
    console.error('Failed to show keyboard shortcuts:', error);
  }
}

async function showSettings() {
  try {
    await restoreCortexWorkspace();
    mainWindow?.webContents.send('settings:show');
  } catch (error) {
    console.error('Failed to show Settings:', error);
  }
}

async function handleWorkbenchShortcut(command) {
  const focusedWindow = BrowserWindow.getFocusedWindow();
  const focusedWindowIsSecondary = !!focusedWindow && focusedWindow !== mainWindow;
  if (focusedWindowIsSecondary) {
    if (command?.action === 'close' && !focusedWindow.isDestroyed()) focusedWindow.close();
    return;
  }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (command?.action === 'activate' && Number.isInteger(command.index) && command.index >= 0 && command.index < 9) {
    mainWindow.webContents.focus();
    mainWindow.webContents.send('session-workbench:shortcut', { action: 'activate', index: command.index });
    return;
  }
  if (command?.action !== 'close') return;

  const focusedContents = webContents.getFocusedWebContents();
  const nativeOwner = internalBrowser?.sessionWorkspaceOwnerForWebContents?.(focusedContents?.id) || null;
  const target = resolveWorkbenchCloseTarget({
    nativeOwner,
    rendererOwner: sessionWorkbenchFocusedOwner,
  });
  if (target.kind === 'secondary-window') {
    if (focusedWindow && !focusedWindow.isDestroyed()) focusedWindow.close();
    return;
  }
  if (target.kind === 'workbench') {
    mainWindow.webContents.focus();
    mainWindow.webContents.send('session-workbench:shortcut', { action: 'close', workspaceOwner: target.ownerKey });
    return;
  }

  if (workspaceCloseConfirmationActive) return;
  workspaceCloseConfirmationActive = true;
  try {
    const result = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: appLocale.t('dlgCloseTitle', { app: ACTIVE_PRODUCT_PROFILE.marketingName }),
      message: appLocale.t('dlgCloseMsg', { app: ACTIVE_PRODUCT_PROFILE.marketingName }),
      detail: appLocale.t('dlgCloseDetail'),
      buttons: [appLocale.t('btnCancel'), appLocale.t('btnCloseWindow')],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (result.response === 1 && mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
  } finally {
    workspaceCloseConfirmationActive = false;
  }
}

// Builds and installs the application menu. We replace Electron's default menu,
// so the standard roles (app/edit/window) must be re-declared or their shortcuts
// (Copy/Paste/Select-All, window controls) are lost.
function buildAppMenu() {
  const settingsMenuItem = {
    label: appLocale.t('appMenuSettings'),
    accelerator: 'CmdOrCtrl+,',
    click: () => { void showSettings(); },
  };
  const template = [
    ...(process.platform === 'darwin'
      ? [
          {
            label: app.name,
            submenu: [
              {
                label: appLocale.t('appMenuAbout', { app: app.name }),
                click: () => { void showAboutWindow(); },
              },
              // Runs the same check the in-app updater uses (GET /api/update
              // against the local Next server). If an update is available it
              // starts it immediately and opens the About panel so progress
              // is visible; otherwise it just confirms the app is current.
              // This is the manual fallback for a user who wants to update
              // without waiting on the background auto-updater (e.g. after
              // the app crashed mid-update and needs a nudge to retry).
              { id: 'check-updates', label: appLocale.t('appMenuCheckUpdates'), click: () => { void checkForUpdatesFromMenu(); } },
              settingsMenuItem,
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]
      : []),
    { label: appLocale.t('appMenuFile'), submenu: [
      { label: appLocale.t('appMenuNewSession'), accelerator: 'CmdOrCtrl+N', click: () => mainWindow?.webContents.send('session:action', 'new-session') },
      { label: appLocale.t('appMenuNewFolder'), accelerator: 'CmdOrCtrl+Shift+N', click: () => mainWindow?.webContents.send('session:action', 'new-folder') },
      ...(process.platform === 'darwin' ? [] : [{ type: 'separator' }, settingsMenuItem]),
    ] },
    { role: 'editMenu' },
    {
      label: appLocale.t('appMenuView'),
      submenu: [
        ...VIEW_ITEMS.map((item) => ({
          id: viewItemId(item.key),
          label: appLocale.t(item.labelKey),
          type: 'checkbox',
          checked: false,
          ...(item.accelerator ? { accelerator: item.accelerator } : {}),
          ...('visible' in item ? { visible: item.visible } : {}),
          click: () => {
            mainWindow?.webContents.send('view:toggle', item.key);
          },
        })),
        { type: 'separator' },
        // Chat HUD is a standalone item, deliberately outside VIEW_ITEMS: that
        // array is a checkbox-mirror protocol where the renderer owns
        // visibility and the menu only reflects it. HUD visibility is owned
        // by Electron main (electron/chat-hud-main.js), so its checked state
        // is driven by the controller's own onChanged broadcast instead
        // (plans/cortex-chat-hud/03-target-architecture.md §4 "Menu integration").
        {
          id: 'chat-hud-toggle',
          label: appLocale.t('viewChatHud'),
          type: 'checkbox',
          checked: false,
          visible: process.env.CORTEX_CHAT_HUD === '1',
          accelerator: 'CmdOrCtrl+Shift+H',
          // With Jarvis Live the global shortcut (startJarvisLive) owns the keys; the menu only shows them.
          registerAccelerator: !JARVIS_LIVE_ENABLED,
          click: async () => {
            if (JARVIS_LIVE_ENABLED) { await chatHudController?.toggleJarvis(); return; }
            const status = chatHudController?.status();
            if (status?.open) await chatHudController?.close();
            else mainWindow?.webContents.send('chat-hud:request-open');
          },
        },
        {
          id: 'view-dive',
          label: appLocale.t('viewDive'),
          // Disabled until the workspace reports an eligible ChatGPT plan.
          enabled: diveAvailable,
          // An installed Skydive opens from any screen; otherwise the chat composer starts the call.
          click: async () => {
            const skydive = await skydiveController?.status().catch(() => null);
            if (skydive?.installed && (await skydiveController.launch()).ok) return;
            mainWindow?.show();
            mainWindow?.webContents.send('view:toggle', 'dive');
          },
        },
        {
          id: 'desktop-pet-toggle',
          label: appLocale.t('viewDesktopPet'),
          type: 'checkbox',
          checked: petController?.status().settings.enabled ?? true,
          click: async (item) => {
            try {
              await petController?.updateSettings({ enabled: item.checked });
            } catch (error) {
              item.checked = petController?.status().settings.enabled ?? false;
              console.error('Failed to update desktop pet visibility:', error);
            }
          },
        },
        // Keep the default dev affordances (reload, DevTools, zoom) that
        // replacing Electron's built-in View menu would otherwise remove. Dev
        // builds get the full set; packaged builds only need DevTools for support.
        { type: 'separator' },
        ...(isDev
          ? [
              { role: 'reload' },
              { role: 'forceReload' },
              { role: 'toggleDevTools' },
              { type: 'separator' },
              { role: 'resetZoom' },
              { role: 'zoomIn' },
              { role: 'zoomOut' },
            ]
          : [{ role: 'toggleDevTools' }]),
        // Packaged macOS adds its own Toggle Full Screen item. The unpackaged
        // development app does not, so keep Electron's role there.
        ...(process.platform === 'darwin' && !isDev
          ? []
          : [...(isDev ? [{ type: 'separator' }] : []), { role: 'togglefullscreen' }]),
      ],
    },
    createWorkbenchWindowMenu({
      onShortcut: (command) => { void handleWorkbenchShortcut(command); },
      labels: {
        window: appLocale.t('windowMenu'),
        close: appLocale.t('windowClose'),
        switchTab: appLocale.t('windowSwitchTab'),
        tab: (index) => appLocale.t('windowTab', { n: index }),
      },
    }),
    {
      role: 'help',
      submenu: [
        { label: appLocale.t('helpShortcuts'), click: () => { void showKeyboardShortcuts(); } },
        // macOS keeps these in the app menu; Windows/Linux have no app menu, so
        // they live under Help.
        ...(process.platform === 'darwin'
          ? []
          : [
              { type: 'separator' },
              { label: appLocale.t('appMenuAbout', { app: app.name }), click: () => { void showAboutWindow(); } },
              { id: 'check-updates', label: appLocale.t('appMenuCheckUpdates'), click: () => { void checkForUpdatesFromMenu(); } },
            ]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// The renderer pushes its current panel visibility whenever it changes (and once
// on load), so the menu checkmarks stay in sync with both the menu itself and the
// in-app header buttons that toggle the same state.
// Whether the signed-in ChatGPT plan includes Dive; only the workspace knows.
let diveAvailable = false;
ipcMain.on('view:dive-available', (event, available) => {
  if (event.sender !== mainWindow?.webContents) return;
  diveAvailable = available === true;
  const item = Menu.getApplicationMenu()?.getMenuItemById('view-dive');
  if (item) item.enabled = diveAvailable;
});

ipcMain.on('view:state', (_event, state) => {
  const menu = Menu.getApplicationMenu();
  if (!menu || !state || typeof state !== 'object') return;
  for (const item of VIEW_ITEMS) {
    const menuItem = menu.getMenuItemById(viewItemId(item.key));
    if (menuItem) menuItem.checked = state[item.key] === true;
  }
});

// Renderer locale switch (Settings › Appearance › Display language): apply the
// new locale to native surfaces immediately without an app restart. The
// renderer awaits this handler before reloading, so the menu rebuild lands.
ipcMain.handle('app:set-locale', async (event, locale) => {
  if (!isExactTrustedTopFrame(event, mainWindow, APP_URL)) return { ok: false };
  const applied = appLocale.setLocale(locale);
  try {
    buildAppMenu();
  } catch (error) {
    console.error('[locale] failed to rebuild app menu:', error);
  }
  try {
    if (lastWindowsInboundTrayState) updateWindowsInboundTray(lastWindowsInboundTrayState);
  } catch (error) {
    console.error('[locale] failed to rebuild tray menu:', error);
  }
  return { locale: applied };
});

ipcMain.on('session-workbench:focus', (event, payload) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return;
  const ownerKey = payload?.ownerKey;
  if (payload?.focused === true && validWorkbenchFocusOwner(ownerKey)) {
    sessionWorkbenchFocusedOwner = ownerKey;
  } else if (payload?.focused === false && (!ownerKey || ownerKey === sessionWorkbenchFocusedOwner)) {
    sessionWorkbenchFocusedOwner = null;
  }
});

ipcMain.on('session-workbench:current', (event, payload) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return;
  const ownerKey = payload?.ownerKey;
  sessionWorkbenchCurrentOwner = validWorkbenchFocusOwner(ownerKey) ? ownerKey : null;
});

ipcMain.handle('open-external', async (_event, url) => {
  if (typeof url !== 'string') {
    throw new Error('Unsupported external URL');
  }
  let target;
  try {
    target = new URL(url);
  } catch {
    throw new Error('Unsupported external URL');
  }
  const allowedHosts = new Set([
    'claude.ai',
    'claude.com',
    'claude.anthropic.com',
    'github.com',
    // Codex CLI device sign-in on hosts that use the system browser.
    'auth.openai.com',
    // Antigravity CLI sign-in: Google OAuth consent page in the system browser.
    'accounts.google.com',
    // Cortex Builder signing setup: the Apple account pages need the user's
    // real browser session (Apple ID sign-in, 2FA), not the embedded browser.
    'developer.apple.com',
    'appstoreconnect.apple.com',
    // Cortex Builder's "Get Builder Pass" opens the Cortex site in the user's
    // own browser, where they buy the pass.
    'thisiscortex.com',
    'www.thisiscortex.com',
    // ChatGPT Dots "Open in ChatGPT" when the desktop app is not installed:
    // the user's own browser is where they are signed in to chatgpt.com.
    'chatgpt.com',
  ]);
  if (target.protocol !== 'https:' || !allowedHosts.has(target.hostname.toLowerCase())) {
    throw new Error('Unsupported external URL');
  }
  await shell.openExternal(target.href);
  return true;
});

// Brings the calling window back to the front after a flow that finished in the
// system browser (e.g. Codex sign-in). Each OS guards against background apps
// taking focus: macOS needs app.focus({ steal: true }); Windows' foreground lock
// usually turns focus() into a taskbar flash, so briefly raising the window to
// always-on-top is the accepted way to surface it; Linux WMs honour focus().
ipcMain.handle('focus-main-window', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return false;
  if (win.isMinimized()) win.restore();
  win.show();
  if (process.platform === 'darwin') app.focus({ steal: true });
  if (process.platform === 'win32' && !win.isAlwaysOnTop()) {
    win.setAlwaysOnTop(true);
    win.focus();
    win.setAlwaysOnTop(false);
  } else {
    win.focus();
  }
  return true;
});

// Reveals a local file/folder path from a chat transcript in Finder (macOS) or
// Explorer (Windows/Linux). Local paths here always come from the agent's own
// filesystem access, so this doesn't grant new capability beyond what the CLI
// already has — it just surfaces a path the agent already touched.
ipcMain.handle('show-item-in-folder', (_event, filePath) => {
  if (typeof filePath !== 'string' || !filePath.trim()) return false;
  shell.showItemInFolder(filePath);
  return true;
});

// The standalone About window is sandboxed and its preload cannot reach the
// clipboard, so its "Copy system info" button asks the main process. Only that
// window may call this, and only with a bounded string.
ipcMain.handle('about:copy-text', (event, text) => {
  if (!aboutWindow || aboutWindow.isDestroyed() || event.sender !== aboutWindow.webContents) {
    throw new Error('Only the About window can use this clipboard bridge.');
  }
  if (typeof text !== 'string' || text.length > 20_000) throw new Error('Clipboard text is invalid.');
  clipboard.writeText(text);
  return true;
});

// Opens an App Store install log in a text editor. The renderer passes only a
// product id, never a path: the file always lives in ~/.cortex-ai-sessions-w3i/logs,
// so the path is derived here and no caller can point this at an arbitrary file.
// macOS `open -t` uses the registered default text editor rather than the
// default handler for `.log` (which is Console.app, not what a user reading an
// installer failure wants). If the log does not exist yet, fall back to
// revealing the logs folder so the click still does something explainable.
// Opens Xcode's Mac App Store page. Callbot's audio-driver build needs
// xcodebuild, which the Command Line Tools do not ship, and pointing the user at
// the store page is the only fix. Takes no argument on purpose: the destination
// is fixed, so nothing reachable from the renderer can redirect it elsewhere.
const XCODE_APP_STORE_URL = 'macappstore://apps.apple.com/app/xcode/id497799835';

// Opens the OS storage settings for the disk-space warning. Takes no argument on
// purpose: the destination is chosen here per platform, so nothing reachable from
// the renderer can redirect it. Returns false where no such pane exists.
const DISK_STORAGE_SETTINGS_URLS = {
  darwin: 'x-apple.systempreferences:com.apple.settings.Storage',
  win32: 'ms-settings:storagesense',
};
ipcMain.handle('disk-space:open-storage', async () => {
  const url = DISK_STORAGE_SETTINGS_URLS[process.platform];
  if (!url) return false;
  try { await shell.openExternal(url); return true; } catch { return false; }
});

require('./storage-main').registerStorageIpc({
  ipcMain, shell, dialog, session, app, isDev,
  getWindow: () => mainWindow,
  isTrusted: (event) => isExactTrustedTopFrame(event, mainWindow, APP_URL),
  stateDir: DATA_DIR,
});

ipcMain.handle('open-xcode-in-app-store', async () => {
  try {
    await shell.openExternal(XCODE_APP_STORE_URL);
    return true;
  } catch {
    // Falling back to the web listing still gets the user to the same place if
    // the macappstore: scheme is not registered.
    await shell.openExternal('https://apps.apple.com/app/xcode/id497799835').catch(() => undefined);
    return false;
  }
});

ipcMain.handle('open-log-file', async (_event, productId) => {
  if (typeof productId !== 'string' || !/^[a-z0-9][a-z0-9-]*$/i.test(productId)) return false;
  // Must match lib/install-log.ts: support logs are product-owned and must not
  // move when a development session selects a different project checkout.
  const logDir = path.join(DATA_DIR, 'logs');
  const filePath = path.join(logDir, `install-${productId}.log`);
  if (!fs.existsSync(filePath)) {
    if (fs.existsSync(logDir)) shell.openPath(logDir);
    return false;
  }
  if (process.platform === 'darwin') {
    try {
      spawn('open', ['-t', filePath], { detached: true, stdio: 'ignore' }).unref();
      return true;
    } catch {
      // Fall through to the cross-platform handler below.
    }
  }
  const error = await shell.openPath(filePath);
  return !error;
});

function obsidianConfigPath() {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'obsidian', 'obsidian.json');
  }
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'obsidian', 'obsidian.json');
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'obsidian', 'obsidian.json');
}

function readObsidianConfig() {
  const configFile = obsidianConfigPath();
  try {
    const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    if (config && typeof config === 'object' && !Array.isArray(config)) return config;
  } catch {
    /* no readable Obsidian config yet */
  }
  return {};
}

// Adds the vault to Obsidian's global config so `obsidian://open?vault=<id>`
// resolves even for a vault Obsidian has never opened. Returns the new id.
function registerObsidianVault(vaultPath, existingId) {
  const configFile = obsidianConfigPath();
  const config = readObsidianConfig();
  const vaults = config.vaults && typeof config.vaults === 'object' && !Array.isArray(config.vaults)
    ? config.vaults
    : {};
  // Obsidian vault ids are 16 lowercase hex chars.
  const id = existingId || randomBytes(8).toString('hex');
  vaults[id] = { path: vaultPath, ts: Date.now() };
  config.vaults = vaults;
  fs.mkdirSync(path.dirname(configFile), { recursive: true });
  fs.writeFileSync(configFile, JSON.stringify(config));
  return id;
}

function knownObsidianVault(vaultPath) {
  const realVaultPath = fs.realpathSync(vaultPath);
  const config = readObsidianConfig();
  const vaults = config.vaults && typeof config.vaults === 'object' && !Array.isArray(config.vaults)
    ? config.vaults
    : {};
  for (const [id, vault] of Object.entries(vaults)) {
    if (!vault || typeof vault !== 'object' || typeof vault.path !== 'string') continue;
    try {
      if (fs.realpathSync(vault.path) === realVaultPath) return { id, ts: vault.ts };
    } catch {
      if (path.resolve(vault.path) === realVaultPath) return { id, ts: vault.ts };
    }
  }
  return null;
}

function runningObsidianPids() {
  return new Promise((resolve) => {
    execFile('pgrep', ['-x', 'Obsidian'], (error, stdout = '') => {
      resolve(error ? [] : stdout.split(/\s+/).map(Number).filter((pid) => Number.isInteger(pid) && pid > 0));
    });
  });
}

// True when a running Obsidian launched before `timestampMs`, i.e. it loaded
// obsidian.json before the vault was registered and cannot see it. Vaults
// without a registration time are treated as already visible.
async function obsidianStartedBefore(timestampMs) {
  if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) return false;
  for (const pid of await runningObsidianPids()) {
    const startedAt = await new Promise((resolve) => {
      execFile('ps', ['-o', 'lstart=', '-p', String(pid)], (error, stdout = '') => {
        resolve(error ? NaN : Date.parse(stdout.trim()));
      });
    });
    // An unreadable start time is treated as stale: a restart is cheaper than a dead button.
    if (!Number.isFinite(startedAt) || startedAt < timestampMs) return true;
  }
  return false;
}

async function waitForObsidianExit(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await runningObsidianPids()).length) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return !(await runningObsidianPids()).length;
}

// A running Obsidian only reads obsidian.json at startup, so it must be fully
// gone before the URL is delivered. The AppleScript quit can silently do
// nothing (e.g. Automation permission not granted), and an open modal alert —
// such as Obsidian's own "Vault not found" from an earlier attempt — blocks
// both it and SIGTERM. Confirm each step and escalate; Obsidian persists note
// edits as they are typed, so the final SIGKILL loses at most a pending save.
async function quitObsidianAndWait() {
  if (!(await runningObsidianPids()).length) return;
  await new Promise((resolve) => execFile('osascript', ['-e', 'tell application "Obsidian" to quit'], () => resolve()));
  if (await waitForObsidianExit(3000)) return;
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    for (const pid of await runningObsidianPids()) {
      try { process.kill(pid, signal); } catch { /* already exited */ }
    }
    if (await waitForObsidianExit(3000)) return;
    console.warn('[open-in-obsidian] Obsidian still running after signal', { signal });
  }
}

// Opens the Knowledge Graph Obsidian vault root. The actual vault is
// `<state>/obsidian`; `Knowledge Graph/` is just a content folder inside it.
ipcMain.handle('open-in-obsidian', async (_event, vaultPath) => {
  if (typeof vaultPath !== 'string' || !vaultPath.trim()) return false;
  const target = path.resolve(vaultPath);
  if (!fs.existsSync(path.join(target, '.obsidian'))) return false;
  try {
    // Opening a folder path directly (`open -a Obsidian <folder>`) only makes
    // Obsidian show its vault picker — it won't open the folder as a vault it
    // doesn't already know. The reliable path on every OS is the
    // `obsidian://open?vault=<id>` URL scheme, which requires the vault to be
    // registered in obsidian.json first, so register it when it's new.
    const known = knownObsidianVault(target);
    const vaultId = known ? known.id : registerObsidianVault(target);
    const registeredAt = known ? known.ts : Date.now();
    const uri = `obsidian://open?vault=${encodeURIComponent(vaultId)}`;

    if (process.platform === 'darwin') {
      // A running Obsidian only reads obsidian.json at startup, so a vault we
      // just registered is invisible to it — quit it first so the relaunch
      // picks up the new vault. (One-time, on first open of this vault.)
      // Also covers a vault registered by an earlier click while this same
      // Obsidian process kept running (its quit never took effect).
      if (await obsidianStartedBefore(registeredAt)) {
        await quitObsidianAndWait();
        // Obsidian may rewrite obsidian.json from memory as it exits.
        if (!knownObsidianVault(target)) registerObsidianVault(target, vaultId);
      }
      // Launch by the app's bundle path when we know it, not by name: a fresh
      // install copies Obsidian.app into /Applications with `cp -R`, which does
      // not register it with LaunchServices, so `open -a Obsidian` fails with
      // "Unable to find application" until the app is launched once. Opening the
      // bundle path directly both launches and registers it. `open -a <app>
      // <uri>` routes the obsidian:// URL through the app's URL handler.
      const appPath = installedObsidianPath();
      const openArgs = appPath ? ['-a', appPath, uri] : ['-a', 'Obsidian', uri];
      await new Promise((resolve, reject) => {
        execFile('open', openArgs, (error) => error ? reject(error) : resolve());
      });
    } else {
      // On Windows a silent install doesn't register the obsidian:// protocol
      // until Obsidian's first launch, so shell.openExternal would show the
      // "get an app" dialog. Launch the exe directly with the URI instead —
      // Electron apps accept their protocol URL as a command-line argument.
      const obsidianExe = process.platform === 'win32' ? installedObsidianPath() : null;
      if (obsidianExe) {
        if (!known) {
          // A running Obsidian only reads obsidian.json at startup; restart it
          // so the freshly registered vault is visible. (One-time, first open.)
          await new Promise((resolve) => execFile('taskkill', ['/IM', 'Obsidian.exe', '/F'], () => resolve()));
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
        const child = spawn(obsidianExe, [uri], { detached: true, stdio: 'ignore' });
        child.unref();
      } else {
        await shell.openExternal(uri);
      }
    }
    return true;
  } catch {
    // Last-resort platform fallback. This may only reveal/open the folder on
    // some systems, but is better than making the button appear dead.
    return new Promise((resolve) => {
      const [cmd, args] =
        process.platform === 'darwin' ? ['open', [target]]
        : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', target]]
        : ['xdg-open', [target]];
      execFile(cmd, args, (error) => resolve(!error));
    });
  }
});

// Lets the web UI trigger the permission flow on demand — e.g. just before a
// computer-use turn, or after a capture tool reports the grant is missing.
ipcMain.handle('ensure-screen-recording', () => ensureScreenRecordingAccess({ interactive: true }));

ipcMain.handle('ensure-microphone', async () => {
  if (process.platform !== 'darwin') return 'granted';
  const status = systemPreferences.getMediaAccessStatus('microphone');
  if (status === 'granted') return status;
  if (status === 'not-determined') {
    const granted = await systemPreferences.askForMediaAccess('microphone');
    return granted ? 'granted' : systemPreferences.getMediaAccessStatus('microphone');
  }
  // `mainWindow` is hidden while the chat HUD is open (electron/chat-hud-main.js
  // hideMainWindowForHud), and Electron does not reliably surface a dialog
  // sheeted to a hidden parent — the call can resolve with nothing ever drawn
  // on screen, which reads as "the button did nothing" from the HUD's Jarvis
  // voice toggle. Prefer whichever window is actually focused/visible right
  // now (the HUD itself, if that's what triggered this) over always assuming
  // it's the main window.
  const dialogParent = BrowserWindow.getFocusedWindow() ?? (mainWindow?.isVisible() ? mainWindow : undefined);
  const { response } = await dialog.showMessageBox(dialogParent, {
    type: 'info',
    buttons: [appLocale.t('btnOpenSysSettings'), appLocale.t('btnCancel')],
    defaultId: 0,
    cancelId: 1,
    title: appLocale.t('dlgMicTitle'),
    message: appLocale.t('dlgMicMsg'),
    detail: appLocale.t('dlgMicDetail'),
  });
  if (response === 0) {
    shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
  }
  return status;
});

ipcMain.handle('local-concierge-windows-call-audio:probe', async () => {
  if (!windowsCallAudioEnabled()) return false;
  try {
    return await runWindowsCallAudioProbe({ platform: process.platform });
  } catch {
    return false;
  }
});

ipcMain.handle('local-concierge-windows-call-audio:status', async () => {
  if (process.platform !== 'win32') {
    return {
      schemaVersion: 1,
      platform: process.platform,
      ready: false,
      reason: 'unsupported_platform',
      missing: [],
    };
  }
  try {
    return await readWindowsCallAudioStatus({ platform: process.platform });
  } catch {
    return {
      schemaVersion: 1,
      platform: process.platform,
      ready: false,
      reason: 'probe_failed',
      missing: ['Cortex AI Voice', 'Cortex Phone Mic', 'Cortex Call Output', 'Cortex Call Capture'],
    };
  }
});

ipcMain.handle('local-concierge-windows-phone-automation:probe', async () => {
  if (!windowsPhoneAutomationEnabled() || !localConciergeWindowsPhoneAutomation) {
    return {
      ok: false,
      currentCall: 'unknown',
      state: 'unknown',
      keypad: false,
      connectedCard: false,
      accumulatorEmpty: false,
    };
  }
  try {
    const result = await localConciergeWindowsPhoneAutomation.probe();
    return {
      ok: result?.ok === true,
      currentCall: result?.currentCall === 'idle' || result?.currentCall === 'busy' ? result.currentCall : 'unknown',
      state: ['idle', 'ringing', 'connected'].includes(result?.state) ? result.state : 'unknown',
      keypad: result?.keypad === true,
      connectedCard: result?.connectedCard === true,
      accumulatorEmpty: result?.accumulatorEmpty === true,
    };
  } catch {
    return {
      ok: false,
      currentCall: 'unknown',
      state: 'unknown',
      keypad: false,
      connectedCard: false,
      accumulatorEmpty: false,
    };
  }
});

// The drag-into-System-Settings popup, built on first use (needs `ready`).
let permissionFlow = null;
async function showPermissionFlow(target, options) {
  if (process.platform !== 'darwin') return false;
  try {
    permissionFlow ??= createPermissionFlow({
      app, BrowserWindow, ipcMain, screen, shell, systemPreferences, nativeImage, appLocale,
    });
    return await permissionFlow.show(target, options);
  } catch (error) {
    console.error('[permission-flow] unavailable', error);
    return false;
  }
}

// Same contract as revealCuaDriverPermission, which stays as the fallback.
async function revealComputerPermission(target, openExternal) {
  return (await showPermissionFlow(target)) || revealCuaDriverPermission(target, openExternal);
}

// Starting Jarvis voice surfaces the popup while a grant is still missing;
// with everything granted (or off macOS) nothing opens.
ipcMain.handle('permission-flow:ensure', async (event, target) => {
  if (!isTrustedRenderer(event?.senderFrame?.url || '', APP_URL)) return false;
  // A named target comes from a setup screen that already lists the steps.
  if (target === 'accessibility') return showPermissionFlow(target, { helperOnly: true });
  return showPermissionFlow();
});

// Read-only grant state for setup checklists. Never prompts.
ipcMain.handle('permission-flow:status', (event) => {
  if (process.platform !== 'darwin') return null;
  if (!isTrustedRenderer(event?.senderFrame?.url || '', APP_URL)) return null;
  return {
    accessibility: systemPreferences.isTrustedAccessibilityClient(false) === true,
    microphone: systemPreferences.getMediaAccessStatus('microphone') === 'granted',
  };
});

// Experimental voice-with-screen computer control. Off unless opted in; see
// plans/jarvis-live-computer-control.md.
let jarvisLive = null;
const JARVIS_HUD_SHORTCUT = 'CommandOrControl+Shift+H';
/** Jarvis was asked for Cortex while another app is in front, so focus has to be taken. */
async function bringCortexToFront() {
  const win = (await restoreCortexWorkspace())?.window || mainWindow;
  if (!win || win.isDestroyed()) throw new Error('The Cortex window could not be opened.');
  if (win.isMinimized()) win.restore();
  if (process.platform === 'darwin') {
    app.show();
    app.focus({ steal: true });
  }
  win.show();
  win.moveTop();
  win.focus();
  return win;
}

/** `cortex_menu` from a chat or its voice: main owns the menu bar, so no renderer is involved. */
async function pressAppMenu({ item, confirm, close }) {
  if (!jarvisLive) return { ok: false, error: 'The Cortex menu is not available in this build.' };
  try {
    return { ok: true, text: (await jarvisLive.menu({ item, confirm, close })).text };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

/** `cortex_click_block` from a chat or its voice: the Jarvis HUD's switch. */
async function setCortexClickBlock({ blocked }) {
  if (!jarvisLive) return { ok: false, error: 'Jarvis Live is not available in this build.' };
  return { ok: true, blocked: jarvisLive.clickBlock(blocked) };
}

function startJarvisLive() {
  if (!JARVIS_LIVE_ENABLED) return;
  jarvisLive = setupJarvisLive({
    app, ipcMain, screen, globalShortcut, desktopCapturer, session, BrowserWindow, systemPreferences,
    driver: () => cuaDriverController,
    arbitration: () => desktopOverlayArbitration,
    isTrustedSender: (event) => isTrustedRenderer(event?.senderFrame?.url || '', APP_URL),
    hud: () => chatHudController,
    showCortex: bringCortexToFront,
    mainWindow: () => mainWindow,
    internalBrowser: {
      activeView: () => internalBrowser?.activeViewForWorkspace(sessionWorkbenchCurrentOwner) ?? null,
      open: async (url) => {
        if (!internalBrowser) throw new Error('The Internal Browser is not available.');
        if (sessionWorkbenchCurrentOwner) await internalBrowser.navigateForWorkspace(sessionWorkbenchCurrentOwner, url);
        else await internalBrowser.navigate(url);
      },
    },
    turboAccess: async () => {
      const response = await fetch(`${APP_URL}/api/computer-backend/skyreverse`, { method: 'POST' });
      return response.ok ? response.json() : null;
    },
    onLine: (line) => chatHudController?.addTranscriptLine(line),
    getMenu: () => Menu.getApplicationMenu(),
    menuRunners: { 'check-updates': checkForUpdatesForVoice },
  });
  // The HUD is Jarvis: one shortcut opens or closes it over any app.
  const registered = globalShortcut.register(JARVIS_HUD_SHORTCUT, () => {
    chatHudController?.toggleJarvis().catch((error) => console.error('[jarvis-live] HUD toggle failed:', error.message));
  });
  if (!registered) console.warn(`[jarvis-live] ${JARVIS_HUD_SHORTCUT} is taken by another app; use View > Chat HUD.`);
}

/** Adds screen capture for a live Jarvis call to another permission policy. */
function withJarvisLiveCapture(policy) {
  return {
    allowsPermissionCheck: (...args) => policy.allowsPermissionCheck(...args) === true,
    allowsPermissionRequest: (...args) => policy.allowsPermissionRequest(...args) === true
      || jarvisLive?.allowsPermissionRequest(...args) === true,
  };
}

const ACTION_MACRO_PERMISSION_DIALOGS = {
  accessibility: {
    title: 'Step 1: Grant Accessibility',
    button: 'Open Accessibility Settings',
    message: 'Allow Accessibility so Cortex can record mouse clicks and keyboard shortcuts.',
    detail:
      'Open System Settings -> Privacy & Security -> Accessibility, enable Cortex, then quit and reopen Cortex. ' +
      'After reopening, try Action macro again and Cortex will check the next permission.',
    url: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  },
  inputMonitoring: {
    title: 'Step 2: Grant Input Monitoring',
    button: 'Open Input Monitoring Settings',
    message: 'Allow Input Monitoring so Cortex can receive keyboard and mouse events.',
    detail:
      'Open System Settings -> Privacy & Security -> Input Monitoring, enable Cortex, then quit and reopen Cortex. ' +
      'After reopening, start Action macro again.',
    url: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent',
  },
};

ipcMain.handle('show-action-macro-permission', async (_event, payload = {}) => {
  if (process.platform !== 'darwin') return 'unsupported';
  const kind = typeof payload?.kind === 'string' ? payload.kind : '';
  const prompt = ACTION_MACRO_PERMISSION_DIALOGS[kind];
  if (!prompt) return 'unsupported';
  if (kind === 'accessibility' && await showPermissionFlow('accessibility')) return 'opened';
  const { response } = await dialog.showMessageBox(mainWindow ?? undefined, {
    type: 'info',
    buttons: [prompt.button, 'Later'],
    defaultId: 0,
    cancelId: 1,
    title: prompt.title,
    message: prompt.message,
    detail: prompt.detail,
  });
  if (response === 0) {
    await shell.openExternal(prompt.url).catch(() => undefined);
    return 'opened';
  }
  return 'cancelled';
});

ipcMain.handle('open-files-and-folders-settings', async (_event, pane) => {
  if (process.platform !== 'darwin') return false;
  // iCloud Drive, cloud storage and external volumes are granted under Full
  // Disk Access; Desktop/Documents/Downloads under Files and Folders.
  const anchor = pane === 'full-disk-access' ? 'Privacy_AllFiles' : 'Privacy_FilesAndFolders';
  try {
    await shell.openExternal(
      `x-apple.systempreferences:com.apple.preference.security?${anchor}`,
    );
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('pick-directory', async (_event, intent) => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'createDirectory'],
    ...(intent === 'create' ? { title: appLocale.t('dlgPickCreateTitle'), buttonLabel: appLocale.t('dlgPickUseFolder'), message: appLocale.t('dlgPickCreateMsg') } : {}),
  });
  if (result.canceled) return null;
  return result.filePaths[0] || null;
});

ipcMain.handle('show-open-directory-dialog', async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: appLocale.t('dlgPickExtFolder'),
    properties: ['openDirectory'],
  });
  if (result.canceled) return null;
  return result.filePaths[0] || null;
});

ipcMain.handle('show-open-file-dialog', async (_event, options = {}) => {
  if (!mainWindow) return null;
  const title = typeof options.title === 'string' && options.title.trim()
    ? options.title.trim()
    : undefined;
  const filters = Array.isArray(options.filters) ? options.filters : undefined;
  const result = await dialog.showOpenDialog(mainWindow, {
    title,
    properties: ['openFile'],
    filters,
  });
  if (result.canceled) return null;
  return result.filePaths[0] || null;
});

// macOS gates screen capture behind the Screen Recording privacy permission,
// granted to the *responsible* app at the top of the launch chain. In a packaged
// build that's this app, and the Next server plus the codex app-server it spawns
// inherit the grant — so `screencapture` (still or video) works for headless
// agent turns. Check it only when a screen-using feature asks for it; first open
// should not prompt for a capability the user has not started using.
//
// NOTE (dev): `next dev` is launched from your terminal/IDE, not from this
// Electron process, so in `electron:dev` the responsible app for the codex-spawned
// capture is that terminal app (e.g. VS Code) — grant Screen Recording there too.
// Prompt at most once per session for the manual path, so a feature that
// retries (e.g. several capture attempts in one turn) doesn't stack dialogs.
let screenAccessPromptedThisRun = false;

async function getScreenRecordingAccessStatus() {
  const reported = systemPreferences.getMediaAccessStatus('screen');
  if (reported === 'granted') return 'granted';

  // Electron's screen status can lag or report conservatively across macOS
  // versions. Treat a real thumbnail capture as the source of truth.
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 32, height: 32 },
    });
    const canCapture = sources.some((source) => source.thumbnail && !source.thumbnail.isEmpty());
    if (canCapture) return 'granted';
  } catch {
    // no access yet, or no capturer available
  }

  return reported;
}

async function ensureScreenRecordingAccess({ interactive } = {}) {
  if (process.platform !== 'darwin') return 'granted';

  const status = await getScreenRecordingAccessStatus();
  if (status === 'granted') return 'granted';

  if (interactive && !screenAccessPromptedThisRun) {
    screenAccessPromptedThisRun = true;
    if (await showPermissionFlow('screen-recording')) return status;
    const { response } = await dialog.showMessageBox(mainWindow ?? undefined, {
      type: 'info',
      buttons: ['Open System Settings', 'Later'],
      defaultId: 0,
      cancelId: 1,
      title: 'Screen Recording permission needed',
      message: 'Allow Screen Recording so the assistant can capture or record your screen.',
      detail:
        'Open System Settings → Privacy & Security → Screen Recording, enable this app, ' +
        'then quit and reopen it. macOS only applies the change after a relaunch.',
    });
    if (response === 0) {
      shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
    }
  }
  return status;
}

app.whenReady().then(async () => {
  if (INSTALLED_APP_SHELL) {
    try { await startInstalledAppShell(); }
    catch (error) {
      dialog.showErrorBox(INSTALLED_APP_SHELL.title || 'Installed app', error?.message || 'The installed app host could not start.');
      app.quit();
    }
    return;
  }
  logStartupMilestone('electron-ready');
  const hideStartupForWindowsReleaseSmoke = process.platform === 'win32'
    && app.isPackaged
    && !!process.env.CORTEX_WINDOWS_RELEASE_SMOKE_FILE;
  if (!hideStartupForWindowsReleaseSmoke) {
    startupWindow = createStartupWindow({
      BrowserWindow,
      productName: ACTIVE_PRODUCT_PROFILE.marketingName,
    });
  }
  await observability.start();
  const { startHealthObserver } = require('./observability/health');
  if (!reportingSmoke) startHealthObserver({ app, host: observability, config: observability.config,
    directory: path.join(app.getPath('userData'), 'observability'), getAppUrl: () => APP_URL, powerMonitor });
  if (reportingSmoke) {
    const ready = setInterval(() => {
      if (!mainWindow || mainWindow.webContents.isLoading() || !mainWindow.webContents.getURL().startsWith(APP_URL)) return;
      clearInterval(ready); void reportingSmoke.run(mainWindow, observability, APP_URL);
    }, 200);
    ready.unref();
  }
  // Packaged builds get their Dock icon from the app bundle (mac.icon), but a
  // dev run (`electron .`) shows the default Electron icon — set it explicitly.
  if (isDev && process.platform === 'darwin' && app.dock) {
    try {
      app.dock.setIcon(path.join(__dirname, '..', 'assets', 'icon.png'));
    } catch {
      // non-fatal: dev convenience only
    }
  }
  resolveUserPath();
  // Renderer-facing bridges validate the exact Cortex origin. Pick the
  // packaged server port before those bridges capture APP_URL, otherwise a
  // port collision could leave an origin guard pinned to the stale default.
  if (!isDev && !process.env.PORT) {
    setAppPort(await findAvailablePort(APP_PORT_RANGE[0], APP_PORT_RANGE[1]));
  }
  if (app.isPackaged && process.platform === 'darwin') {
    // A production app double-click does not inherit shell feature flags.
    // Enable the reviewed call path only when the signed app resources carry
    // a complete, hash-pinned production artifact. Explicit operator values
    // (including a disable value) remain authoritative.
    enablePackagedCallAudioFeatureDefaults({
      env: process.env,
      resourcesPath: process.resourcesPath,
      isPackaged: app.isPackaged,
      platform: process.platform,
    });
    callAudioInstallerController = createCallAudioInstallerController({
      ipcMain,
      shell,
      getMainWindow: () => mainWindow,
      getAppUrl: () => APP_URL,
      resourcesPath: process.resourcesPath,
      isPackaged: app.isPackaged,
      getInstalledState: createPackagedCallAudioInstalledStateReader((doctorPath) => new Promise((resolve, reject) => {
        execFile(doctorPath, [], {
          cwd: '/',
          encoding: 'utf8',
          env: { NODE_ENV: 'production' },
          timeout: 2500,
          maxBuffer: 4096,
        }, (error, stdout) => {
          if (error) reject(error);
          else resolve(stdout);
        });
      })),
    });
    callAudioInstallerController.registerIpc();
  }
  // Camera access is leased per renderer by the feature that needs it (e.g. a QR scan); without a
  // lease the policy refuses video.
  const cameraCaptureLease = createCameraCaptureLease();
  registerMainMediaPermissionPolicy({
    targetSession: session.defaultSession,
    getAppUrl: () => APP_URL,
    getMainWebContents: () => mainWindow?.webContents ?? null,
    allowsVideoCapture: (webContents) => cameraCaptureLease.allows(webContents),
    getAllowedWebContents: () => [localConciergeWindowsInboundMediaWindow?.webContents?.(), chatHudController?.getWebContents?.()].filter(Boolean),
    additionalPermissionPolicy: withJarvisLiveCapture((taskNotificationPermissionController = createTaskNotificationPermissionController({
      app,
      appUserModelId: ACTIVE_INSTANCE_IDENTITY.appUserModelId,
      ipcMain,
      shell,
      Notification,
      getAppUrl: () => APP_URL,
      getMainWebContents: () => mainWindow?.webContents ?? null,
    })).policy),
  });
  startJarvisLive();
  taskNotificationPreferencesController = createTaskNotificationPreferencesController({
    app,
    dialog,
    ipcMain,
    protocol,
    getAppUrl: () => APP_URL,
    getMainWebContents: () => mainWindow?.webContents ?? null,
    getMainWindow: () => mainWindow,
  });
  taskNotificationPreferencesController.registerProtocol();
  chatLockController = createChatLockController({
    app,
    ipcMain,
    safeStorage,
    systemPreferences,
    getAppUrl: () => APP_URL,
    getMainWindow: () => mainWindow,
    isTrustedSecondarySender: (event) => chatPopupController?.isPopupSender?.(event) === true || chatHudController?.ownsWebContents?.(event.sender) === true,
    notifySecondary: (channel, payload) => { chatPopupController?.broadcast?.(channel, payload); chatHudController?.broadcast?.(channel, payload); },
  });
  pointerContextController = createPointerContextController({
    ipcMain,
    screen,
    BrowserWindow,
    app,
    getAppUrl: () => APP_URL,
    getMainWebContents: () => mainWindow?.webContents ?? null,
  });
  pointerContextController.register();
  // Real Skydive (OpenAI, installed by ChatGPT.app): Cortex hosts/launches it
  // like Jarvis voice; no Cortex voice pipeline is involved.
  skydiveController = createSkydiveController({
    ipcMain,
    getAppUrl: () => APP_URL,
    notify: (channel, payload) => { mainWindow?.webContents?.send(channel, payload); },
  });
  skydiveController.register();
  voiceController = createVoiceController({
    onSpeechStart: () => pointerContextController?.noteSpeechStart(),
    ipcMain,
    getAppUrl: () => APP_URL,
    scriptsDir: isDev ? path.join(__dirname, '..', 'scripts') : path.join(process.resourcesPath, 'standalone', 'scripts'),
    sttRuntimeDir: path.join(app.getPath('userData'), 'voice-stt'),
    externalRuntime: installedVoiceRuntime('stt'),
  });
  try {
    // Do not await model warm-up here. The UI receives an explicit warming
    // state instead of blocking the entire desktop window on Whisper startup.
    await voiceController.start();
  } catch (err) {
    console.error('Failed to start realtime voice bridge:', err);
  }
  terminalController = createTerminalController({
    ipcMain,
    getMainWindow: () => mainWindow,
    projectDir: PROJECT_DIR,
    onEvent: process.env.CORTEX_WINDOWS_RELEASE_SMOKE_FILE
      ? (channel, payload) => releaseSmokeTerminalEvents.push({ channel, payload })
      : undefined,
  });
  internalBrowser = createInternalBrowserController({
    BrowserWindow,
    WebContentsView,
    ipcMain,
    session,
    getMainWindow: () => mainWindow,
    preferredBridgePort: Number(process.env.ELECTRON_INTERNAL_BROWSER_PORT) || 0,
    storageDir: app.getPath('userData'),
    diagnosticsDir: PROJECT_DIR,
    extensionsDir: path.join(INTERNAL_BROWSER_DIR, 'extensions'),
    // In development, scripts/electron-dev.js starts Next with a per-launch
    // bridge token before Electron starts. Pass that same token into the
    // controller; otherwise the controller would generate a second token and
    // every Gemini/Grok web-history request would be rejected as Forbidden.
    webConversationToken: process.env.ELECTRON_WEB_CONVERSATION_TOKEN,
    aiTraderToken: process.env.ELECTRON_AI_TRADER_TOKEN,
    getAppStoreLifecycleToken: () => process.env.ELECTRON_APP_APPROVAL_TOKEN || '',
    getAppUrl: () => APP_URL,
    webAuthn: INTERNAL_BROWSER_WEBAUTHN,
  });
  iosSimulatorController = createIosSimulatorController({
    ipcMain,
    getMainWindow: () => mainWindow,
    isPackaged: app.isPackaged,
  });
  if (process.platform === 'darwin') {
    try {
      process.env.ELECTRON_IOS_SIMULATOR_URL = await iosSimulatorController.startBridge();
      process.env.ELECTRON_IOS_SIMULATOR_TOKEN = iosSimulatorController.bridgeLaunchToken();
    } catch (error) {
      delete process.env.ELECTRON_IOS_SIMULATOR_URL;
      delete process.env.ELECTRON_IOS_SIMULATOR_TOKEN;
      console.error('Failed to start iOS Simulator bridge:', error);
    }
  }
  androidEmulatorController = createAndroidEmulatorController({
    ipcMain,
    getMainWindow: () => mainWindow,
    ownershipFile: path.join(app.getPath('userData'), 'android-emulator-owned.json'),
  });
  await androidEmulatorController.reapOrphans();
  if (androidEmulatorController.supported()) {
    try {
      process.env.ELECTRON_ANDROID_EMULATOR_URL = await androidEmulatorController.startBridge();
      process.env.ELECTRON_ANDROID_EMULATOR_TOKEN = androidEmulatorController.bridgeLaunchToken();
    } catch (error) {
      delete process.env.ELECTRON_ANDROID_EMULATOR_URL;
      delete process.env.ELECTRON_ANDROID_EMULATOR_TOKEN;
      console.error('Failed to start Android Emulator bridge:', error);
    }
  }
  aiTraderController = createAiTraderController({
    appendInstallLog: appendAppStoreInstallLog,
    BrowserWindow,
    Notification,
    utilityProcess,
    ipcMain,
    dialog,
    shell,
    getMainWindow: () => mainWindow,
    getAppUrl: () => APP_URL,
    internalBrowser,
    storageDir: app.getPath('userData'),
    monitorSnapshotDir: PROJECT_DIR,
    packageRoot: path.join(process.env.CORTEX_APPS_ROOT || path.join(DATA_DIR, 'appstore'), 'ai-trader'),
    uiToken: process.env.ELECTRON_AI_TRADER_UI_TOKEN,
  });
  callAssistantWindow = createCallAssistantWindow({
    BrowserWindow,
    ipcMain,
    getMainWindow: () => mainWindow,
    getAppUrl: () => APP_URL,
  });
  registerCallUiProbeIpc({
    ipcMain,
    // The card lives in the Call Assistant window, not the workspace.
    isTrusted: (event) => callAssistantWindow?.isSender(event) === true,
    shell,
    systemPreferences,
    BrowserWindow,
    dial: (phone) => createSpotlightDialer({ clipboard }).dial(phone),
    helperPath: app.isPackaged
      ? path.join(process.resourcesPath, 'cortex-call-ui-probe')
      : path.join(__dirname, '..', 'native', 'macos-call-ui-probe', 'build', 'cortex-call-ui-probe'),
    logDirectory: path.join(app.getPath('userData'), 'call-ui-probe'),
  });
  accountantController = createAccountantController({
    BrowserWindow,
    ipcMain,
    shell,
    getMainWindow: () => mainWindow,
    getAppUrl: () => APP_URL,
  });
  crucixController = createCrucixController({
    BrowserWindow,
    ipcMain,
    shell,
    getMainWindow: () => mainWindow,
    getAppUrl: () => APP_URL,
  });
  openbotController = createOpenbotController({
    BrowserWindow,
    ipcMain,
    shell,
    getMainWindow: () => mainWindow,
    getAppUrl: () => APP_URL,
  });
  productExtensionControllers = electronProductExtensions(ACTIVE_PRODUCT_PROFILE.id).map((extension) => {
    if (typeof extension.create !== 'function') {
      throw new Error(`Electron extension ${extension.id} must declare create().`);
    }
    return extension.create({
      app,
      productProfile: ACTIVE_PRODUCT_PROFILE,
      BrowserWindow,
      Notification,
      utilityProcess,
      ipcMain,
      dialog,
      shell,
      session,
      internalBrowser,
      cameraCaptureLease,
      getMainWindow: () => mainWindow,
      getAppUrl: () => APP_URL,
      storageDir: app.getPath('userData'),
      stateDir: PROJECT_DIR,
      appendInstallLog: appendAppStoreInstallLog,
    });
  });
  for (const controller of productExtensionControllers) await controller?.start?.();
  const productSurfaceOpeners = Object.assign({}, ...productExtensionControllers.map((controller) => controller?.surfaceOpeners || {}));
  // A link clicked in an app's own window opens in the Internal Browser, in the
  // main window, like a link clicked there.
  const openAppWindowLink = (url) => {
    if (!internalBrowser || !mainWindow || mainWindow.isDestroyed()) return shell.openExternal(url);
    mainWindow.show();
    mainWindow.focus();
    const opening = sessionWorkbenchCurrentOwner && typeof internalBrowser.navigateForWorkspace === 'function'
      ? internalBrowser.navigateForWorkspace(sessionWorkbenchCurrentOwner, url)
      : internalBrowser.navigate(url);
    return Promise.resolve(opening).catch((error) => {
      if (typeof error?.code === 'string' && error.code.startsWith('ERR_')) return;
      console.error('Failed to open an app link in the internal browser:', error);
      return shell.openExternal(url);
    });
  };
  appSurfaceController = createAppSurfaceController({
    BrowserWindow,
    ipcMain,
    dialog,
    shell,
    openLink: openAppWindowLink,
    getMainWindow: () => mainWindow,
    getAppUrl: () => APP_URL,
    surfaceOpeners: productSurfaceOpeners,
    isChatPopupSender: (event) => chatPopupController?.isPopupSender(event) === true,
    productName: ACTIVE_PRODUCT_PROFILE.marketingName,
    appendInstallLog: appendAppStoreInstallLog,
    reportAppEvent: (metadata) => observability.captureApp({}, metadata),
  });
  compCrmController = createCompCrmController({
    BrowserWindow,
    ipcMain,
    electronSession: session,
    shell,
    getMainWindow: () => mainWindow,
    getAppUrl: () => APP_URL,
  });
  googleAccountSetup = createGoogleAccountSetup({
    BrowserWindow,
    ipcMain,
    electronSession: session,
    getWindow: () => mainWindow,
    getAppUrl: () => APP_URL,
    partition: ACTIVE_PRODUCT_PROFILE.browserPartition,
    saveClient: googleCloudCredentialHost.saveClient,
    readClientIdentity: googleCloudCredentialHost.readClientIdentity,
    updateAudience: googleCloudCredentialHost.updateAudience,
    pendingProjectFile: path.join(DATA_DIR, 'google-cloud', 'pending-project.json'),
    logFile: path.join(PROJECT_DIR, 'logs', 'google-setup.log'),
    isTrustedCaller: (event) => accountantController?.isSender(event) === true,
    openBrowserPage: () => internalBrowser.openGoogleSetupPage(sessionWorkbenchCurrentOwner),
  });
  internalBrowser.setGoogleSetupHandler(async (operation, projectId, url) => {
    const { agent } = googleAccountSetup;
    if (operation === 'open-consent') return agent.openConsent(url);
    if (operation === 'start') return agent.start();
    if (operation === 'choose-project') return agent.chooseProject(projectId);
    if (operation === 'cancel') return agent.cancel();
    return agent.status();
  });
  try {
    const compCrmLifecycle = await compCrmController.startLifecycleBridge();
    process.env.ELECTRON_COMP_CRM_HOST_URL = compCrmLifecycle.url;
    process.env.ELECTRON_COMP_CRM_HOST_TOKEN = compCrmLifecycle.token;
  } catch (err) {
    delete process.env.ELECTRON_COMP_CRM_HOST_URL;
    delete process.env.ELECTRON_COMP_CRM_HOST_TOKEN;
    console.error('Failed to start Comp AI CRM lifecycle bridge:', err);
  }
  const appApprovals = await require('./app-approval-main').startAppApprovalBridge({ dialog, app, getMainWindow: () => mainWindow });
  process.env.ELECTRON_APP_APPROVAL_URL = appApprovals.url;
  process.env.ELECTRON_APP_APPROVAL_TOKEN = appApprovals.token;
  try {
    const notificationSettings = await require('./notification-settings-bridge-main').startNotificationSettingsBridge({
      app,
      getPreferences: () => taskNotificationPreferencesController.getPreferences(),
      updatePreferences: (patch) => taskNotificationPreferencesController.updatePreferences(patch),
      importSound: (input) => taskNotificationPreferencesController.importSoundFromPath(input),
      preview: previewTaskNotification,
    });
    process.env.ELECTRON_NOTIFICATION_SETTINGS_URL = notificationSettings.url;
    process.env.ELECTRON_NOTIFICATION_SETTINGS_TOKEN = notificationSettings.token;
  } catch (err) {
    delete process.env.ELECTRON_NOTIFICATION_SETTINGS_URL;
    delete process.env.ELECTRON_NOTIFICATION_SETTINGS_TOKEN;
    console.error('Failed to start the notification settings bridge:', err);
  }
  const claudeDesktopHost = await require('./claude-desktop-bridge-main').startClaudeDesktopHost({ app });
  if (claudeDesktopHost) {
    process.env.ELECTRON_CLAUDE_DESKTOP_HOST_URL = claudeDesktopHost.url;
    process.env.ELECTRON_CLAUDE_DESKTOP_HOST_TOKEN = claudeDesktopHost.token;
    require('./claude-desktop-bridge-ipc').registerClaudeDesktopControlIpc({ ipcMain,
      getMainWebContents: () => mainWindow?.webContents, getAppUrl: () => APP_URL,
      isPopupSender: event => chatPopupController?.isPopupSender(event) === true });
  }
  if (process.platform !== 'win32') {
    // Claude Desktop permission hook (docs/CLAUDE_DESKTOP_BRIDGE.md): the hook script reads this
    // runtime file to find the running app. It is removed on quit; a stale file's token is rejected.
    const hookInstaller = require('./claude-desktop-hook-installer');
    const hookToken = /^[a-f0-9]{64}$/.test(process.env.ELECTRON_CLAUDE_DESKTOP_HOOK_TOKEN || '')
      ? process.env.ELECTRON_CLAUDE_DESKTOP_HOOK_TOKEN : require('node:crypto').randomBytes(32).toString('hex');
    process.env.ELECTRON_CLAUDE_DESKTOP_HOOK_TOKEN = hookToken;
    try {
      hookInstaller.writeRuntimeFile({ url: APP_URL, token: hookToken });
      const hook = hookInstaller.ensureHookInstalled();
      if (hook.error) console.error('Claude Desktop permission hook was not installed:', hook.error);
      app.once('will-quit', () => { try { hookInstaller.removeRuntimeFile(); } catch { /* best effort */ } });
    } catch (err) {
      console.error('Claude Desktop permission hook runtime file failed:', err);
    }
  }
  fileViewerController = createFileViewerController({
    ipcMain, dialog, shell, BrowserWindow,
    getMainWindow: () => mainWindow,
    getAppUrl: () => APP_URL,
    isChatPopupSender: (event) => chatPopupController?.isPopupSender(event) === true,
  });
  htmlPreviewController = createHtmlPreviewController({
    BrowserWindow,
    electronSession: session,
    ipcMain,
    shell,
    contentScheme: `${ACTIVE_PRODUCT_PROFILE.id}-html-preview`,
    cliSettingsFile: path.join(ACTIVE_PRODUCT_USER_DATA, 'html-preview-cli.json'),
    cliComputer: createPreviewComputerServices({
      dialog,
      BrowserWindow,
      driverExecutable: () => resolvePreviewCuaDriver?.() ?? null,
    }),
    getMainWindow: () => mainWindow,
    isChatPopupSender: (event) => chatPopupController?.isPopupSender(event) === true,
  });
  await htmlPreviewController.start();
  // Cortex Builder session bar's Debug: the dev app's UI with DevTools.
  builderDevDebugController = createBuilderDevDebugController({
    BrowserWindow,
    ipcMain,
    getMainWindow: () => mainWindow,
    partition: `${ACTIVE_PRODUCT_PROFILE.id}-builder-dev-debug`,
  });
  builderDevDebugController.start();
  installedAppController = createInstalledAppController({
    app,
    BrowserWindow,
    dialog,
    globalShortcut,
    ipcMain,
    Menu,
    nativeImage,
    Notification,
    protocol,
    session,
    shell,
    Tray,
    getMainWindow: () => mainWindow,
    getAppUrl: () => APP_URL,
    isChatPopupSender: (event) => chatPopupController?.isPopupSender(event) === true,
    productProfile: ACTIVE_PRODUCT_PROFILE,
    storageDir: app.getPath('userData'),
    openSourceProject: async (conversation) => {
      if (!taskNotificationActivation) throw new Error('The Cortex workspace is still starting.');
      await taskNotificationActivation.activate({
        type: 'durable',
        provider: conversation.provider,
        slug: conversation.slug,
        sessionId: conversation.sessionId,
      }, null);
    },
  });
  await installedAppController.start();
  internalBrowser.setMiniAppAgentHandler(installedAppController.agentAction);
  // Behind CORTEX_CHAT_HUD (plans/cortex-chat-hud): a frameless always-on-top
  // second renderer mounting the real ChatView, not a lookalike composer.
  // isFlagEnabled is read lazily on every call so toggling the env var
  // between dev runs doesn't require re-registering IPC handlers.
  chatHudController = createChatHudController({
    BrowserWindow,
    ipcMain,
    screen,
    shell,
    getMainWindow: () => mainWindow,
    getAppUrl: () => APP_URL,
    requestPermission: revealComputerPermission,
    attachedViewCoordinator,
    userDataDir: app.getPath('userData'),
    isFlagEnabled: () => process.env.CORTEX_CHAT_HUD === '1',
    getJarvisConversation: async () => jarvisLive?.conversation() ?? null,
    onChanged: (status) => {
      const menu = Menu.getApplicationMenu();
      const item = menu?.getMenuItemById('chat-hud-toggle');
      if (item) item.checked = status.open;
    },
  });
  chatPopupController = createChatPopupController({
    BrowserWindow,
    clipboard,
    ipcMain,
    shell,
    getMainWindow: () => mainWindow,
    getAppUrl: () => APP_URL,
  });
  createProjectOpenWith({ ipcMain, shell, getMainWindow: () => mainWindow });
  registerMainClipboardIpc({ ipcMain, clipboard, ClipboardItem, nativeImage, getMainWindow: () => mainWindow });
  taskNotificationActivation = createTaskNotificationActivation({
    ipcMain, getAppUrl: () => APP_URL, getMainWindow: () => mainWindow,
    getMainAttention: () => taskNotificationFocusedAttention.webContentsId === mainWindow?.webContents.id ? taskNotificationFocusedAttention : null,
    getPopup: () => chatPopupController, getHud: () => chatHudController,
    restoreWorkspace: restoreCortexWorkspace,
    hostToken: process.env.ELECTRON_TASK_NOTIFICATION_TOKEN,
  });
  const sidebarAgent = createSidebarAgent({ ipcMain, getMainWindow: () => mainWindow });
  app.once('before-quit', () => sidebarAgent.dispose());
  sessionOpenHost = createSessionOpenHost({
    sidebar: (command) => (command?.action === 'app_menu' ? pressAppMenu(command)
      : command?.action === 'click_block' ? setCortexClickBlock(command) : sidebarAgent.request(command)),
    openWorkspace: (target) => taskNotificationActivation.activate({ type: 'durable', ...target }, null),
    openPopup: (target) => chatPopupController.open(target),
    openDraft: async (target) => {
      if (pendingSessionOpenDraft) throw new Error('Another session draft open request is pending.');
      const restored = await restoreCortexWorkspace();
      pendingSessionOpenDraft = target;
      restored.window.webContents.send('session-open:draft');
    },
    report: (error, metadata) => observability.report(error, metadata),
  });
  ipcMain.handle('session-open:take-draft', (event) => {
    const mainContents = mainWindow?.webContents;
    if (!mainContents || event.sender !== mainContents || (event.senderFrame && event.senderFrame !== event.sender.mainFrame)) {
      throw new Error('Only the Cortex workspace may consume a session draft request.');
    }
    const target = pendingSessionOpenDraft;
    pendingSessionOpenDraft = null;
    return target;
  });
  try {
    const bridge = await sessionOpenHost.start();
    process.env.ELECTRON_SESSION_OPEN_URL = bridge.url;
    process.env.ELECTRON_SESSION_OPEN_TOKEN = bridge.token;
  } catch (error) {
    sessionOpenHost = null;
    delete process.env.ELECTRON_SESSION_OPEN_URL;
    console.error('Failed to start session open host:', error);
  }
  ipcMain.handle('task-notifications:focused-attention', (event, value) => {
    const mainContents = mainWindow?.webContents;
    if (!mainContents || event.sender !== mainContents || (event.senderFrame && event.senderFrame !== event.sender.mainFrame)) {
      const error = new Error('Only the Cortex workspace may report notification focus.');
      error.code = 'TASK_NOTIFICATION_FOCUS_FORBIDDEN';
      throw error;
    }
    const candidate = value && typeof value === 'object' ? value : null;
    const activation = candidate?.activation;
    const validDurable = activation && activation.type === 'durable'
      && typeof activation.provider === 'string'
      && typeof activation.slug === 'string'
      && typeof activation.sessionId === 'string'
      && activation.slug.length > 0 && activation.slug.length <= 512
      && activation.sessionId.length > 0 && activation.sessionId.length <= 512;
    taskNotificationFocusedAttention = {
      webContentsId: event.sender.id,
      conversationKey: typeof candidate?.conversationKey === 'string' && candidate.conversationKey.length <= 1024 ? candidate.conversationKey : null,
      activation: validDurable ? { type: 'durable', provider: activation.provider, slug: activation.slug, sessionId: activation.sessionId } : null,
      pendingKind: candidate?.pendingKind === 'approval' || candidate?.pendingKind === 'question' ? candidate.pendingKind : null,
    };
    return true;
  });
  petController = createDesktopPetController({
    BrowserWindow,
    Menu,
    ipcMain,
    screen,
    getMainWindow: () => mainWindow,
    restoreMainWindow: restoreCortexWorkspace,
    getAppUrl: () => APP_URL,
    userDataDir: app.getPath('userData'),
    onChanged: (petStatus) => {
      const menu = Menu.getApplicationMenu();
      const item = menu?.getMenuItemById('desktop-pet-toggle');
      if (item) item.checked = petStatus.settings.enabled;
    },
  });
  desktopOverlayArbitration = createDesktopOverlayArbitration(() => [chatHudController, petController, installedAppController]);
  keepAwakeController = createKeepAwakeController({
    app,
    ipcMain,
    powerSaveBlocker,
    getAppUrl: () => APP_URL,
    getMainWebContents: () => mainWindow?.webContents ?? null,
  });
  keepAwakeController.start();
  // Crucix keeps sweeping while Cortex is closed, so on launch we reconnect to
  // it and catch up. No-ops unless a subscription is enabled.
  void crucixController.startBridge();
  obsidianInstallController = createObsidianInstallController({
    ipcMain,
    shell,
    getMainWindow: () => mainWindow,
  });
  try {
    const bridgeUrl = await internalBrowser.startBridge({
      port: isDev ? internalBrowserBridgePort(process.env.ELECTRON_INTERNAL_BROWSER_URL) : 0,
    });
    process.env.ELECTRON_INTERNAL_BROWSER_URL = bridgeUrl;
    process.env.ELECTRON_WEB_CONVERSATION_TOKEN = internalBrowser.webConversationToken();
    process.env.ELECTRON_AI_TRADER_TOKEN = internalBrowser.aiTraderToken();
  } catch (err) {
    console.error('Failed to start internal browser bridge:', err);
    // Next already targets this launch's exact address. Continuing after a
    // bind failure could send it to whichever process took that port.
    if (isDev && process.env.ELECTRON_INTERNAL_BROWSER_URL) {
      app.exit(1);
      return;
    }
  }
  const cuaDriverStateRoot = path.join(DATA_DIR, 'apps', 'cua-driver');
  // Read from the running bundle rather than hard-coded, so a rebranded or
  // renamed build attributes the driver's TCC requests to the app the user
  // actually granted. Electron exposes no getBundleId(), so this reads the
  // bundle's own Info.plist; unpackaged dev runs under Electron.app's id,
  // which is correct -- that is the app macOS will prompt for.
  function resolveHostBundleId() {
    // The Windows SDK still validates this identifier even without macOS TCC.
    // Marketing/development names contain spaces and fail Configuration.
    if (process.platform === 'win32') return ACTIVE_PRODUCT_PROFILE.appId;
    if (process.platform !== 'darwin') return app.getName();
    try {
      // .../Cortex.app/Contents/MacOS/Cortex -> .../Cortex.app/Contents/Info.plist
      const plistPath = path.join(path.dirname(path.dirname(app.getPath('exe'))), 'Info.plist');
      const plist = require('fs').readFileSync(plistPath, 'utf8');
      const match = /<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/.exec(plist);
      if (match) return match[1];
    } catch { /* fall through to the build-time identifier */ }
    return ACTIVE_PRODUCT_PROFILE.appId;
  }
  const resolveCortexCuaInstall = () => resolveCuaDriverInstall({
    driverRoot: cuaDriverStateRoot,
    receiptKeyFile: path.join(DATA_DIR, 'security', 'cua-driver', 'cua-driver-install-receipts.key'),
    descriptorFile: isDev
      ? path.join(__dirname, '..', 'addons', 'cua-driver', 'runtime-descriptor.json')
      : path.join(process.resourcesPath, 'standalone', 'addons', 'cua-driver', 'runtime-descriptor.json'),
  });
  // The hosted preview's computer control reuses Cortex's own verified install, so
  // macOS credits Accessibility and Screen Recording to Cortex, as for Computer.
  resolvePreviewCuaDriver = () => {
    const install = resolveCortexCuaInstall();
    return install?.installed && install.driverExecutable ? install.driverExecutable : null;
  };
  cuaDriverController = createCuaDriverController({
    resolveInstall: resolveCortexCuaInstall,
    logDir: path.join(cuaDriverStateRoot, 'logs'),
    logger: (entry, extra) => console.log('[cua-driver]', entry, extra || ''),
    // The MCP child advertises mutation only for HUD-originated Computer turns.
    // The native service must accept those permitted calls; per-session and
    // per-provider policy stays enforced before a request reaches this layer.
    resolveMutationEnabled: () => true,
    // A filesystem socket path is a POSIX concept. On Windows the daemon
    // listens on a named pipe instead, and `<state>/run/cua-driver.sock` is not
    // a legal pipe name -- passing it would fail the daemon at startup. Omitting
    // the option lets the SDK mint its own `\\.\pipe\cua-<pid>-<generation>`
    // name, which is per-launch and so cannot collide between two Cortex
    // instances the way one fixed path would.
    ...(process.platform === 'win32'
      ? {}
      : { socketPath: path.join(cuaDriverStateRoot, 'run', 'cua-driver.sock') }),
    // Hosting the driver as a child of this process is what puts it inside
    // Electron's macOS TCC responsibility chain, so the Accessibility and
    // Screen Recording grants the user gives Cortex are the ones the driver
    // acts under. That requires telling it our real bundle identifier --
    // never a hard-coded string, which would silently mis-attribute in a
    // rebranded or dev build. Windows has no TCC and no bundle identity; the
    // SDK still requires the field, where it is inert.
    hostBundleId: resolveHostBundleId(),
    // Where an opt-in bounded-mode session policy is read from. Absent by
    // default, in which case the daemon runs in the driver's `standard` mode.
    driverRoot: cuaDriverStateRoot,
  });
  // Bundled DeskDive runs as a child of this process so macOS credits Screen
  // Recording / Accessibility / Input Monitoring to Cortex. It starts lazily on
  // the first call of a session that opted into Computer.
  const resolveBundledDeskDive = () => resolveDeskDive({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    repoRoot: path.join(__dirname, '..'),
  });
  deskDiveHost = createDeskDiveHost({
    resolveBinary: resolveBundledDeskDive,
    log: (entry, extra) => console.log('[deskdive]', entry, extra || ''),
  });
  // Resuming after a stop or takeover is user intent: trusted renderers only,
  // never the agent-reachable HTTP bridge.
  registerDeskDiveIpc({
    ipcMain,
    host: deskDiveHost,
    isTrustedSender: (event) => isTrustedRenderer(event?.senderFrame?.url || event?.sender?.getURL?.() || '', APP_URL),
    resolveBinary: resolveBundledDeskDive,
    permissionStatus: currentCuaMacPermissionStatus,
    runDoctor: createDeskDiveDoctor({ resolveBinary: resolveBundledDeskDive }),
    // Input Monitoring has no prompt API; send the user to its pane (macOS only).
    openInputMonitoring: async () => {
      if (process.platform !== 'darwin') return false;
      try { await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent'); return true; } catch { return false; }
    },
  });
  computerControlBridge = createComputerControlBridge({
    scriptsDir: isDev ? path.join(__dirname, '..', 'scripts') : path.join(process.resourcesPath, 'standalone', 'scripts'),
    recordingsDir: RECORDINGS_DIR,
    // The legacy parameter name is retained inside the bridge, but the
    // composed controller now protects every system-global overlay (Chat HUD
    // and desktop pet) from capture and screen-coordinate actions.
    chatHudArbitration: desktopOverlayArbitration,
    pointerContext: pointerContextController,
    cuaDriverController,
    deskDiveHost,
    resolveDeskDiveBinary: resolveBundledDeskDive,
    // No deskDiveResumeToken on purpose: the HTTP resume route stays closed and
    // resuming goes through deskdive-ipc.js (trusted renderer = user intent).
    // The native SDK path can fail to load (or has no Screen Recording fallback);
    // the agent-facing tool must still land the user on the right pane.
    revealCuaPermission: async (target) => {
      const openExternal = (url) => shell.openExternal(url);
      if (await revealComputerPermission(target, openExternal)) return true;
      const pane = target === 'screen-recording' ? 'Privacy_ScreenCapture' : 'Privacy_Accessibility';
      try {
        await openExternal(`x-apple.systempreferences:com.apple.preference.security?${pane}`);
        return true;
      } catch {
        return false;
      }
    },
    // Pre-seeded above (dev: by scripts/electron-dev.js; packaged: minted
    // here) so the bridge verifies the exact token the Next child was given,
    // instead of minting its own random one that dev-mode's already-running
    // Next sibling could never have learned.
    launchToken: process.env.ELECTRON_COMPUTER_CONTROL_TOKEN,
    preferredPort: isDev ? undefined : 0,
    exactPort: isDev
      ? exactLaunchLoopbackPort(
        process.env.ELECTRON_COMPUTER_CONTROL_URL,
        '/api/computer-control',
        'Computer control bridge',
      )
      : undefined,
  });
  try {
    const bridgeUrl = await computerControlBridge.start();
    process.env.ELECTRON_COMPUTER_CONTROL_URL = bridgeUrl;
    process.env.ELECTRON_COMPUTER_CONTROL_TOKEN = computerControlBridge.launchToken();
    process.env.ELECTRON_ACTION_MACRO_URL = computerControlBridge.actionMacroUrl();
  } catch (err) {
    console.error('Failed to start computer-control bridge:', err);
  }
  // Discovery/MCP/UI flags must not even expose the native host. A generic
  // packaged assisted-dial launch still gets the deliberately unsupported
  // controller. The reviewed macOS path is stricter: it needs its own
  // Continuity flag, and development needs a separately explicit gate plus
  // pre-seeded sibling credentials from scripts/electron-dev.js.
  const phoneHostOptions = localConciergePhoneHostOptions();
  localConciergeCallMediaPreflight = null;
  const genericPackagedConciergeHost = !isDev
    && exactFlag('CORTEX_LOCAL_CONCIERGE_ENABLED')
    && exactFlag('CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL');
  if (genericPackagedConciergeHost || phoneHostOptions) {
    try {
      // The no-call Chromium permission proof and the later Phone dial must
      // serialize through one process-global system-audio lease. A short
      // per-command bound keeps prepare/proof/restore and dial/hangup inside
      // the controller's 60-second envelope even at every local timeout.
      // A crashed or SIGKILLed previous launch cannot restore its own lease,
      // which leaves the machine's system defaults on the BlackHole pair. Undo
      // that before this launch prepares any lease of its own.
      const callAudioJournalPath = phoneHostOptions?.automatedPhoneEnabled
        && phoneHostOptions.phonePlatform === 'darwin'
        ? path.join(app.getPath('userData'), 'local-concierge-system-audio-lease.json')
        : null;
      if (callAudioJournalPath) {
        try {
          const recovery = await recoverAbandonedMacosSystemAudioRoute({
            journalPath: callAudioJournalPath,
            sourceEnv: process.env,
            commandTimeoutMs: 1_500,
          });
          if (recovery.status !== 'none') {
            console.log(`[local-concierge-system-audio] abandoned lease recovery=${recovery.status}`);
          }
        } catch (error) {
          console.error('Failed to recover an abandoned Local Concierge audio lease:', error);
        }
      }
      const callSystemAudioRoute = phoneHostOptions?.automatedPhoneEnabled
        && phoneHostOptions.phonePlatform === 'darwin'
        ? createMacosSystemAudioRoute({
          sourceEnv: process.env,
          commandTimeoutMs: 1_500,
          journalPath: callAudioJournalPath,
        })
        : null;
      localConciergeSystemAudioRoute = callSystemAudioRoute;
      const windowsInboundAvailable = phoneHostOptions?.phonePlatform === 'win32';
      localConciergeWindowsVoiceMeeterEngine = windowsInboundAvailable
        && phoneHostOptions.phonePlatform === 'win32'
        ? createWindowsVoiceMeeterEngine({ platform: process.platform })
        : null;
      localConciergeWindowsCallAudioRoute = localConciergeWindowsVoiceMeeterEngine
        && phoneHostOptions?.automatedPhoneEnabled
        ? createWindowsCallAudioRoute({
          platform: process.platform,
          engine: localConciergeWindowsVoiceMeeterEngine,
          profile: selectedWindowsCallAudioProfile(),
        })
        : null;
      localConciergeWindowsInboundCallAudioRoute = localConciergeWindowsVoiceMeeterEngine
        ? createWindowsCallAudioRoute({
          platform: process.platform,
          engine: localConciergeWindowsVoiceMeeterEngine,
          profile: WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER,
        })
        : null;
      // Best-effort accelerant only: when CuaDriver is installed (same
      // receipt-pinned resolution as cuaDriverController above), dial() can
      // ask it to open Phone's Keypad in the background before the JXA
      // program's own click, which needs the real cursor. Unresolvable or
      // unavailable is silently null -- createMacosPhoneAutomationRunner and
      // its JXA program work exactly as before with no accelerant at all.
      const cuaKeypadOpener = callSystemAudioRoute && process.platform === 'darwin'
        ? createCuaKeypadOpener({
          driverRoot: cuaDriverStateRoot,
          receiptKeyFile: path.join(DATA_DIR, 'security', 'cua-driver', 'cua-driver-install-receipts.key'),
          descriptorFile: isDev
            ? path.join(__dirname, '..', 'addons', 'cua-driver', 'runtime-descriptor.json')
            : path.join(process.resourcesPath, 'standalone', 'addons', 'cua-driver', 'runtime-descriptor.json'),
        })
        : null;
      const faceTimeCalling = !!callSystemAudioRoute && usesFaceTimeCalling();
      const phoneRunner = faceTimeCalling
        ? createMacosFaceTimeAutomationRunner({ systemAudioRoute: callSystemAudioRoute, sourceEnv: process.env })
        : callSystemAudioRoute
        ? createMacosPhoneAutomationRunner({
          sourceEnv: process.env,
          systemAudioRoute: callSystemAudioRoute,
          // Physical call diagnostics. Target-free and digit-free by
          // construction; see createPhoneAutomationLog.
          logPath: path.join(app.getPath('userData'), 'local-concierge-call-diagnostics.ndjson'),
          // Measured on Phone 26: a Continuity call runs as FaceTime Audio and
          // its live controls belong to NotificationCenter, so Phone can never
          // show the dial transition this adapter waited for. Without this the
          // call is placed but the AI is never attached.
          acceptPressOnlyDial: exactFlag('CORTEX_LOCAL_CONCIERGE_DEV_PRESS_ONLY_DIAL'),
          // Hands-free calling needs an ending even when no end control is
          // exposed to accessibility at all.
          quitFaceTimeToEnd: exactFlag('CORTEX_LOCAL_CONCIERGE_DEV_QUIT_FACETIME_TO_END'),
          audioOnlyPreflight: macosPhoneDialStrategy() === 'spotlight',
          cuaKeypadOpener,
        })
        : null;
      // Opening Phone is the first step of every call check: a missing
      // Accessibility grant raises the same popup Jarvis voice does.
      const spotlightDialer = callSystemAudioRoute && macosPhoneDialStrategy() === 'spotlight'
        ? createSpotlightDialer({
          clipboard,
          log: (entry) => fs.appendFile(
            path.join(app.getPath('userData'), 'local-concierge-call-diagnostics.ndjson'),
            `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, { mode: 0o600 }, () => {}),
        })
        : null;
      const phoneAutomation = phoneRunner && {
        ...phoneRunner,
        ensureAppOpen: () => {
          if (!systemPreferences.isTrustedAccessibilityClient(false)) void showPermissionFlow('accessibility');
          return phoneRunner.ensureAppOpen();
        },
      };
      const windowsPhoneAutomation = windowsInboundAvailable
        && phoneHostOptions.phonePlatform === 'win32'
        ? createWindowsPhoneAutomationRunner({
          platform: process.platform,
          logPath: path.join(app.getPath('userData'), 'local-concierge-call-diagnostics.ndjson'),
        })
        : null;
      localConciergeWindowsPhoneAutomation = windowsPhoneAutomation;
      const callMediaPreflight = phoneHostOptions?.automatedPhoneEnabled
        && phoneHostOptions.phonePlatform === 'darwin'
        ? createLocalConciergeCallMediaPreflight({
          getMainWebContents: () => mainWindow?.webContents ?? null,
          getAppUrl: () => APP_URL,
          systemAudioRoute: callSystemAudioRoute,
          blackHoleUsageGuard: createMacosBlackHoleUsageGuard({ sourceEnv: process.env }),
          platform: process.platform,
        })
        : null;
      localConciergeCallMediaPreflight = callMediaPreflight;
      if (isDev
        && exactFlag('CORTEX_LOCAL_CONCIERGE_DEV_CALL_MEDIA_SELF_TEST_ON_LAUNCH')
        && callMediaPreflight) {
        localConciergeDevCallMediaSelfTest = async () => {
          // `loadURL()` has resolved, but a development renderer can still be
          // completing its first refresh. Wait one fixed, short turn before
          // asking the preflight's exact-origin/liveness guard to enter it.
          await new Promise((resolve) => setTimeout(resolve, 1_000));
          const result = await callMediaPreflight();
          // The result is the fixed allowlisted `{ ready, phase }` reduction;
          // no Phone action, target, device id, audio, or browser error is
          // logged by this explicit development diagnostic.
          console.log(`[local-concierge-call-media-self-test] phase=${result.phase}`);
        };
      }
      const controller = phoneHostOptions
        ? createLocalConciergeCallController({
          adapter: phoneHostOptions.phonePlatform === 'win32'
            ? createWindowsPhoneLinkAdapter({
              capabilityKey: phoneHostOptions.capabilityKey,
              openExternal: (url) => shell.openExternal(url),
              automatedPhoneEnabled: phoneHostOptions.automatedPhoneEnabled,
              phoneAutomation: windowsPhoneAutomation,
              audioRoute: localConciergeWindowsCallAudioRoute,
            })
            : createMacosContinuityAssistedAdapter({
              capabilityKey: phoneHostOptions.capabilityKey,
              openExternal: (url) => shell.openExternal(url),
              automatedPhoneEnabled: phoneHostOptions.automatedPhoneEnabled,
              automatedDialStrategy: phoneHostOptions.automatedDialStrategy,
              spotlightDialer,
              voiceReady: localConciergeVoiceReady,
              phoneAutomation,
              mediaPreflight: callMediaPreflight
                ? async () => {
                  const result = await callMediaPreflight();
                  // This is the only physical-preflight diagnostic. The result
                  // has already been reduced to an allowlisted phase and carries
                  // no label, device id, browser error, target, or media.
                  console.log(`[local-concierge-call-media-preflight] phase=${result.phase}`);
                  fs.appendFile(
                    path.join(app.getPath('userData'), 'local-concierge-call-diagnostics.ndjson'),
                    `${JSON.stringify({ at: new Date().toISOString(), event: 'media_preflight', phase: result.phase })}\n`,
                    { mode: 0o600 }, () => {});
                  return result;
                }
                : null,
            }),
          // Wi-Fi (<=5s), serialized route/proof/restore (<=~32s), then the
          // bounded Phone probe (<=~12s) run sequentially. Keep the controller
          // outside that full envelope so it cannot return while a late child
          // or audio-route mutation is still active.
          probeTimeoutMs: phoneHostOptions.automatedPhoneEnabled ? 60_000 : undefined,
          selfTestTimeoutMs: phoneHostOptions.automatedPhoneEnabled ? 60_000 : undefined,
          dialTimeoutMs: phoneHostOptions.automatedPhoneEnabled ? 60_000 : undefined,
          hangupTimeoutMs: phoneHostOptions.automatedPhoneEnabled ? 60_000 : undefined,
          compatibilityPolicy: ({ adapterId, tuple }) => (
            phoneHostOptions.automatedPhoneEnabled
            && ((adapterId === 'macos-phone-accessibility-automated-dev-v1'
              && tuple?.platform === 'darwin'
              && tuple?.appBuild === 'phone-automation-dev-v1')
              || (adapterId === 'windows-phone-link-automated-dev-v1'
                && tuple?.platform === 'win32'
                && tuple?.appBuild === 'phone-link-uia-v21'))
          ),
        })
        : undefined;
      if (windowsInboundAvailable && controller && windowsPhoneAutomation && localConciergeWindowsInboundCallAudioRoute) {
        localConciergeWindowsInboundWatcher = createWindowsInboundWatcher({ platform: process.platform });
        localConciergeWindowsInboundMediaWindow = createWindowsInboundMediaWindow({
          BrowserWindow,
          getAppUrl: () => APP_URL,
          onRendererLost: () => { void localConciergeWindowsInboundRuntime?.rendererLost(); },
        });
        localConciergeWindowsInboundRuntime = createWindowsInboundRuntime({
          platform: process.platform,
          stateStore: createWindowsInboundStateStore({
            filePath: path.join(app.getPath('userData'), 'local-concierge-windows-inbound.json'),
          }),
          watcher: localConciergeWindowsInboundWatcher,
          controller,
          phoneAutomation: windowsPhoneAutomation,
          audioRoute: localConciergeWindowsInboundCallAudioRoute,
          mediaWindow: localConciergeWindowsInboundMediaWindow,
          readinessProbe: async () => {
            const engineStatus = await localConciergeWindowsVoiceMeeterEngine.ensureReady();
            if (!engineStatus?.ready) {
              return { ready: false, code: /^[a-z0-9_]{1,80}$/.test(String(engineStatus?.reason))
                ? engineStatus.reason
                : 'windows_call_audio_engine_probe_failed' };
            }
            const audioStatus = await readWindowsCallAudioStatus({
              platform: process.platform,
              profile: WINDOWS_CALL_AUDIO_PROFILE_VOICEMEETER,
            });
            if (!audioStatus.ready) return { ready: false, code: audioStatus.reason };
            const phoneStatus = await windowsPhoneAutomation.probeInbound();
            return {
              ready: phoneStatus?.ok === true,
              code: phoneStatus?.ok === true
                ? 'ready'
                : (/^[a-z0-9_]{1,80}$/.test(String(phoneStatus?.code))
                    ? phoneStatus.code
                    : 'phone_inbound_call_api_unavailable'),
            };
          },
          notifyNoteSaved: () => {
            if (Notification.isSupported()) new Notification({
              title: 'Cortex Call Assistant',
              body: appLocale.t('notifCallSaved'),
            }).show();
          },
          auditPath: path.join(app.getPath('userData'), 'local-concierge-windows-inbound-audit.ndjson'),
          notifyState: updateWindowsInboundTray,
        });
      }
      localConciergeHost = await startLocalConciergeHost(
        phoneHostOptions
          ? {
            controller,
            windowsInboundRuntime: localConciergeWindowsInboundRuntime,
            token: phoneHostOptions.token,
            port: phoneHostOptions.port,
          }
          : undefined,
      );
      process.env.ELECTRON_LOCAL_CONCIERGE_HOST_URL = localConciergeHost.url;
      process.env.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN = localConciergeHost.token;
    } catch (err) {
      localConciergeHost = null;
      localConciergeWindowsCallAudioRoute = null;
      localConciergeWindowsInboundCallAudioRoute = null;
      localConciergeWindowsVoiceMeeterEngine = null;
      localConciergeWindowsPhoneAutomation = null;
      localConciergeCallMediaPreflight = null;
      delete process.env.ELECTRON_LOCAL_CONCIERGE_HOST_URL;
      delete process.env.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN;
      delete process.env.ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY;
      console.error('Failed to start Local Concierge native host:', err);
    }
  } else {
    // Do not let a stale shell value make a disabled/dev server trust a
    // listener Electron did not create for the current launch.
    delete process.env.ELECTRON_LOCAL_CONCIERGE_HOST_URL;
    delete process.env.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN;
    delete process.env.ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY;
  }
  nativeAutomationController = createNativeAutomationController({
    ipcMain,
    Notification,
    projectDir: PROJECT_DIR,
    getAppUrl: () => APP_URL,
  });
  nativeAutomationController.registerIpc();
  taskNotificationController = createTaskNotificationController({
    Notification,
    getAppUrl: () => APP_URL,
    openSession: (activation, pendingKind) => (activation?.type === 'dot'
      ? openDotFromNotification(activation)
      : openCompletedSession(activation, pendingKind)),
    approveAction: (action) => taskNotificationActivation?.allowOnce?.(action) ?? false,
    hostToken: process.env.ELECTRON_TASK_NOTIFICATION_TOKEN,
    canDeliver: () => taskNotificationPermissionController?.canDeliver?.() ?? false,
    onDeliveryFailure: () => taskNotificationPermissionController?.recordDeliveryFailure?.(),
    getPreferences: () => taskNotificationPreferencesController.getPreferences(),
    reportActivity: (event) => {
      if (event.activation?.type !== 'durable') return;
      const contents = mainWindow?.webContents;
      if (!contents || contents.isDestroyed?.()) return;
      contents.send('task-notifications:session-activity', {
        kind: event.kind,
        activation: event.activation,
        body: event.body,
        emittedAt: event.emittedAt,
      });
    },
    presentInApp: (notification) => {
      if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible?.() || mainWindow.isMinimized?.()) return false;
      const contents = mainWindow.webContents;
      if (contents.isDestroyed?.()) return false;
      contents.send('task-notifications:in-app', notification);
      return true;
    },
    playSound: (sound) => {
      const contents = mainWindow?.webContents;
      if (contents && !contents.isDestroyed?.()) contents.send('task-notifications:play-sound', sound);
    },
    getFocusedAttention: () => {
      const workspaceFocused = !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused?.() === true;
      if (workspaceFocused) return { chatFocused: true, surface: 'workspace', ...(taskNotificationFocusedAttention.webContentsId === mainWindow.webContents.id ? taskNotificationFocusedAttention : {}) };
      return chatPopupController?.focusedAttention?.()
        || chatHudController?.focusedAttention?.()
        || { chatFocused: false, surface: null, activation: null, pendingKind: null };
    },
  });
  startServer();
  logStartupMilestone('server-started');
  try {
    await waitForServer(APP_URL);
    logStartupMilestone('server-ready');
  } catch (err) {
    console.error(err);
    startupWindow?.showFailure?.();
    return;
  }
  if (isDev) {
    // Development Next has no utilityProcess parentPort; hand it the Google
    // vault key over loopback, and again if the dev server restarts. The first
    // request can compile this route on demand, so retry promptly instead of
    // leaving Settings on "Checking" until the 30-second heartbeat.
    const deliverGoogleVaultKey = () => googleCloudCredentialHost.deliverToDevelopmentServer(APP_URL).catch(() => false);
    const seedGoogleVaultKey = async () => {
      for (const delay of [0, 250, 500, 1_000, 2_000]) {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        if (await deliverGoogleVaultKey()) return true;
      }
      return false;
    };
    void seedGoogleVaultKey();
    setInterval(() => { void seedGoogleVaultKey(); }, 30_000).unref?.();
  }
  await chatLockController?.recoverAll().catch((error) => {
    console.error('Chat lock recovery did not complete before workspace startup:', error);
  });
  let openedInstalledApp = false;
  if (pendingInstalledAppDeepLink) {
    const link = pendingInstalledAppDeepLink;
    pendingInstalledAppDeepLink = null;
    try { openedInstalledApp = await installedAppController.handleDeepLink(link); }
    catch (error) { console.error('Failed to open installed app deep link:', error?.message || error); }
  }
  if (!openedInstalledApp && pendingInstalledAppSourceDeepLink) {
    const link = pendingInstalledAppSourceDeepLink;
    pendingInstalledAppSourceDeepLink = null;
    try {
      if (!mainWindow || mainWindow.isDestroyed()) await createWindow();
      await installedAppController.handleSourceDeepLink(link);
    } catch (error) { console.error('Failed to open installed app source project:', error?.message || error); }
  }
  if (!openedInstalledApp && (!mainWindow || mainWindow.isDestroyed())) await createWindow();
  if (localConciergeWindowsInboundRuntime) {
    await localConciergeWindowsInboundRuntime.initialize().catch((error) => {
      console.error('Failed to initialize Windows inbound Call Assistant:', error);
    });
  }
  if (localConciergeDevCallMediaSelfTest) {
    const selfTest = localConciergeDevCallMediaSelfTest;
    localConciergeDevCallMediaSelfTest = null;
    void selfTest().catch(() => {
      console.log('[local-concierge-call-media-self-test] phase=renderer');
    });
  }
  if (runElectronDevelopmentSmoke()) {
    app.quit();
    return;
  }
  if (await runWindowsReleaseSmoke()) {
    app.quit();
    return;
  }
  try {
    await petController.start();
  } catch (error) {
    // The pet is auxiliary; a renderer/load failure must never prevent Cortex
    // itself, native automation, or the application menu from starting.
    console.error('Failed to start desktop pet:', error);
  }
  nativeAutomationController.start();
  taskNotificationController.start();
  powerMonitor.on('resume', () => {
    nativeAutomationController?.recover();
    void localConciergeWindowsInboundRuntime?.resume();
  });
  powerMonitor.on('suspend', () => { void localConciergeWindowsInboundRuntime?.pause('windows_session_suspended'); void chatLockController?.lockAll(); });
  powerMonitor.on('lock-screen', () => { void localConciergeWindowsInboundRuntime?.pause('windows_session_locked'); void chatLockController?.lockAll(); });
  powerMonitor.on('unlock-screen', () => { void localConciergeWindowsInboundRuntime?.resume(); });
  buildAppMenu();
  startMacroHudController();

  app.on('activate', () => {
    void restoreCortexWorkspace()
      .catch((error) => console.error('Failed to restore Cortex workspace or desktop pet:', error));
  });
});

app.on('window-all-closed', () => {
  if (INSTALLED_APP_SHELL || process.platform !== 'darwin') app.quit();
});

let electronQuitReady = false;
let electronQuitPromise = null;
let electronExplicitQuit = false;
let windowsInboundQuitReady = false;
// A Codex daemon keeps running a turn after its client disconnects, so ask the
// server to stop them (as Stop does) while it is still up. Best effort and
// bounded: an unreachable or slow server never blocks quitting.
async function interruptServerDaemonTurns() {
  try {
    await fetch(new URL('/api/host/quit', APP_URL), {
      method: 'POST',
      headers: { 'x-cortex-host-quit-token': process.env.ELECTRON_HOST_QUIT_TOKEN || '' },
      signal: AbortSignal.timeout(7_000),
    });
  } catch (error) {
    console.warn('[host-quit] could not stop Codex daemon turns before quitting:', error?.message || error);
  }
}

app.on('before-quit', (event) => {
  electronExplicitQuit = true;
  if (electronQuitReady) return;
  // Another before-quit owner can call app.quit() again while we drain.
  // Prevent the retry before starting any duplicate locks or disposals.
  if (electronQuitPromise) {
    event.preventDefault();
    return;
  }
  const shutdowns = [];
  if (computerControlBridge) shutdowns.push(computerControlBridge.stop());
  if (jarvisLive) shutdowns.push(jarvisLive.dispose());
  if (iosSimulatorController) shutdowns.push(iosSimulatorController.dispose());
  if (androidEmulatorController) shutdowns.push(androidEmulatorController.dispose());
  // Mini app development processes are detached, so quitting waits for them to end.
  const miniAppDevShutdown = installedAppController?.beginDevShutdown();
  if (miniAppDevShutdown) shutdowns.push(miniAppDevShutdown);
  if (!windowsInboundQuitReady && localConciergeWindowsInboundRuntime) {
    shutdowns.push(localConciergeWindowsInboundRuntime.dispose().then(() => { windowsInboundQuitReady = true; }));
  }
  if (chatLockController) shutdowns.push(chatLockController.lockAll());
  // Quitting mid-call waits for the user's own microphone and speaker.
  if (localConciergeSystemAudioRoute?.hasActiveLease()) {
    shutdowns.push(localConciergeSystemAudioRoute.restoreActive().catch((error) => {
      console.error('Failed to restore system audio before quitting:', error);
    }));
  }
  if (serverProcess || isDev) shutdowns.push(interruptServerDaemonTurns());
  if (!shutdowns.length) return;
  event.preventDefault();
  electronQuitPromise = Promise.all(shutdowns).then(() => {
    electronQuitReady = true;
    app.quit();
  }).catch((error) => {
    // Do not claim a clean quit while an Electron-owned detached process group
    // remains unproven. The OS can still force-terminate the app explicitly.
    console.error('Failed to prove Electron-owned shutdown:', error);
  }).finally(() => {
    electronQuitPromise = null;
  });
});

app.on('quit', () => {
  keepAwakeController?.dispose();
  keepAwakeController = null;
  pointerContextController?.dispose();
  pointerContextController = null;
  localConciergeWindowsInboundTray?.destroy();
  localConciergeWindowsInboundTray = null;
  if (!windowsInboundQuitReady) void localConciergeWindowsInboundRuntime?.dispose();
  void localConciergeHost?.controller?.dispose?.();
  void localConciergeWindowsCallAudioRoute?.dispose?.();
  void localConciergeWindowsInboundCallAudioRoute?.dispose?.();
  void localConciergeWindowsVoiceMeeterEngine?.dispose?.();
  void localConciergeWindowsPhoneAutomation?.dispose?.();
  if (JARVIS_LIVE_ENABLED) globalShortcut.unregister(JARVIS_HUD_SHORTCUT);
  chatHudController?.dispose({ isQuit: true });
  void iosSimulatorController?.dispose();
  void androidEmulatorController?.dispose();
  chatPopupController?.dispose();
  petController?.dispose();
  stopMacroHudController();
  terminalController?.killAll();
  aiTraderController?.dispose();
  accountantController?.dispose();
  callAssistantWindow?.dispose();
  crucixController?.dispose();
  openbotController?.dispose();
  appSurfaceController?.dispose();
  installedAppController?.dispose();
  for (const controller of [...productExtensionControllers].reverse()) void controller?.dispose?.();
  productExtensionControllers = [];
  void compCrmController?.dispose();
  googleAccountSetup?.dispose();
  htmlPreviewController?.dispose();
  builderDevDebugController?.dispose();
  fileViewerController?.dispose();
  obsidianInstallController?.dispose();
  internalBrowser?.stopBridge();
  INTERNAL_BROWSER_WEBAUTHN.dispose();
  void cuaDriverController?.dispose();
  deskDiveHost?.dispose();
  if (!electronQuitReady) void computerControlBridge?.stop();
  void voiceController?.dispose();
  skydiveController?.dispose();
  nativeAutomationController?.dispose();
  taskNotificationController?.dispose();
  taskNotificationActivation?.dispose();
  sessionOpenHost?.dispose();
  ipcMain.removeHandler('session-open:take-draft');
  taskNotificationPermissionController?.dispose();
  taskNotificationPreferencesController?.dispose();
  chatLockController?.dispose();
  serverStopping = true;
  if (serverProcess) serverProcess.kill();
});
