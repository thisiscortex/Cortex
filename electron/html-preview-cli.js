'use strict';

// Lets a hosted HTML preview call the agent CLI installed on this computer
// through @cortex/miniapp-cli-sdk, like the same page does once installed as an
// app (installer/miniapp-kit/electron/cortex-cli.cjs). The page can only send a
// prompt and an optional model; provider, folder and write access are never its
// choice: the sandbox is always read-only and the folder is a private scratch
// directory of that preview window.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const REQUEST = 'html-preview-cli:request';
const ENABLED = 'html-preview-cli:enabled';
const EVENT = 'html-preview-cli:event';
const PROVIDERS = 'html-preview-cli:providers';
const SELECT = 'html-preview-cli:select';
const COMPUTER = 'html-preview-cli:computer';
const COMPUTER_ACTIVE = 'html-preview-cli:computer-active';
const COMPUTER_PROVIDERS = new Set(['codex', 'claude']);
const RUN_TIMEOUT_MS = 10 * 60 * 1000;
const CLI_USE = /\b(?:miniAppCli|connectCli)\b/;

/** True when the page, or a script it ships, talks to window.miniAppCli. */
function snapshotUsesCli(snapshot) {
  if (CLI_USE.test(snapshot?.html || '')) return true;
  return (snapshot?.assets || []).some((asset) => /^(?:text\/javascript|application\/javascript)/.test(asset.mime || '')
    && CLI_USE.test(Buffer.from(asset.bytes).toString('utf8')));
}

function defaultSdkEntry() {
  const packaged = process.resourcesPath ? path.join(process.resourcesPath, 'standalone', 'miniapp-cli-sdk', 'index.mjs') : null;
  if (packaged && fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, '..', 'node_modules', '@cortex', 'miniapp-cli-sdk', 'index.mjs');
}

function codedError(message, code, status) {
  return Object.assign(new Error(message), { code, status });
}

/**
 * @param ipcMain Electron's ipcMain
 * @param isPreviewSender (event) => boolean: the sender is the top frame of a
 *   preview window that is allowed to use the CLI right now.
 * @param scratchRoot folder holding one scratch directory per preview window
 * @param sdkEntry absolute path of the SDK's index.mjs (tests pass a fake)
 * @param computer optional host services for computer control, all native:
 *   driverExecutable() -> absolute path of Cortex's own installed driver or null,
 *   pickApps(sender) -> [{bundleId|executable, name}] | null (native picker),
 *   confirm(sender, {apps}) -> {mutation} | null (native consent dialog),
 *   confirmMutation(sender, {apps}) -> boolean, onActiveChange(sender, active).
 *   A grant lives only on the window that earned it and ends with that window.
 */
