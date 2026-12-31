const { contextBridge, ipcRenderer } = require('electron');
const { createPreloadObservability } = require('./observability/preload');
const observabilityBridge = createPreloadObservability(ipcRenderer);
const { preloadProductExtensions } = require('./product-extensions');
const { resolvePreloadProductId } = require('./preload-product-id');

// `process.defaultApp` is true for `electron .` development launches. Keep the
// production system-installer bridge absent there (and on non-macOS) so a dev
// package or third-party loopback can never masquerade as a shipped asset.
const exposesPackagedMacCallAudio = process.platform === 'darwin' && !process.defaultApp;
const clipboard = {
  readText: () => ipcRenderer.invoke('clipboard:read'),
  writeText: (text) => ipcRenderer.invoke('clipboard:write', text),
  writeImage: (png) => ipcRenderer.invoke('clipboard:write-image', png),
};
const taskNotificationSubscribers = new Set();
let pendingTaskNotificationIdentity = null;
const taskNotificationPermissionSubscribers = new Set();
const taskNotificationInAppSubscribers = new Set();
const taskNotificationActivitySubscribers = new Set();
const taskNotificationSoundSubscribers = new Set();
const iosSimulatorFrameSubscribers = new Set();
const iosSimulatorChangedSubscribers = new Set();
const iosSimulatorErrorSubscribers = new Set();
const iosSimulatorAgentActivitySubscribers = new Set();
const iosSimulatorLaunchSubscribers = new Set();
const androidEmulatorFrameSubscribers = new Set();
const androidEmulatorChangedSubscribers = new Set();
const androidEmulatorErrorSubscribers = new Set();
const androidEmulatorAgentActivitySubscribers = new Set();
const androidEmulatorLaunchSubscribers = new Set();

ipcRenderer.on('task-notifications:permission-changed', (_event, status) => {
  for (const callback of taskNotificationPermissionSubscribers) callback(status);
});

ipcRenderer.on('task-notifications:open-session', (_event, identity) => {
  if (taskNotificationSubscribers.size === 0) {
    pendingTaskNotificationIdentity = identity;
    return;
  }
  for (const callback of taskNotificationSubscribers) callback(identity);
});

// A dot notification may be clicked before the workspace renderer subscribes.
const dotsOpenSubscribers = new Set();
let pendingDotsOpen = null;
ipcRenderer.on('dots:open', (_event, value) => {
  const dotId = typeof value?.dotId === 'string' && value.dotId.length <= 512 ? value.dotId : null;
  if (!dotId) return;
  if (dotsOpenSubscribers.size === 0) { pendingDotsOpen = dotId; return; }
  for (const callback of dotsOpenSubscribers) callback(dotId);
});

ipcRenderer.on('task-notifications:in-app', (_event, notification) => {
  for (const callback of taskNotificationInAppSubscribers) callback(notification);
});

ipcRenderer.on('task-notifications:session-activity', (_event, activity) => {
  for (const callback of taskNotificationActivitySubscribers) callback(activity);
});

ipcRenderer.on('task-notifications:play-sound', (_event, sound) => {
  for (const callback of taskNotificationSoundSubscribers) callback(sound);
});

ipcRenderer.on('ios-simulator:frame', (_event, frame) => {
  if (!frame || !frame.bytes) return;
  const payload = { ...frame, bytes: new Uint8Array(frame.bytes) };
  for (const callback of iosSimulatorFrameSubscribers) callback(payload);
});

ipcRenderer.on('ios-simulator:changed', (_event, payload) => {
  for (const callback of iosSimulatorChangedSubscribers) callback(payload);
});

ipcRenderer.on('ios-simulator:error', (_event, payload) => {
  for (const callback of iosSimulatorErrorSubscribers) callback(payload);
});

ipcRenderer.on('ios-simulator:agent-activity', (_event, payload) => {
  for (const callback of iosSimulatorAgentActivitySubscribers) callback(payload);
});

ipcRenderer.on('ios-simulator:launched', (_event, payload) => {
  for (const callback of iosSimulatorLaunchSubscribers) callback(payload);
});

ipcRenderer.on('android-emulator:frame', (_event, frame) => {
  if (!frame || !frame.bytes) return;
  const payload = { ...frame, bytes: new Uint8Array(frame.bytes) };
  for (const callback of androidEmulatorFrameSubscribers) callback(payload);
});
ipcRenderer.on('android-emulator:changed', (_event, payload) => {
  for (const callback of androidEmulatorChangedSubscribers) callback(payload);
});
ipcRenderer.on('android-emulator:error', (_event, payload) => {
  for (const callback of androidEmulatorErrorSubscribers) callback(payload);
});
ipcRenderer.on('android-emulator:agent-activity', (_event, payload) => {
  for (const callback of androidEmulatorAgentActivitySubscribers) callback(payload);
});
ipcRenderer.on('android-emulator:launched', (_event, payload) => {
  for (const callback of androidEmulatorLaunchSubscribers) callback(payload);
});

const claudeSessionsBridge = {
  skyreverseAvailable: process.platform === 'darwin' || process.env.CORTEX_SKYREVERSE_AVAILABLE === '1',
  windowChrome: process.platform === 'darwin' && process.argv.includes('--cortex-integrated-titlebar')
    ? 'integrated-macos' : 'native',
  // DeskDive session state and resume only (electron/deskdive-ipc.js). Sending a
  // message resumes a session the user's mouse paused; stop/setup stay HUD-only.
  deskdive: {
    status: (identity) => ipcRenderer.invoke('deskdive:status', identity),
    resume: (identity) => ipcRenderer.invoke('deskdive:resume', identity),
  },
  observability: observabilityBridge,
  chatLock: {
    status: () => ipcRenderer.invoke('chat-lock:status'),
    capabilities: () => ipcRenderer.invoke('chat-lock:capabilities'),
    create: (input) => ipcRenderer.invoke('chat-lock:create', input),
    unlockWithPin: (input) => ipcRenderer.invoke('chat-lock:unlock-pin', input),
    unlockWithTouchId: (input) => ipcRenderer.invoke('chat-lock:unlock-touch-id', input),
    lockNow: (input) => ipcRenderer.invoke('chat-lock:lock', input),
    remove: (input) => ipcRenderer.invoke('chat-lock:remove', input),
    deleteEncrypted: (input) => ipcRenderer.invoke('chat-lock:delete', input),
    setFocused: (input) => ipcRenderer.invoke('chat-lock:focus', input),
    onChanged: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('chat-lock:changed', listener);
      return () => ipcRenderer.removeListener('chat-lock:changed', listener);
    },
  },
  ...(process.platform === 'darwin' ? { claudeDesktopControl: { act: input => ipcRenderer.invoke('claude-desktop:action', input) } } : {}),
  onSessionAction: (callback) => {
    const listener = (_event, action) => {
      if (action === 'new-session' || action === 'new-folder') callback(action);
    };
    ipcRenderer.on('session:action', listener);
    return () => ipcRenderer.removeListener('session:action', listener);
  },
  onShowSettings: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('settings:show', listener);
    return () => ipcRenderer.removeListener('settings:show', listener);
  },
  onShowKeyboardShortcuts: (callback) => {
    const listener = (_event, request) => callback({ chatHud: request?.chatHud === true });
    ipcRenderer.on('keyboard-shortcuts:show', listener);
    return () => ipcRenderer.removeListener('keyboard-shortcuts:show', listener);
  },
  setSessionWorkbenchFocused: (ownerKey, focused) => {
    ipcRenderer.send('session-workbench:focus', { ownerKey, focused: focused === true });
  },
  setSessionWorkbenchCurrent: (ownerKey) => {
    ipcRenderer.send('session-workbench:current', { ownerKey: typeof ownerKey === 'string' ? ownerKey : '' });
  },
  onSessionWorkbenchShortcut: (callback) => {
    const listener = (_event, payload) => {
      if (payload?.action === 'activate' && Number.isInteger(payload.index) && payload.index >= 0 && payload.index < 9) {
        callback({ action: 'activate', index: payload.index });
      } else if (payload?.action === 'close' && typeof payload.workspaceOwner === 'string') {
        callback({ action: 'close', workspaceOwner: payload.workspaceOwner });
      }
    };
    ipcRenderer.on('session-workbench:shortcut', listener);
    return () => ipcRenderer.removeListener('session-workbench:shortcut', listener);
  },
  pickDirectory: (intent) => ipcRenderer.invoke('pick-directory', intent),
  setLocale: (locale) => ipcRenderer.invoke('app:set-locale', locale),
  ...(process.platform === 'darwin' ? {
    // pane: 'full-disk-access' opens Full Disk Access; anything else Files and Folders.
    openFilesAndFoldersSettings: (pane) => ipcRenderer.invoke('open-files-and-folders-settings', pane === 'full-disk-access' ? pane : undefined),
  } : {}),
  ...(['darwin', 'win32'].includes(process.platform) ? {
    androidEmulator: {
      status: (owner) => ipcRenderer.invoke('android-emulator:status', { owner }),
      list: () => ipcRenderer.invoke('android-emulator:list'),
      attach: (owner, avd) => ipcRenderer.invoke('android-emulator:attach', { owner, avd }),
      activate: (owner) => ipcRenderer.invoke('android-emulator:activate', { owner }),
      deactivate: (owner) => ipcRenderer.invoke('android-emulator:deactivate', { owner }),
      suspend: (owner) => ipcRenderer.invoke('android-emulator:suspend', { owner }),
      detach: (owner) => ipcRenderer.invoke('android-emulator:detach', { owner }),
      release: (owner) => ipcRenderer.invoke('android-emulator:release', { owner }),
      adopt: (from, to) => ipcRenderer.invoke('android-emulator:adopt', { from, to }),
      shutdown: (owner) => ipcRenderer.invoke('android-emulator:shutdown', { owner }),
      tap: (input) => ipcRenderer.invoke('android-emulator:tap', input),
      swipe: (input) => ipcRenderer.invoke('android-emulator:swipe', input),
      type: (owner, text) => ipcRenderer.invoke('android-emulator:type', { owner, text }),
      key: (owner, key) => ipcRenderer.invoke('android-emulator:key', { owner, key }),
      button: (owner, button) => ipcRenderer.invoke('android-emulator:button', { owner, button }),
      framePresented: (owner, sequence) => ipcRenderer.send('android-emulator:frame-presented', { owner, sequence }),
      onFrame: (callback) => { androidEmulatorFrameSubscribers.add(callback); return () => androidEmulatorFrameSubscribers.delete(callback); },
      onChanged: (callback) => { androidEmulatorChangedSubscribers.add(callback); return () => androidEmulatorChangedSubscribers.delete(callback); },
      onError: (callback) => { androidEmulatorErrorSubscribers.add(callback); return () => androidEmulatorErrorSubscribers.delete(callback); },
      onAgentActivity: (callback) => { androidEmulatorAgentActivitySubscribers.add(callback); return () => androidEmulatorAgentActivitySubscribers.delete(callback); },
      onLaunch: (callback) => { androidEmulatorLaunchSubscribers.add(callback); return () => androidEmulatorLaunchSubscribers.delete(callback); },
    },
  } : {}),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  focusMainWindow: () => ipcRenderer.invoke('focus-main-window'),
  projectOpenWith: {
    list: () => ipcRenderer.invoke('project-open-with:list'),
    open: (input) => ipcRenderer.invoke('project-open-with:open', input),
  },
  showItemInFolder: (path) => ipcRenderer.invoke('show-item-in-folder', path),
  diskSpace: {
    openStorage: () => ipcRenderer.invoke('disk-space:open-storage'),
  },
  storage: {
    folders: () => ipcRenderer.invoke('storage:folders'),
    reveal: (target) => ipcRenderer.invoke('storage:reveal', target),
    clearCacheAndRestart: (options) => ipcRenderer.invoke('storage:clear-cache-and-restart', options),
  },
  fileViewer: {
    onEscape: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('file-viewer:escape', listener);
      return () => ipcRenderer.removeListener('file-viewer:escape', listener);
    },
    getPdfZoom: () => ipcRenderer.invoke('file-viewer:pdf-zoom-read'),
    read: (input) => ipcRenderer.invoke('file-viewer:read', input),
    pick: () => ipcRenderer.invoke('file-viewer:pick'),
    openExternal: (path) => ipcRenderer.invoke('file-viewer:open-external', path),
    reveal: (path) => ipcRenderer.invoke('file-viewer:reveal', path),
    setPdfZoom: (zoom) => ipcRenderer.invoke('file-viewer:pdf-zoom', { zoom }),
  },
  openLogFile: (productId) => ipcRenderer.invoke('open-log-file', productId),
  openXcodeInAppStore: () => ipcRenderer.invoke('open-xcode-in-app-store'),
  openHtmlPreview: (path) => ipcRenderer.invoke('html-preview:open', { path }),
  debugHtmlPreview: (path) => ipcRenderer.invoke('html-preview:debug', { path }),
  htmlPreviewStatus: (path) => ipcRenderer.invoke('html-preview:status', { path }),
  closeHtmlPreview: (path) => ipcRenderer.invoke('html-preview:close', { path }),
  debugBuilderDevApp: (url) => ipcRenderer.invoke('builder-dev:debug', { url }),
  installedApps: {
    list: () => ipcRenderer.invoke('installed-apps:list'),
    inspect: (input) => ipcRenderer.invoke('installed-apps:inspect', input),
    resolveProject: (input) => ipcRenderer.invoke('installed-apps:project', input),
    generateIcon: (input) => ipcRenderer.invoke('installed-apps:generate-icon', input),
    install: (input) => ipcRenderer.invoke('installed-apps:install', input),
    // A chat agent changed mini apps, or asks to show one in Builder.
    onAgentEvent: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('mini-apps:agent-event', listener);
      return () => ipcRenderer.removeListener('mini-apps:agent-event', listener);
    },
    open: (id) => ipcRenderer.invoke('installed-apps:open', id),
    openSourceConversation: (id) => ipcRenderer.invoke('installed-apps:open-source-conversation', id),
    update: (id) => ipcRenderer.invoke('installed-apps:update', id),
    checkUpdate: (id) => ipcRenderer.invoke('installed-apps:check-update', id),
    setGrant: (input) => ipcRenderer.invoke('installed-apps:set-grant', input),
    uninstall: (input) => ipcRenderer.invoke('installed-apps:uninstall', input),
    prepareRuntime: (id, options) => ipcRenderer.invoke('installed-apps:prepare-runtime', id, options),
    prepareDependencies: (id, options) => ipcRenderer.invoke('installed-apps:prepare-dependencies', id, options),
    devStatus: (id) => ipcRenderer.invoke('installed-apps:dev-status', id),
    devDiagnostics: (id) => ipcRenderer.invoke('installed-apps:dev-diagnostics', id),
    startDev: (id, options) => ipcRenderer.invoke('installed-apps:dev-start', id, options),
    restartDev: (id, options) => ipcRenderer.invoke('installed-apps:dev-restart', id, options),
    stopDev: (id) => ipcRenderer.invoke('installed-apps:dev-stop', id),
    runStates: () => ipcRenderer.invoke('installed-apps:run-states'),
    closeRuns: (id) => ipcRenderer.invoke('installed-apps:close-runs', id),
    removalPlan: (key) => ipcRenderer.invoke('installed-apps:removal-plan', key),
    deleteApp: (key) => ipcRenderer.invoke('installed-apps:delete-app', key),
    artifactStatus: (id) => ipcRenderer.invoke('installed-apps:artifact-status', id),
    buildLocalArtifact: (id, options) => ipcRenderer.invoke('installed-apps:artifact-build', id, options),
    nativeInstallStatus: (id) => ipcRenderer.invoke('installed-apps:native-install-status', id),
    installNative: (id, options) => ipcRenderer.invoke('installed-apps:native-install', id, options),
    nativeProgress: (id) => ipcRenderer.invoke('installed-apps:native-progress', id),
    nativeCancel: (id) => ipcRenderer.invoke('installed-apps:native-cancel', id),
  },
  detectArchmap: (cwd) => ipcRenderer.invoke('html-preview:detect-archmap', { cwd }),
  openInObsidian: (path) => ipcRenderer.invoke('open-in-obsidian', path),
  obsidian: {
    status: () => ipcRenderer.invoke('obsidian:status'),
    install: () => ipcRenderer.invoke('obsidian:install'),
    onInstallProgress: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('obsidian:install-progress', listener);
      return () => ipcRenderer.removeListener('obsidian:install-progress', listener);
    },
  },
  clipboard,
  automations: {
    list: (filter) => ipcRenderer.invoke('native-automations:list', filter),
    create: (input) => ipcRenderer.invoke('native-automations:create', input),
    update: (input) => ipcRenderer.invoke('native-automations:update', input),
    remove: (id) => ipcRenderer.invoke('native-automations:remove', id),
    onChanged: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('native-automations:changed', listener);
      return () => ipcRenderer.removeListener('native-automations:changed', listener);
    },
  },
  // Returns the macOS Screen Recording status ('granted' | 'denied' |
  // 'restricted' | 'not-determined'), prompting / opening System Settings when
  // it isn't granted. 'granted' on non-macOS.
  ensureScreenRecording: () => ipcRenderer.invoke('ensure-screen-recording'),
  // Pointer context: records only where the pointer is (no image) when a turn
  // is sent, so the agent can later ask what the user was pointing at.
  // Resolves { ok: true } or { ok: false, reason }.
  pointerContext: {
    mark: (input) => ipcRenderer.invoke('pointer-context:mark', input),
  },
  ensureMicrophone: () => ipcRenderer.invoke('ensure-microphone'),
  localConciergeVoiceReady: (campaignId) => ipcRenderer.send('local-concierge:voice-ready', campaignId),
  ...(process.platform === 'win32' ? {
    // Boolean-only, read-only proof. It never returns Windows endpoint IDs,
    // paths, package output, or driver diagnostics to the renderer.
    checkLocalConciergeWindowsCallAudio: () => ipcRenderer.invoke('local-concierge-windows-call-audio:probe'),
    // Read-only fixed-contract doctor. It returns only the canonical missing
    // endpoint names and a bounded reason; it never returns IDs or raw native
    // enumeration output.
    getLocalConciergeWindowsCallAudioStatus: () => ipcRenderer.invoke('local-concierge-windows-call-audio:status'),
    // Fixed-selector Phone Link probe; the renderer receives only bounded
    // readiness/state booleans and never a UIA tree, accumulator text, or
    // native label.
    checkLocalConciergeWindowsPhoneAutomation: () => ipcRenderer.invoke('local-concierge-windows-phone-automation:probe'),
  } : {}),
  ...(process.platform === 'darwin' || process.platform === 'win32' ? {
    // Real Skydive host controls. Main owns the macOS bundle/settings socket
    // or the fixed Windows packaged-app identity; neither is renderer input.
    skydive: {
      status: () => ipcRenderer.invoke('skydive:status'),
      launch: () => ipcRenderer.invoke('skydive:launch'),
      stop: () => ipcRenderer.invoke('skydive:stop'),
      onState: (callback) => {
        const listener = (_event, payload) => callback(payload);
        ipcRenderer.on('skydive:state', listener);
        return () => ipcRenderer.removeListener('skydive:state', listener);
      },
    },
  } : {}),
  voice: {
    // A per-launch loopback URL/token pair. The long-lived credential remains
    // in Electron main; only the trusted renderer can ask for this short-lived
    // local bridge capability.
    getConnection: () => ipcRenderer.invoke('voice:get-connection'),
    getStatus: () => ipcRenderer.invoke('voice:get-status'),
    // Explicit user action only. The main process owns the fixed installer
    // engine/model arguments, so renderer content never supplies a command.
    install: () => ipcRenderer.invoke('voice:install'),
    getTtsInstallStatus: () => ipcRenderer.invoke('voice:get-tts-install-status'),
    installTts: () => ipcRenderer.invoke('voice:install-tts'),
    onInstallProgress: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('voice:install-progress', listener);
      return () => ipcRenderer.removeListener('voice:install-progress', listener);
    },
    onTtsInstallProgress: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('voice:tts-install-progress', listener);
      return () => ipcRenderer.removeListener('voice:tts-install-progress', listener);
    },
  },
  ...(process.platform === 'darwin' ? {
    iosSimulator: {
    status: (owner) => ipcRenderer.invoke('ios-simulator:status', { owner }),
    list: () => ipcRenderer.invoke('ios-simulator:list'),
    openXcode: () => ipcRenderer.invoke('ios-simulator:open-xcode'),
    attach: (owner, udid) => ipcRenderer.invoke('ios-simulator:attach', { owner, udid }),
    activate: (owner) => ipcRenderer.invoke('ios-simulator:activate', { owner }),
    deactivate: (owner) => ipcRenderer.invoke('ios-simulator:deactivate', { owner }),
    suspend: (owner) => ipcRenderer.invoke('ios-simulator:suspend', { owner }),
    detach: (owner) => ipcRenderer.invoke('ios-simulator:detach', { owner }),
    release: (owner) => ipcRenderer.invoke('ios-simulator:release', { owner }),
    adopt: (from, to) => ipcRenderer.invoke('ios-simulator:adopt', { from, to }),
    shutdown: (owner) => ipcRenderer.invoke('ios-simulator:shutdown', { owner }),
    tap: (input) => ipcRenderer.invoke('ios-simulator:tap', input),
    swipe: (input) => ipcRenderer.invoke('ios-simulator:swipe', input),
    type: (owner, text) => ipcRenderer.invoke('ios-simulator:type', { owner, text }),
    key: (owner, key) => ipcRenderer.invoke('ios-simulator:key', { owner, key }),
    button: (owner, button) => ipcRenderer.invoke('ios-simulator:button', { owner, button }),
    onFrame: (callback) => {
      iosSimulatorFrameSubscribers.add(callback);
      return () => iosSimulatorFrameSubscribers.delete(callback);
    },
    onChanged: (callback) => {
      iosSimulatorChangedSubscribers.add(callback);
      return () => iosSimulatorChangedSubscribers.delete(callback);
    },
    onError: (callback) => {
      iosSimulatorErrorSubscribers.add(callback);
      return () => iosSimulatorErrorSubscribers.delete(callback);
    },
    onAgentActivity: (callback) => {
      iosSimulatorAgentActivitySubscribers.add(callback);
      return () => iosSimulatorAgentActivitySubscribers.delete(callback);
    },
    onLaunch: (callback) => {
      iosSimulatorLaunchSubscribers.add(callback);
      return () => iosSimulatorLaunchSubscribers.delete(callback);
    },
    },
  } : {}),
  // This zero-argument call is consumed only by Electron main during its
  // active, exact-origin Local Concierge no-call preflight. It cannot select a
  // device, provide media, open Phone, or dial; outside that one short-lived
  // proof the native handler returns false.
  localConciergeMediaPreflight: {
    captureReady: () => ipcRenderer.invoke('local-concierge-media-preflight:capture-ready'),
  },
  callAssistant: {
    // Calling is armed once per launch, so a fresh install needs a restart.
    // No arguments cross this boundary, and main refuses unless the caller is
    // the live Cortex top frame. Returns { ok } or { ok: false, reason }.
    restart: () => ipcRenderer.invoke('call-assistant:restart'),
    open: () => ipcRenderer.invoke('call-assistant:open'),
  },
  ...(exposesPackagedMacCallAudio ? {
    localConciergeCallAudio: {
      status: () => ipcRenderer.invoke('local-concierge-call-audio:status'),
      // No renderer path or installer arguments cross this boundary. Electron
      // opens its fixed, hash-verified app resource only after this invocation.
      openInstaller: () => ipcRenderer.invoke('local-concierge-call-audio:open-installer'),
    },
  } : {}),
  showActionMacroPermission: (kind) => ipcRenderer.invoke('show-action-macro-permission', { kind }),
  permissionFlow: {
    ensure: (target) => ipcRenderer.invoke('permission-flow:ensure', target),
    status: () => ipcRenderer.invoke('permission-flow:status'),
  },
  // Unanswered when the main process runs with CORTEX_JARVIS_LIVE=0.
  jarvisLive: {
    status: () => ipcRenderer.invoke('jarvis-live:status'),
    enable: (autoApprove) => ipcRenderer.invoke('jarvis-live:enable', { autoApprove }),
    disable: () => ipcRenderer.invoke('jarvis-live:disable'),
    blockCortex: (blocked) => ipcRenderer.invoke('jarvis-live:block-cortex', { blocked }),
    start: () => ipcRenderer.invoke('jarvis-live:start'),
    frame: (width, height) => ipcRenderer.invoke('jarvis-live:frame', { width, height }),
    source: (index) => ipcRenderer.invoke('jarvis-live:source', { index }),
    permissions: () => ipcRenderer.invoke('jarvis-live:permissions'),
    signal: (offer, locale) => ipcRenderer.invoke('jarvis-live:signal', { offer, locale }),
    datachannel: (data) => ipcRenderer.invoke('jarvis-live:datachannel', { data }),
    stop: () => ipcRenderer.invoke('jarvis-live:stop'),
    send: (text) => ipcRenderer.invoke('jarvis-live:send', { text }),
    conversation: () => ipcRenderer.invoke('jarvis-live:conversation'),
    onEvent: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('jarvis-live:event', listener);
      return () => ipcRenderer.removeListener('jarvis-live:event', listener);
    },
  },
  chatHud: {
    status: () => ipcRenderer.invoke('chat-hud:status'),
    open: (identity) => ipcRenderer.invoke('chat-hud:open', identity),
    close: () => ipcRenderer.invoke('chat-hud:close'),
    onChanged: (callback) => {
      const listener = (_event, status) => callback(status);
      ipcRenderer.on('chat-hud:changed', listener);
      return () => ipcRenderer.removeListener('chat-hud:changed', listener);
    },
    // Fired when the user triggers the workspace shortcut/menu item (main
    // process side, electron/main.js). The renderer answers by calling
    // open() with whatever session is actually focused right now — the main
    // process does not know or guess that identity itself.
    onRequestOpen: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('chat-hud:request-open', listener);
      return () => ipcRenderer.removeListener('chat-hud:request-open', listener);
    },
    // Voice "turn on Jarvis Live": `returnTo` is the chat that gets the transcript.
    openJarvisLive: (returnTo) => ipcRenderer.invoke('chat-hud:open-jarvis-live', returnTo),
    onJarvisLine: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('chat-hud:jarvis-line', listener);
      return () => ipcRenderer.removeListener('chat-hud:jarvis-line', listener);
    },
    onJarvisTurbo: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('chat-hud:jarvis-turbo', listener);
      return () => ipcRenderer.removeListener('chat-hud:jarvis-turbo', listener);
    },
    onJarvisTranscript: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('chat-hud:jarvis-transcript', listener);
      return () => ipcRenderer.removeListener('chat-hud:jarvis-transcript', listener);
    },
  },
  chatPopup: {
    open: (target) => ipcRenderer.invoke('chat-popup:open', target),
    onContinueRequest: (callback) => {
      const listener = (_event, request) => callback(request);
      ipcRenderer.on('chat-popup:continue-requested', listener);
      return () => ipcRenderer.removeListener('chat-popup:continue-requested', listener);
    },
    continueActive: (requestId) => ipcRenderer.invoke('chat-popup:continue-active', requestId),
    resolveContinue: (requestId, result) => ipcRenderer.invoke('chat-popup:continue-result', requestId, result),
  },
  sidebarAgent: {
    onRequest: (callback) => {
      const listener = (_event, value) => callback(value);
      ipcRenderer.on('sidebar-agent:request', listener);
      return () => ipcRenderer.removeListener('sidebar-agent:request', listener);
    },
    respond: (id, result) => ipcRenderer.send('sidebar-agent:result', id, result),
  },
  dots: {
    onOpen: (callback) => {
      dotsOpenSubscribers.add(callback);
      if (pendingDotsOpen) {
        const dotId = pendingDotsOpen;
        pendingDotsOpen = null;
        callback(dotId);
      }
      return () => dotsOpenSubscribers.delete(callback);
    },
  },
  sessionOpen: {
    takeDraft: () => ipcRenderer.invoke('session-open:take-draft'),
    onDraft: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('session-open:draft', listener);
      return () => ipcRenderer.removeListener('session-open:draft', listener);
    },
  },
  keepAwake: {
    status: () => ipcRenderer.invoke('keep-awake:status'),
    set: (value) => ipcRenderer.invoke('keep-awake:set', value),
  },
  taskNotifications: {
    ownDraft: (value) => ipcRenderer.invoke('task-notifications:own-draft', value),
    onFocusAttention: (callback) => {
      const listener = (_event, kind) => callback(kind);
      ipcRenderer.on('task-notifications:focus-attention', listener);
      return () => ipcRenderer.removeListener('task-notifications:focus-attention', listener);
    },
    status: () => ipcRenderer.invoke('task-notifications:permission-status'),
    requestPermission: () => ipcRenderer.invoke('task-notifications:request-permission'),
    notNow: () => ipcRenderer.invoke('task-notifications:not-now'),
    openSettings: () => ipcRenderer.invoke('task-notifications:open-settings'),
    getPreferences: () => ipcRenderer.invoke('task-notifications:get-preferences'),
    setPreferences: (value) => ipcRenderer.invoke('task-notifications:set-preferences', value),
    chooseSound: () => ipcRenderer.invoke('task-notifications:choose-sound'),
    removeCustomSound: () => ipcRenderer.invoke('task-notifications:remove-custom-sound'),
    onPreferencesChanged: (callback) => {
      const listener = (_event, value) => callback(value);
      ipcRenderer.on('task-notifications:preferences-changed', listener);
      return () => ipcRenderer.removeListener('task-notifications:preferences-changed', listener);
    },
    activate: (value) => ipcRenderer.invoke('task-notifications:activate', value),
    allowOnce: (value) => ipcRenderer.invoke('task-notifications:allow-once', value),
    recordFocusedAttention: (value) => ipcRenderer.invoke('task-notifications:focused-attention', value),
    onInAppNotification: (callback) => {
      taskNotificationInAppSubscribers.add(callback);
      return () => taskNotificationInAppSubscribers.delete(callback);
    },
    onSessionActivity: (callback) => {
      taskNotificationActivitySubscribers.add(callback);
      return () => taskNotificationActivitySubscribers.delete(callback);
    },
    onPlaySound: (callback) => {
      taskNotificationSoundSubscribers.add(callback);
      return () => taskNotificationSoundSubscribers.delete(callback);
    },
    onOpenSession: (callback) => {
      taskNotificationSubscribers.add(callback);
      const pending = pendingTaskNotificationIdentity;
      pendingTaskNotificationIdentity = null;
      if (pending !== null) queueMicrotask(() => {
        if (taskNotificationSubscribers.has(callback)) callback(pending);
      });
      return () => taskNotificationSubscribers.delete(callback);
    },
    onPermissionChanged: (callback) => {
      taskNotificationPermissionSubscribers.add(callback);
      return () => taskNotificationPermissionSubscribers.delete(callback);
    },
  },
  pet: {
    status: () => ipcRenderer.invoke('desktop-pet:status'),
    updateSettings: (patch) => ipcRenderer.invoke('desktop-pet:update-settings', patch),
    resetPosition: () => ipcRenderer.invoke('desktop-pet:reset-position'),
    setActivity: (update) => ipcRenderer.invoke('desktop-pet:set-activity', update),
    onChanged: (callback) => {
      const listener = (_event, status) => callback(status);
      ipcRenderer.on('desktop-pet:changed', listener);
      return () => ipcRenderer.removeListener('desktop-pet:changed', listener);
    },
  },
  internalBrowser: {
    setBounds: (bounds, workspaceOwner) => ipcRenderer.invoke('internal-browser-set-bounds', { bounds, workspaceOwner }),
    setMode: (mode) => ipcRenderer.invoke('internal-browser-set-mode', mode),
    listExtensions: () => ipcRenderer.invoke('internal-browser-list-extensions'),
    installExtensionFromUnpacked: (sourcePath) => ipcRenderer.invoke('internal-browser-install-extension-from-unpacked', { sourcePath }),
    installExtension: (sourcePath) => ipcRenderer.invoke('internal-browser-install-extension', { sourcePath }),
    importExtensionFromZip: (zipPath) => ipcRenderer.invoke('internal-browser-import-from-zip', { zipPath }),
    importExtensionFromCrx: (crxPath) => ipcRenderer.invoke('internal-browser-import-from-crx', { crxPath }),
    importExtensionFromChromeWebStore: (input) => ipcRenderer.invoke('internal-browser-import-from-cws', { input }),
    reloadExtension: (id) => ipcRenderer.invoke('internal-browser-reload-extension', { id }),
    removeExtension: (id) => ipcRenderer.invoke('internal-browser-remove-extension', { id }),
    toggleExtension: (id, enabled) => ipcRenderer.invoke('internal-browser-toggle-extension', { id, enabled }),
    getExtensionRuntime: () => ipcRenderer.invoke('internal-browser-get-extension-runtime'),
    onExtensionRuntimeChanged: (callback) => {
      const listener = (_event, runtime) => callback(runtime);
      ipcRenderer.on('internal-browser:extension-runtime-changed', listener);
      return () => ipcRenderer.removeListener('internal-browser:extension-runtime-changed', listener);
    },
    triggerExtensionAction: (extensionId) => ipcRenderer.invoke('internal-browser-trigger-extension-action', { extensionId }),
    openExtensionPopup: (popupUrl, iconRect) => ipcRenderer.invoke('internal-browser-open-extension-popup', { popupUrl, iconRect }),
    openExtensionOptions: (optionsUrl, openInTab) => ipcRenderer.invoke('internal-browser-open-extension-options', { optionsUrl, openInTab }),
    showExtensionIconMenu: (extensionId, position) => ipcRenderer.invoke('internal-browser-show-extension-icon-menu', { extensionId, position }),
    showAddressBarContextMenu: () => ipcRenderer.invoke('internal-browser-show-address-bar-context-menu'),
    showPageTabMenu: (labels) => ipcRenderer.invoke('internal-browser-show-page-tab-menu', { labels }),
    onPostizCaptureCompleted: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('internal-browser:postiz-capture-completed', listener);
      return () => ipcRenderer.removeListener('internal-browser:postiz-capture-completed', listener);
    },
    onVoiceApiKeyCreated: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('internal-browser:voice-api-key-created', listener);
      return () => ipcRenderer.removeListener('internal-browser:voice-api-key-created', listener);
    },
    onGithubPatCreated: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('internal-browser:github-pat-created', listener);
      return () => ipcRenderer.removeListener('internal-browser:github-pat-created', listener);
    },
    onWebSessionRestored: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('internal-browser:web-session-restored', listener);
      return () => ipcRenderer.removeListener('internal-browser:web-session-restored', listener);
    },
    onReveal: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('internal-browser:reveal', listener);
      return () => ipcRenderer.removeListener('internal-browser:reveal', listener);
    },
    onOpened: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('internal-browser:opened', listener);
      return () => ipcRenderer.removeListener('internal-browser:opened', listener);
    },
  },
  aiTrader: {
    status: () => ipcRenderer.invoke('ai-trader-status'),
    install: () => ipcRenderer.invoke('ai-trader-install'),
    lifecycle: (operation) => ipcRenderer.invoke('ai-trader-lifecycle', operation),
    open: () => ipcRenderer.invoke('ai-trader-open'),
    openMonitor: () => ipcRenderer.invoke('ai-trader-monitor-open'),
    uninstall: () => ipcRenderer.invoke('ai-trader-uninstall'),
  },
  accountant: {
    status: () => ipcRenderer.invoke('accountant-status'),
    open: (accountId) => ipcRenderer.invoke('accountant-open', { accountId }),
    onGoogleConsent: (callback) => {
      const listener = (_event, payload) => {
        if (typeof payload?.url === 'string') callback(payload.url);
      };
      ipcRenderer.on('accountant:google-consent', listener);
      return () => ipcRenderer.removeListener('accountant:google-consent', listener);
    },
    onOpenSession: (callback) => {
      const listener = (_event, identity) => callback(identity);
      ipcRenderer.on('accountant:open-session', listener);
      return () => ipcRenderer.removeListener('accountant:open-session', listener);
    },
  },
  crucix: {
    status: () => ipcRenderer.invoke('crucix-status'),
    open: () => ipcRenderer.invoke('crucix-open'),
  },
  openbot: {
    status: () => ipcRenderer.invoke('openbot-status'),
    // `{ surface: 'dashboard' }` forces Cortex's own page rather than the full
    // OpenBot app, which is otherwise preferred once it is running.
    open: (options) => ipcRenderer.invoke('openbot-open', options),
    // Fired when somebody clicks "Ask about this bot" in the OpenBot dashboard
    // window. The workspace answers by opening a draft naming that bot; the
    // main process neither writes nor guesses the message.
    onAsk: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('openbot:ask', listener);
      return () => ipcRenderer.removeListener('openbot:ask', listener);
    },
  },
  appstore: {
    openSurface: (input) => ipcRenderer.invoke('appstore-app:open-surface', input),
    openFilePreview: (path) => ipcRenderer.invoke('appstore-app:open-file-preview', { path }),
  },
  crm: {
    status: () => ipcRenderer.invoke('comp-crm:status'),
    open: () => ipcRenderer.invoke('comp-crm:open'),
    startOauthSetup: (input) => ipcRenderer.invoke('comp-crm:oauth-start', input),
    onOauthSetupCompleted: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('comp-crm:oauth-completed', listener);
      return () => ipcRenderer.removeListener('comp-crm:oauth-completed', listener);
    },
    onWindowError: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('comp-crm:window-error', listener);
      return () => ipcRenderer.removeListener('comp-crm:window-error', listener);
    },
  },
  googleAccountSetup: {
    start: () => ipcRenderer.invoke('google-account-setup:start'),
    status: () => ipcRenderer.invoke('google-account-setup:status'),
    show: () => ipcRenderer.invoke('google-account-setup:show'),
    chooseProject: (projectId) => ipcRenderer.invoke('google-account-setup:choose-project', projectId),
    clearSession: () => ipcRenderer.invoke('google-account-setup:clear-session'),
    acknowledge: () => ipcRenderer.invoke('google-account-setup:acknowledge'),
  },
  showOpenDirectoryDialog: () => ipcRenderer.invoke('show-open-directory-dialog'),
  showOpenFileDialog: (options) => ipcRenderer.invoke('show-open-file-dialog', options || {}),
  view: {
    onToggle: (callback) => {
      const listener = (_event, key) => callback(key);
      ipcRenderer.on('view:toggle', listener);
      return () => ipcRenderer.removeListener('view:toggle', listener);
    },
    setState: (state) => ipcRenderer.send('view:state', state),
    setDiveAvailable: (available) => ipcRenderer.send('view:dive-available', available),
  },
  terminal: {
    list: (owner) => ipcRenderer.invoke('terminal-list', owner ? { owner } : undefined),
    create: (options) => ipcRenderer.invoke('terminal-create', options),
    write: (id, data, owner) => ipcRenderer.invoke('terminal-write', { id, data, ...(owner ? { owner } : {}) }),
    resize: (id, cols, rows, owner) => ipcRenderer.invoke('terminal-resize', { id, cols, rows, ...(owner ? { owner } : {}) }),
    kill: (id, owner) => ipcRenderer.invoke('terminal-kill', { id, ...(owner ? { owner } : {}) }),
    adopt: (fromOwner, toOwner) => ipcRenderer.invoke('terminal-adopt', { fromOwner, toOwner }),
    onData: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('terminal:data', listener);
      return () => ipcRenderer.removeListener('terminal:data', listener);
    },
    onExit: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('terminal:exit', listener);
      return () => ipcRenderer.removeListener('terminal:exit', listener);
    },
  },
};

const activeProductId = resolvePreloadProductId();
for (const extension of preloadProductExtensions(activeProductId)) {
  if (typeof extension.createBridge !== 'function') {
    throw new Error(`Preload extension ${extension.id} must declare createBridge().`);
  }
  const fragment = extension.createBridge({ clipboard, ipcRenderer });
  if (!fragment || typeof fragment !== 'object' || Array.isArray(fragment)) {
    throw new Error(`Preload extension ${extension.id} returned an invalid bridge.`);
  }
  for (const key of Object.keys(fragment)) {
    if (Object.prototype.hasOwnProperty.call(claudeSessionsBridge, key)) {
      throw new Error(`Preload extension ${extension.id} attempted to replace bridge key ${key}.`);
    }
    claudeSessionsBridge[key] = fragment[key];
  }
}

contextBridge.exposeInMainWorld('claudeSessions', claudeSessionsBridge);