function createPreviewCliHost({ ipcMain, isPreviewSender, scratchRoot = path.join(os.tmpdir(), 'cortex-html-preview-cli'), sdkEntry = defaultSdkEntry(), loadSdk, settingsFile = null, computer = null, loadComputerDriver }) {
  const importSdk = loadSdk || (() => import(pathToFileURL(sdkEntry).href));
  let sdkPromise = null;
  const sdk = () => (sdkPromise ||= importSdk());
  const importDriver = loadComputerDriver || (() => import(pathToFileURL(path.join(path.dirname(sdkEntry), 'computer-driver.mjs')).href));
  const states = new Map(); // webContents id -> { agent, running, folder, computer, active }

  // The user's provider choice, made in the control Cortex draws over the preview
  // (never by the page). Shared by every preview and kept across restarts when a
  // settings file is given. Null means: the first provider whose CLI is installed.
  let chosen;
  const readChosen = () => {
    if (chosen !== undefined) return chosen;
    chosen = null;
    if (settingsFile) {
      try {
        const value = JSON.parse(fs.readFileSync(settingsFile, 'utf8'))?.provider;
        if (typeof value === 'string') chosen = value;
      } catch { /* first run, or an unreadable file: automatic */ }
    }
    return chosen;
  };
  const writeChosen = (value) => {
    chosen = value;
    if (!settingsFile) return;
    try {
      fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
      fs.writeFileSync(settingsFile, `${JSON.stringify({ provider: value })}\n`, { mode: 0o600 });
    } catch { /* the choice still holds for this run */ }
  };

  const stateFor = (id) => {
    let state = states.get(id);
    if (!state) { state = { agent: null, running: false, folder: null, computer: null, active: false }; states.set(id, state); }
    return state;
  };

  /** The SDK grant for a window that earned one, else undefined. Never built from page input. */
  async function computerGrant(state, sender) {
    const grant = state.computer;
    const executable = computer?.driverExecutable?.();
    if (!grant || !executable || !state.folder) return undefined;
    const driver = await importDriver();
    let started = null;
    return {
      transport: {
        start: async ({ apps, mutation }) => { started = await driver.startDriver({ install: { executable }, apps, mutation }); return started; },
        callTool: (...args) => started.callTool(...args),
        stop: async () => { const current = started; started = null; await current?.stop(); },
      },
      apps: grant.apps,
      mutation: grant.mutation === true,
      dataDir: state.folder,
      confirmMutation: ({ apps }) => computer.confirmMutation(sender, { apps }),
      onActiveChange: (active) => {
        state.active = active;
        try { computer.onActiveChange?.(sender, active); } catch { /* the indicator must not break a run */ }
        if (!sender.isDestroyed?.()) sender.send(COMPUTER_ACTIVE, active);
      },
    };
  }

  async function agentFor(id, sender) {
    const state = stateFor(id);
    if (state.agent) return state.agent;
    const api = await sdk();
    if (!state.folder) {
      fs.mkdirSync(scratchRoot, { recursive: true });
      state.folder = fs.mkdtempSync(path.join(scratchRoot, `${id}-`));
    }
    let failure = null;
    const catalog = api.listCliProviders();
    const pick = catalog.find((item) => item.id === readChosen());
    for (const item of pick ? [pick] : catalog) {
      try {
        state.agent = api.createCliAgent({
          provider: item.id,
          cwd: state.folder,
          sandbox: 'read-only',
          persistSession: !item.ephemeral,
          timeoutMs: RUN_TIMEOUT_MS,
          ...(COMPUTER_PROVIDERS.has(item.id) && sender ? { computerUse: await computerGrant(state, sender) } : {}),
        });
        return state.agent;
      } catch (error) {
        failure = error;
        if (error?.code !== 'cli_unavailable') break;
      }
    }
    throw failure || codedError('No agent CLI is available.', 'cli_unavailable', 503);
  }

  async function handle(method, params, sender) {
    const state = stateFor(sender.id);
    if (method === 'status') return (await agentFor(sender.id, sender)).status();
    if (method === 'cancel') return { cancelled: Boolean(state.agent?.cancel()) };
    if (method === 'computerStop') return { stopped: Boolean(state.agent?.stopComputer?.()) };
    if (method !== 'run') throw codedError('Unsupported CLI method.', 'method_not_found', 404);
    if (state.running) throw codedError('A CLI run is already active.', 'busy', 409);
    state.running = true;
    try {
      const agent = await agentFor(sender.id, sender);
      return await agent.run(params, { onEvent: (event) => { if (!sender.isDestroyed?.()) sender.send(EVENT, event); } });
    } finally {
      state.running = false;
    }
  }

  ipcMain.handle(REQUEST, async (event, input) => {
    // Errors travel as data: Electron keeps only the message of a thrown one.
    try {
      if (!isPreviewSender(event)) throw codedError('This page may not use the CLI.', 'forbidden', 403);
      return { ok: true, result: await handle(input?.method, input?.params, event.sender) };
    } catch (error) {
      return { ok: false, error: { message: String(error?.message || error), code: error?.code || 'cli_error', status: error?.status || 500 } };
    }
  });

  // What the control over the preview shows: every provider, which CLIs exist on
  // this computer, and which one is selected (null: automatic).
  ipcMain.handle(PROVIDERS, async (event) => {
    if (!isPreviewSender(event)) throw codedError('This page may not use the CLI.', 'forbidden', 403);
    const api = await sdk();
    const state = stateFor(event.sender.id);
    if (!state.folder) {
      fs.mkdirSync(scratchRoot, { recursive: true });
      state.folder = fs.mkdtempSync(path.join(scratchRoot, `${event.sender.id}-`));
    }
    const selected = readChosen();
    return {
      selected: api.listCliProviders().some((item) => item.id === selected) ? selected : null,
      providers: api.listCliProviders().map((item) => {
        let available = true;
        try { api.createCliAgent({ provider: item.id, cwd: state.folder, sandbox: 'read-only' }); }
        catch (error) { if (error?.code === 'cli_unavailable') available = false; }
        return { id: item.id, label: item.label, available };
      }),
    };
  });

  ipcMain.handle(SELECT, async (event, input) => {
    if (!isPreviewSender(event)) throw codedError('This page may not use the CLI.', 'forbidden', 403);
    const api = await sdk();
    const id = input?.provider ?? null;
    if (id !== null && !api.listCliProviders().some((item) => item.id === id)) {
      throw codedError('Unknown provider.', 'invalid_request', 400);
    }
    // Every preview follows the new choice; a run in flight is cancelled.
    writeChosen(id);
    for (const state of states.values()) {
      if (state.running) { try { state.agent?.cancel(); } catch { /* finished */ } }
      state.agent = null;
    }
    return { selected: id };
  });

  // The control Cortex draws over the page: computer control is granted here, by
  // the user through native dialogs, for this window only. The page cannot reach it.
  ipcMain.handle(COMPUTER, async (event, input) => {
    if (!isPreviewSender(event)) throw codedError('This page may not use the CLI.', 'forbidden', 403);
    const state = stateFor(event.sender.id);
    const view = () => ({
      available: Boolean(computer?.driverExecutable?.()),
      granted: state.computer ? { apps: state.computer.apps.map((item) => item.name || item.bundleId || item.executable), mutation: state.computer.mutation } : null,
      active: state.active,
    });
    const op = input?.op;
    if (op === 'state' || !computer) return view();
    if (op === 'stop') { state.agent?.stopComputer?.(); return view(); }
    if (op === 'revoke') { state.agent?.stopComputer?.(); state.computer = null; state.agent = null; return view(); }
    if (op !== 'grant') throw codedError('Unknown computer operation.', 'invalid_request', 400);
    if (!computer.driverExecutable?.()) throw codedError('Set up Computer in Cortex first.', 'driver_not_installed', 409);
    const apps = await computer.pickApps(event.sender);
    if (!apps?.length) return view();
    const consent = await computer.confirm(event.sender, { apps });
    if (!consent) return view();
    state.agent?.stopComputer?.();
    state.computer = { apps, mutation: consent.mutation === true };
    state.agent = null;
    return view();
  });

  // The preload asks once per load whether to expose window.miniAppCli at all.
  const onEnabled = (event) => { event.returnValue = isPreviewSender(event) === true; };
  ipcMain.on?.(ENABLED, onEnabled);

  return {
    /** Stop a window's run and delete its scratch folder. */
    release(id) {
      const state = states.get(id);
      states.delete(id);
      if (!state) return;
      try { state.agent?.stopComputer?.(); } catch { /* already finished */ }
      try { state.agent?.cancel(); } catch { /* already finished */ }
      if (state.folder) fs.rmSync(state.folder, { recursive: true, force: true });
    },
    dispose() {
      for (const id of [...states.keys()]) this.release(id);
      ipcMain.removeHandler(REQUEST);
      ipcMain.removeHandler(PROVIDERS);
      ipcMain.removeHandler(SELECT);
      ipcMain.removeHandler(COMPUTER);
      ipcMain.removeListener?.(ENABLED, onEnabled);
    },
  };
}

module.exports = { createPreviewCliHost, snapshotUsesCli, CLI_CHANNELS: { REQUEST, ENABLED, EVENT, PROVIDERS, SELECT, COMPUTER, COMPUTER_ACTIVE } };
