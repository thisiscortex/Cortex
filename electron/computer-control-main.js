const http = require('http');
const crypto = require('crypto');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');
const { requireCuaSessionKey } = require('./cua-session-key');
const { createDeskDiveRequestHandler } = require('./deskdive-bridge');

const HOST = '127.0.0.1';
const REPLAYABLE_ACTIONS = new Set([
  'open_application',
  'move_mouse',
  'click',
  'double_click',
  'drag',
  'scroll',
  'type_text',
  'press_key',
  'mouse_down',
  'mouse_up',
  'hold_key',
  'wait',
]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));

function currentProcessMacPermissions() {
  if (process.platform !== 'darwin') return undefined;
  try {
    const permissions = require('@nut-tree-fork/node-mac-permissions');
    return {
      accessibility: permissions.getAuthStatus('accessibility'),
      inputMonitoring: permissions.getAuthStatus('input-monitoring'),
    };
  } catch {
    return undefined;
  }
}

/** Read-only grants of the Electron process itself (Cortex's TCC identity); needs no driver install. */
function currentCuaMacPermissionStatus() {
  if (process.platform !== 'darwin') return undefined;
  try {
    const permissions = require('@nut-tree-fork/node-mac-permissions');
    const state = (kind) => (permissions.getAuthStatus(kind) === 'authorized' ? 'granted' : 'denied');
    return { accessibility: state('accessibility'), screenRecording: state('screen') };
  } catch {
    return undefined;
  }
}

function nextRecorderPermissionPrompt(status = currentProcessMacPermissions()) {
  if (process.platform !== 'darwin' || !status) return undefined;
  const accessibility = status.accessibility || 'unknown';
  if (accessibility !== 'authorized') {
    return {
      kind: 'accessibility',
      settingsPane: 'accessibility',
      status: accessibility,
      step: 1,
      title: 'Step 1: Grant Accessibility',
      message: `macOS reports Accessibility=${accessibility}. Cortex needs Accessibility before it can record clicks and keyboard shortcuts.`,
      detail: 'Open System Settings -> Privacy & Security -> Accessibility, enable Cortex, then quit and reopen Cortex. After reopening, try Action macro again and Cortex will check the next permission.',
    };
  }
  const inputMonitoring = status.inputMonitoring || 'unknown';
  if (inputMonitoring !== 'authorized') {
    return {
      kind: 'inputMonitoring',
      settingsPane: 'inputMonitoring',
      status: inputMonitoring,
      step: 2,
      title: 'Step 2: Grant Input Monitoring',
      message: `macOS reports Input Monitoring=${inputMonitoring}. Cortex needs Input Monitoring to receive keyboard and mouse events.`,
      detail: 'Open System Settings -> Privacy & Security -> Input Monitoring, enable Cortex, then quit and reopen Cortex. After reopening, start Action macro again.',
    };
  }
  return undefined;
}

function recorderPermissionWarning(status = currentProcessMacPermissions()) {
  const prompt = nextRecorderPermissionPrompt(status);
  return prompt ? `${prompt.title}. ${prompt.message} ${prompt.detail}` : '';
}

function createComputerControlBridge({
  preferredPort = 0,
  exactPort,
  scriptsDir = path.join(__dirname, '..', 'scripts'),
  recordingsDir = path.join(process.cwd(), 'recordings'),
  // A desktop-overlay controller, used only for screen-capture exclusion and
  // click arbitration. The legacy option name remains wire-compatible with
  // existing callers and reserved bridge actions.
  chatHudArbitration = null,
  // Pointer context host (electron/pointer-context-main.js). Optional: when
  // absent, /api/pointer-context answers 503. Always bearer-authenticated —
  // it captures a window of the user's screen.
  pointerContext = null,
  // Session manager for the authenticated cua-driver bridge (Stage C).
  // Optional: absent whenever the driver controller has not been created
  // (e.g. platform_unsupported), in which case /cua/* always returns 503.
  cuaDriverController = null,
  // Opens the macOS Accessibility / Screen Recording grant UI for Cortex's own
  // identity (electron/cua-driver-permissions.js). Injected because only the
  // Electron main process can call `shell` and the native TCC request.
  revealCuaPermission = null,
  // Minted fresh per bridge instance (per Electron launch) by default. The
  // Next child inherits it via env passthrough at spawn (electron/main.js),
  // so a provider process spawned before an Electron restart authenticates
  // against a token that no longer matches the (also-restarted) bridge --
  // by design; that provider's /cua/* calls fail closed until it is
  // respawned with the new token, same lifecycle as the port itself.
  // Callers may pass a pre-seeded token instead: electron/main.js does, so
  // that in `electron:dev` (where the Next child is a separate sibling
  // process started before Electron, not a forked child that inherits
  // `process.env` fresh) the token the MCP server was given up front by
  // `scripts/electron-dev.js` is the same one this bridge actually verifies.
  launchToken = crypto.randomBytes(32).toString('base64url'),
  // DeskDive host (electron/deskdive-host.js). Optional: absent, the
  // /deskdive/* routes answer 503. `deskDiveResumeToken` is a second secret that
  // only the user-intent path holds; the agent-facing MCP never receives it.
  deskDiveHost = null,
  deskDiveResumeToken = null,
  resolveDeskDiveBinary = () => ({ ok: false, problems: ['resolver_not_configured'] }),
} = {}) {
  if (exactPort !== undefined
    && (!Number.isInteger(exactPort) || exactPort < 1 || exactPort > 65535)) {
    throw new Error('Computer control bridge requires a valid exact port.');
  }
  let server = null;
  let url = null;
  let actionMacroUrl = null;
  let stopPromise = null;
  const sockets = new Set();
  const activeRequests = new Map();
  const macro = createActionMacroController({ scriptsDir, recordingsDir });
  const deskDiveHandler = deskDiveHost
    ? createDeskDiveRequestHandler({
      host: deskDiveHost,
      resolveBinary: resolveDeskDiveBinary,
      permissionStatus: currentCuaMacPermissionStatus,
      launchToken,
      resumeToken: deskDiveResumeToken,
      requireSessionKey: requireCuaSessionKey,
      readJsonBounded,
      writeJson,
      timingSafeEqualStrings: (a, b) => timingSafeEqualStrings(a, b),
      hostName: HOST,
    })
    : null;

  async function start() {
    if (url) return url;
    if (stopPromise) await stopPromise;
    const requestedPort = exactPort ?? (preferredPort === 0 ? 0 : await findAvailablePort(preferredPort));
    const nextServer = http.createServer((req, res) => {
      const socket = req.socket;
      activeRequests.set(socket, (activeRequests.get(socket) || 0) + 1);
      let requestSettled = false;
      const settleRequest = () => {
        if (requestSettled) return;
        requestSettled = true;
        const remaining = Math.max(0, (activeRequests.get(socket) || 1) - 1);
        activeRequests.set(socket, remaining);
        if (stopPromise && remaining === 0) socket.end();
      };
      res.once('finish', settleRequest);
      res.once('close', settleRequest);
      handleRequest(req, res).catch((err) => writeJson(res, 500, { error: err.message || String(err) }));
    });
    nextServer.on('connection', (socket) => {
      sockets.add(socket);
      activeRequests.set(socket, 0);
      socket.once('close', () => {
        sockets.delete(socket);
        activeRequests.delete(socket);
      });
    });
    await new Promise((resolve, reject) => {
      nextServer.once('error', reject);
      nextServer.listen(requestedPort, HOST, () => {
        nextServer.off('error', reject);
        resolve();
      });
    });
    server = nextServer;
    const port = nextServer.address().port;
    url = `http://${HOST}:${port}/api/computer-control`;
    actionMacroUrl = `http://${HOST}:${port}/api/action-macro`;
    return url;
  }

  /**
   * Resolves once the listening socket is actually closed, not merely once
   * close has been requested. Callers already `await` this; without the promise
   * the await was a no-op, so a bridge started right afterwards could probe the
   * old port, see it as free while the previous socket was still tearing down,
   * bind it, and then serve a reset connection. Windows surfaces that race as
   * an ECONNRESET where other platforms usually get away with it.
   */
  function stop() {
    if (stopPromise) return stopPromise;
    const closingServer = server;
    server = null;
    url = null;
    actionMacroUrl = null;
    macro.stopWorker();
    if (!closingServer) return Promise.resolve();

    stopPromise = new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(forceTimer);
        if (error) reject(error);
        else resolve();
      };
      const forceTimer = setTimeout(() => {
        for (const socket of sockets) socket.destroy();
      }, 5_000);
      forceTimer.unref?.();
      closingServer.close((error) => finish(error));
      // Keep active responses alive, but do not let an idle/raw keep-alive
      // client retain the Electron process after shutdown begins.
      for (const socket of sockets) {
        if ((activeRequests.get(socket) || 0) === 0) socket.end();
      }
    }).finally(() => {
      stopPromise = null;
    });
    return stopPromise;
  }

  async function handleRequest(req, res) {
    const requestUrl = new URL(req.url || '/', `http://${HOST}`);
    if (requestUrl.pathname.startsWith('/api/computer-control/deskdive/')) {
      if (!deskDiveHandler) return writeJson(res, 503, { error: 'DeskDive is not available.', code: 'deskdive_service_unavailable' });
      return deskDiveHandler(req, res, requestUrl.pathname);
    }
    if (requestUrl.pathname.startsWith('/api/computer-control/cua/')) {
      return handleCuaRequest(req, res, requestUrl.pathname);
    }
    if (requestUrl.pathname === '/api/pointer-context') {
      return handlePointerContextRequest(req, res);
    }
    if (requestUrl.pathname === '/api/action-macro') {
      if (req.method === 'GET') return writeJson(res, 200, macro.status());
      if (req.method !== 'POST') return writeJson(res, 405, { error: 'method not allowed' });
      const body = await readJson(req);
      try {
        if (body?.action === 'start') return writeJson(res, 200, await macro.start(body.name));
        if (body?.action === 'stop') return writeJson(res, 200, await macro.stop());
        if (body?.action === 'get') return writeJson(res, 200, macro.get(body.name));
        if (body?.action === 'rename') return writeJson(res, 200, macro.rename(body.name, body.newName));
        if (body?.action === 'delete') return writeJson(res, 200, macro.delete(body.name));
        return writeJson(res, 400, { error: 'action must be "start", "stop", "get", "rename", or "delete"' });
      } catch (err) {
        const status = macro.status();
        return writeJson(res, 500, {
          ...status,
          error: err.message || String(err),
        });
      }
    }
    if (req.method !== 'POST') return writeJson(res, 405, { error: 'method not allowed' });
    if (requestUrl.pathname !== '/api/computer-control') return writeJson(res, 404, { error: 'not found' });
    const body = await readJson(req);
    if (!body || typeof body.name !== 'string') return writeJson(res, 400, { error: 'name is required' });
    // Reserved bracket calls for the MCP server's own screenshot capture
    // (which runs outside this bridge, see scripts/computer-mcp/server.mjs),
    // not a real agent action: never macro-recorded, and safe to call even
    // when the HUD is unavailable.
    if (body.name === 'chat_hud_prepare_capture') {
      return writeJson(res, 200, chatHudArbitration ? await chatHudArbitration.prepareCapture() : { hidden: false });
    }
    if (body.name === 'chat_hud_restore_capture') {
      return writeJson(res, 200, chatHudArbitration ? await chatHudArbitration.restoreCapture() : { restored: false });
    }
    const startedAt = Date.now();
    const result = await executeAction(body.name, body.args || {}, { chatHudArbitration });
    macro.recordAction(body.name, body.args || {}, startedAt);
    writeJson(res, 200, result);
  }

  function timingSafeEqualStrings(a, b) {
    const left = Buffer.from(String(a || ''));
    const right = Buffer.from(String(b || ''));
    if (left.length !== right.length) {
      // Compare against a same-length buffer so this branch still takes
      // constant time relative to the (fixed-length) real token, rather than
      // short-circuiting on length and leaking timing.
      crypto.timingSafeEqual(left, left);
      return false;
    }
    return crypto.timingSafeEqual(left, right);
  }

  // Stage F: computer_use's `click`/`scroll` carry a point plus an explicit
  // (pid, windowId) target. When the target is present the point is
  // window-local screenshot pixels and CuaDriver delivers to that window, so
  // there is nothing to arbitrate against the HUD's screen bounds -- the HUD
  // is simply never a legal target. The arbitration below is therefore the
  // guard for an untargeted, screen-absolute point only. `validateCallRequest`
  // currently requires a target for every mutating action, so that branch is
  // reachable only if desktop-scope mutation is ever admitted; it is kept so
  // admitting it cannot silently skip the guard.
  async function callCuaDriverArbitrated(identity, body) {
    const options = {
      action: body.action,
      mode: body.mode,
      timeoutMs: body.timeoutMs,
      pid: body.pid,
      onScreenOnly: body.onScreenOnly,
      windowId: body.windowId,
      deliveryMode: body.deliveryMode,
      x: body.x,
      y: body.y,
      elementToken: body.elementToken,
      button: body.button,
      count: body.count,
      text: body.text,
      keyCombo: body.keyCombo,
      amount: body.amount,
      axis: body.axis,
      fromX: body.fromX,
      fromY: body.fromY,
      toX: body.toX,
      toY: body.toY,
      durationMs: body.durationMs,
      steps: body.steps,
    };
    // CUA window actions carry screenshot-local coordinates, unlike the
    // classic bridge's screen coordinates. They cannot be compared to HUD
    // screen bounds here; CuaDriver targets the identified external window.
    const point = !Number.isInteger(body.pid) && (body.action === 'click' || body.action === 'scroll')
      && typeof body.x === 'number' && typeof body.y === 'number'
      ? { x: body.x, y: body.y }
      : null;
    if (!point || !chatHudArbitration) return cuaDriverController.call(identity, options);
    const decision = await chatHudArbitration.beginClickArbitration(point);
    if (decision.action === 'fail') {
      // Never click blind, exactly like the classic tools: a point the HUD
      // covers that can't be moved clear must fail explicitly rather than
      // silently activating the HUD's own controls on the model's behalf.
      const error = new Error(`Chat HUD covers (${point.x}, ${point.y}) and could not be moved clear of it on this display.`);
      error.code = decision.reason || 'chat_hud_collision_unclearable';
      throw error;
    }
    if (decision.action !== 'moved') return cuaDriverController.call(identity, options);
    try {
      return await cuaDriverController.call(identity, options);
    } finally {
      await chatHudArbitration.endClickArbitration();
    }
  }

  // Fixed, authenticated paths for the cua-driver bridge (Stage C, doc §5.2
  // loopback auth retrofit). Required on /cua/*; the legacy generic path
  // below stays untokened this release (soft phase, doc §5.4) -- flipping it
  // to required is Stage H.
  async function handlePointerContextRequest(req, res) {
    if ((req.headers.host || '').split(':')[0] !== HOST) return writeJson(res, 403, { error: 'forbidden host' });
    if (req.method !== 'POST') return writeJson(res, 405, { error: 'method not allowed' });
    const authHeader = req.headers.authorization || '';
    const presented = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    if (!timingSafeEqualStrings(presented, launchToken)) return writeJson(res, 401, { error: 'unauthorized' });
    if (!pointerContext) {
      return writeJson(res, 503, { ok: false, code: 'pointer_context_unavailable', error: 'Pointer context is not available.' });
    }
    let body;
    try {
      body = await readJsonBounded(req, 4 * 1024);
    } catch (err) {
      return writeJson(res, err.code === 'request_too_large' ? 413 : 400, { error: err.message || 'invalid request body' });
    }
    const { status, payload } = await pointerContext.handleBridgeRequest(body);
    return writeJson(res, status, payload);
  }

  async function handleCuaRequest(req, res, pathname) {
    if ((req.headers.host || '').split(':')[0] !== HOST) return writeJson(res, 403, { error: 'forbidden host' });
    if (req.method !== 'POST') return writeJson(res, 405, { error: 'method not allowed' });
    const authHeader = req.headers.authorization || '';
    const presented = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    if (!timingSafeEqualStrings(presented, launchToken)) {
      return writeJson(res, 401, { error: 'unauthorized' });
    }
    if (!cuaDriverController) {
      return writeJson(res, 503, { error: 'The computer-use driver service is not available.', code: 'cua_service_unavailable' });
    }
    let body;
    try {
      body = await readJsonBounded(req, 64 * 1024);
    } catch (err) {
      return writeJson(res, err.code === 'request_too_large' ? 413 : 400, { error: err.message || 'invalid request body' });
    }
    if (!body || typeof body.sessionKey !== 'string') {
      return writeJson(res, 400, { error: 'sessionKey is required' });
    }
    let identity;
    try {
      identity = requireCuaSessionKey(body.sessionKey);
    } catch (err) {
      return writeJson(res, 401, { error: err.message || 'invalid session key', code: err.code });
    }
    try {
      if (pathname === '/api/computer-control/cua/status') {
        return writeJson(res, 200, await cuaDriverController.status());
      }
      if (pathname === '/api/computer-control/cua/release') {
        // Releases exactly the caller's own verified session -- identity was
        // derived only from the verified token above, never from body.identity.
        return writeJson(res, 200, await cuaDriverController.release(identity));
      }
      if (pathname === '/api/computer-control/cua/permission-status') {
        const status = currentCuaMacPermissionStatus();
        return status ? writeJson(res, 200, status) : writeJson(res, 200, { accessibility: 'unknown', screenRecording: 'unknown' });
      }
      if (pathname === '/api/computer-control/cua/reveal-permission') {
        // Closed enum, never a URL: the caller can only ask for the two grants
        // Cortex's embedded driver needs, and Electron decides what to open.
        if (body.target !== 'accessibility' && body.target !== 'screen-recording') {
          return writeJson(res, 400, { error: 'target must be accessibility or screen-recording', code: 'invalid_target' });
        }
        if (typeof revealCuaPermission !== 'function') {
          return writeJson(res, 503, { error: 'Opening permission settings is not available.', code: 'reveal_unavailable' });
        }
        return writeJson(res, 200, { opened: (await revealCuaPermission(body.target)) === true });
      }
      if (pathname === '/api/computer-control/cua/call') {
        const result = await callCuaDriverArbitrated(identity, body);
        return writeJson(res, 200, result);
      }
      return writeJson(res, 404, { error: 'not found' });
    } catch (err) {
      const status = err.code === 'not_installed' ? 409
        : err.code === 'cua_call_timeout' ? 504
          : err.code === 'cua_service_crash_loop' ? 503
            : err.code === 'mutation_disabled' ? 403
              : err.code === 'chat_hud_collision_unclearable' ? 409
                : 500;
      return writeJson(res, status, { error: err.message || String(err), code: err.code });
    }
  }

  return {
    start,
    stop,
    url: () => url,
    actionMacroUrl: () => actionMacroUrl,
    actionMacroStatus: () => macro.status(),
    actionMacroStop: () => macro.stop(),
    launchToken: () => launchToken,
  };
}

function createActionMacroController({ scriptsDir, recordingsDir }) {
  const stateFile = path.join(recordingsDir, '.recorder-state.json');
  const stopFile = path.join(recordingsDir, '.recorder-stop');
  const logFile = path.join(recordingsDir, '.recorder.log');
  const injectedFile = path.join(recordingsDir, '.recorder-injected.jsonl');
  const liveFile = path.join(recordingsDir, '.macro-live.json');
  const replayStateFile = path.join(recordingsDir, '.replay-state.json');
  const replayTerminalStaleMs = 5000;
  const recorderPath = path.join(scriptsDir, 'computer-mcp', 'recorder.mjs');
  let worker = null;

  function readState() {
    try {
      return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    } catch {
      return null;
    }
  }

  function readLiveStatus() {
    try {
      const live = JSON.parse(fs.readFileSync(liveFile, 'utf8'));
      if (!live || typeof live !== 'object') return null;
      if (live.mode !== 'recording' && live.mode !== 'replaying') return null;
      if (!live.action || typeof live.action.label !== 'string') return null;
      if (typeof live.updatedAt !== 'number' || Date.now() - live.updatedAt > 2000) return null;
      return live;
    } catch {
      return null;
    }
  }

  function readReplayState() {
    try {
      const state = JSON.parse(fs.readFileSync(replayStateFile, 'utf8'));
      if (state?.status !== 'replaying' && state?.endedAt) {
        const endedAt = Date.parse(state.endedAt);
        if (Number.isFinite(endedAt) && Date.now() - endedAt > replayTerminalStaleMs) return null;
      }
      return state;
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

  function replayAlive(state = readReplayState()) {
    return state?.status === 'replaying' && pidAlive(state.pid);
  }

  function listRecordings() {
    let entries = [];
    try {
      entries = fs.readdirSync(recordingsDir).filter((file) => file.endsWith('.json') && !file.startsWith('.'));
    } catch {
      return [];
    }
    return entries.map((entry) => {
      const fallbackName = entry.replace(/\.json$/, '');
      try {
        const data = JSON.parse(fs.readFileSync(path.join(recordingsDir, entry), 'utf8'));
        return {
          name: typeof data.name === 'string' && data.name ? data.name : fallbackName,
          createdAt: typeof data.createdAt === 'string' ? data.createdAt : undefined,
          durationMs: typeof data.durationMs === 'number' ? data.durationMs : undefined,
          stepCount: Array.isArray(data.steps) ? data.steps.length : 0,
          stopReason: typeof data.stopReason === 'string' ? data.stopReason : undefined,
        };
      } catch (err) {
        return { name: fallbackName, stepCount: 0, error: err.message || 'Could not read recording' };
      }
    }).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 25);
  }

  function resolveRecordingFile(name) {
    const requested = String(name || '').trim();
    const slug = slugify(requested);
    if (!slug) throw new Error('Recording name is required.');

    const direct = path.join(recordingsDir, `${slug}.json`);
    if (fs.existsSync(direct)) return { slug, file: direct };

    let entries = [];
    try {
      entries = fs.readdirSync(recordingsDir).filter((file) => file.endsWith('.json') && !file.startsWith('.'));
    } catch {}
    for (const entry of entries) {
      const file = path.join(recordingsDir, entry);
      const fallbackName = entry.replace(/\.json$/, '');
      try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        const dataName = typeof data.name === 'string' && data.name ? data.name : fallbackName;
        if (dataName === requested || slugify(dataName) === slug) {
          return { slug: fallbackName, file };
        }
      } catch {}
    }

    throw new Error(`No macro recording named "${slug}".`);
  }

  function get(name) {
    const { slug, file } = resolveRecordingFile(name);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(data.steps)) throw new Error(`Macro recording "${slug}" has no steps array.`);
    return {
      version: typeof data.version === 'number' ? data.version : undefined,
      name: typeof data.name === 'string' && data.name ? data.name : slug,
      createdAt: typeof data.createdAt === 'string' ? data.createdAt : undefined,
      endedAt: typeof data.endedAt === 'string' ? data.endedAt : undefined,
      durationMs: typeof data.durationMs === 'number' ? data.durationMs : undefined,
      platform: typeof data.platform === 'string' ? data.platform : undefined,
      stopReason: typeof data.stopReason === 'string' ? data.stopReason : undefined,
      meta: data.meta && typeof data.meta === 'object' && !Array.isArray(data.meta) ? data.meta : undefined,
      steps: data.steps,
    };
  }

  function deleteRecording(name) {
    const recording = get(name);
    const { file } = resolveRecordingFile(recording.name);
    fs.unlinkSync(file);
    const state = readState();
    if (state?.name === recording.name) {
      try { fs.unlinkSync(stateFile); } catch {}
    }
    return { deleted: recording.name, recordings: listRecordings() };
  }

  function renameRecording(name, newName) {
    const source = resolveRecordingFile(name);
    const nextSlug = slugify(newName);
    if (!nextSlug) throw new Error('New recording name is required.');
    const nextFile = path.join(recordingsDir, `${nextSlug}.json`);
    const sourceFile = path.resolve(source.file);
    const targetFile = path.resolve(nextFile);
    if (sourceFile !== targetFile && fs.existsSync(nextFile)) {
      throw new Error(`A macro recording named "${nextSlug}" already exists.`);
    }

    const data = JSON.parse(fs.readFileSync(source.file, 'utf8'));
    const previousName = typeof data.name === 'string' && data.name ? data.name : source.slug;
    data.name = nextSlug;
    fs.writeFileSync(source.file, JSON.stringify(data, null, 2));
    if (sourceFile !== targetFile) fs.renameSync(source.file, nextFile);

    const state = readState();
    if (state?.name === previousName || state?.name === source.slug) {
      try {
        fs.writeFileSync(stateFile, JSON.stringify({ ...state, name: nextSlug }, null, 2));
      } catch {}
    }

    return {
      renamed: previousName,
      recording: get(nextSlug),
      recordings: listRecordings(),
    };
  }

  function alive(state = readState()) {
    if (!state || state.status !== 'recording') return false;
    if (state.pid === process.pid) return !!worker;
    return pidAlive(state.pid);
  }

  function warningForEmpty(name) {
    const permissionDetail = recorderPermissionWarning();
    return `Macro${name ? ` "${name}"` : ''} saved with 0 steps, so there is nothing to replay. ` +
      (permissionDetail || 'No input events reached the Electron main recorder.');
  }

  function status() {
    const state = readState();
    const replay = readReplayState();
    const live = readLiveStatus();
    const recordings = listRecordings();
    const permissions = currentProcessMacPermissions();
    const permissionPrompt = nextRecorderPermissionPrompt(permissions);
    const permissionWarning = recorderPermissionWarning(permissions);
    const replaying = replayAlive(replay);
    const extras = {
      permissions,
      replaying,
      ...(permissionPrompt ? { permissionPrompt } : {}),
      ...(replay ? { replay } : {}),
      ...(live ? { live } : {}),
      ...(permissionWarning ? { warning: permissionWarning } : {}),
    };
    if (alive(state)) return { recording: true, name: state.name, startedAt: state.startedAt, recordings, ...extras };
    if (state?.status === 'done' && state.name) {
      const stepCount = state.stepCount ?? 0;
      return {
        recording: false,
        lastSaved: { name: state.name, stepCount, durationMs: state.durationMs ?? 0 },
        recordings,
        ...extras,
        ...(stepCount === 0 ? { warning: warningForEmpty(state.name) } : {}),
      };
    }
    if (state?.status === 'error') return { recording: false, recordings, error: state.error, ...extras };
    return { recording: false, recordings, ...extras };
  }

  async function start(name) {
    const permissionWarning = recorderPermissionWarning();
    if (permissionWarning) throw new Error(`Action macro recording is blocked. ${permissionWarning}`);
    if (alive()) throw new Error(`Already recording "${readState()?.name || 'unnamed'}" — stop it first.`);
    if (!fs.existsSync(recorderPath)) throw new Error(`recorder.mjs not found at ${recorderPath}`);
    fs.mkdirSync(recordingsDir, { recursive: true });
    for (const stale of [stopFile, stateFile, injectedFile, liveFile, replayStateFile]) {
      try { fs.unlinkSync(stale); } catch {}
    }

    const args = ['--dir', recordingsDir];
    if (name) args.push('--name', slugify(name));
    const log = fs.createWriteStream(logFile, { flags: 'w' });
    worker = new Worker(recorderPath, { argv: args, stdout: true, stderr: true });
    worker.stdout?.pipe(log, { end: false });
    worker.stderr?.pipe(log, { end: false });
    worker.once('exit', () => {
      worker = null;
      log.end();
    });
    worker.unref();

    const state = await waitForState(() => {
      const next = readState();
      return next && next.pid === process.pid && next.status !== undefined ? next : null;
    }, 3000);
    if (!state || state.status === 'error') {
      throw new Error(`Recorder failed to start: ${state?.error || logTail(logFile) || 'no recorder state appeared'}`);
    }
    return { recording: true, name: state.name, startedAt: state.startedAt };
  }

  async function stop() {
    let state = readState();
    if (!state) throw new Error('No macro recording found.');
    if (state.status === 'recording' && !alive(state)) throw new Error(`The recorder died before saving. ${logTail(logFile)}`.trim());
    if (state.status === 'recording') {
      fs.writeFileSync(stopFile, JSON.stringify({ ts: new Date().toISOString(), source: 'electron-main-action-macro' }));
      state = await waitForState(() => {
        const next = readState();
        return next && next.status !== 'recording' ? next : null;
      }, 7000);
      if (state?.status === 'recording' && alive(state)) {
        if (state.pid === process.pid && worker) {
          await worker.terminate().catch(() => undefined);
        } else {
          try {
            process.kill(state.pid, 'SIGTERM');
          } catch {}
        }
        state = await waitForState(() => {
          const next = readState();
          return next && next.status !== 'recording' ? next : null;
        }, 2000);
      }
    }
    if (!state || state.status !== 'done' || !state.name) {
      if (state?.status === 'recording' && !alive(state)) {
        throw new Error(`The recorder exited before saving. ${logTail(logFile)}`.trim());
      }
      throw new Error(`Recording did not finalize: ${state?.error || state?.status || 'unknown'}. ${logTail(logFile)}`.trim());
    }
    state = mergeInjectedSteps(state);
    const stepCount = state.stepCount ?? 0;
    return {
      recording: false,
      lastSaved: { name: state.name, stepCount, durationMs: state.durationMs ?? 0 },
      recordings: listRecordings(),
      ...(stepCount === 0 ? { warning: warningForEmpty(state.name) } : {}),
    };
  }

  function stopWorker() {
    if (worker) worker.terminate().catch(() => undefined);
    worker = null;
  }

  function recordAction(tool, args, ts) {
    if (!alive() || !REPLAYABLE_ACTIONS.has(tool)) return;
    try {
      fs.appendFileSync(injectedFile, JSON.stringify({ ts, tool, args }) + '\n');
    } catch {}
  }

  function mergeInjectedSteps(state) {
    let entries = [];
    try {
      entries = fs.readFileSync(injectedFile, 'utf8')
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => JSON.parse(line))
        .filter((entry) => REPLAYABLE_ACTIONS.has(entry.tool));
    } catch {
      return state;
    }
    if (entries.length === 0 || !state.file) return state;
    entries = entries.sort((a, b) => Number(a.ts) - Number(b.ts));
    let previous = Date.parse(state.startedAt || '') || Date.parse(new Date().toISOString());
    const steps = entries.map((entry) => {
      const ts = Number(entry.ts) || previous;
      const delayMs = Math.max(0, Math.min(30_000, ts - previous));
      previous = ts;
      return { delayMs, tool: entry.tool, args: entry.args || {} };
    });
    try {
      const recording = JSON.parse(fs.readFileSync(state.file, 'utf8'));
      recording.steps = steps;
      recording.meta = {
        ...(recording.meta || {}),
        injectedActionProxySteps: true,
        note: 'Steps were captured from Cortex action bridge calls while the desktop recorder was active.',
      };
      fs.writeFileSync(state.file, JSON.stringify(recording, null, 2));
      const nextState = { ...state, stepCount: steps.length };
      fs.writeFileSync(stateFile, JSON.stringify(nextState, null, 2));
      return nextState;
    } catch {
      return state;
    }
  }

  return { status, start, stop, get, rename: renameRecording, delete: deleteRecording, stopWorker, recordAction };
}

function requireNut() {
  try {
    return require('@nut-tree-fork/nut-js');
  } catch (firstError) {
    const candidates = [
      process.resourcesPath ? path.join(process.resourcesPath, 'standalone', 'node_modules', '@nut-tree-fork', 'nut-js') : null,
      path.join(__dirname, '..', 'node_modules', '@nut-tree-fork', 'nut-js'),
    ].filter(Boolean);
    for (const candidate of candidates) {
      try {
        return require(candidate);
      } catch {}
    }
    throw firstError;
  }
}

function configureNut() {
  const mod = requireNut();
  mod.mouse.config.autoDelayMs = 2;
  mod.keyboard.config.autoDelayMs = 2;
  return mod;
}

function buttonName(value) {
  const name = String(value || 'left').toLowerCase();
  if (name === 'left' || name === 'right' || name === 'middle') return name;
  throw new Error(`Unknown mouse button: "${value}"`);
}

function clickCount(value) {
  return Math.max(1, Math.min(5, Math.round(Number(value ?? 1) || 1)));
}

function delayMs(value, fallback, max = 10_000) {
  return Math.max(0, Math.min(max, Number(value ?? fallback) || 0));
}

function stepsCount(value) {
  return Math.max(2, Math.min(200, Math.round(Number(value ?? 20) || 20)));
}

function keyMaps(Key) {
  const modifiers = {
    cmd: Key.LeftCmd,
    command: Key.LeftCmd,
    meta: Key.LeftCmd,
    win: Key.LeftWin,
    windows: Key.LeftWin,
    super: Key.LeftSuper,
    ctrl: Key.LeftControl,
    control: Key.LeftControl,
    alt: Key.LeftAlt,
    option: Key.LeftAlt,
    shift: Key.LeftShift,
  };
  const keys = {
    enter: Key.Enter,
    return: Key.Enter,
    tab: Key.Tab,
    escape: Key.Escape,
    esc: Key.Escape,
    space: Key.Space,
    backspace: Key.Backspace,
    delete: Key.Delete,
    up: Key.Up,
    down: Key.Down,
    left: Key.Left,
    right: Key.Right,
    home: Key.Home,
    end: Key.End,
    pageup: Key.PageUp,
    pagedown: Key.PageDown,
    insert: Key.Insert,
    printscreen: Key.Print,
    print: Key.Print,
    menu: Key.Menu,
    '`': Key.Grave,
    '-': Key.Minus,
    '=': Key.Equal,
    '[': Key.LeftBracket,
    ']': Key.RightBracket,
    '\\': Key.Backslash,
    ';': Key.Semicolon,
    "'": Key.Quote,
    ',': Key.Comma,
    '.': Key.Period,
    '/': Key.Slash,
  };
  for (let i = 1; i <= 12; i += 1) keys[`f${i}`] = Key[`F${i}`];
  for (const letter of 'abcdefghijklmnopqrstuvwxyz') keys[letter] = Key[letter.toUpperCase()];
  for (let i = 0; i <= 9; i += 1) keys[String(i)] = Key[`Num${i}`];
  return { modifiers, keys };
}

function resolveKeyToken(Key, token) {
  const t = String(token).trim().toLowerCase();
  const { modifiers, keys } = keyMaps(Key);
  if (t in modifiers) return modifiers[t];
  if (t in keys) return keys[t];
  return null;
}

async function pressCombo(keyboard, Key, spec, textKeyboard) {
  const tokens = String(spec || '').split('+').map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) throw new Error('Empty key spec');
  if (tokens.length === 1 && resolveKeyToken(Key, tokens[0]) === null) {
    await textKeyboard.type(tokens[0]);
    return;
  }
  const { modifiers } = keyMaps(Key);
  const modifierKeys = [];
  const keyKeys = [];
  for (const token of tokens) {
    const key = resolveKeyToken(Key, token);
    if (key === null) throw new Error(`Unknown key token: "${token}"`);
    if (String(token).trim().toLowerCase() in modifiers) modifierKeys.push(key);
    else keyKeys.push(key);
  }
  if (keyKeys.length === 0) {
    await keyboard.pressKey(...modifierKeys);
    await sleep(90);
    await keyboard.releaseKey(...modifierKeys.reverse());
    return;
  }
  if (keyKeys.length > 1) throw new Error(`Key combo must contain one non-modifier key: "${spec}"`);
  if (modifierKeys.length > 0) await keyboard.pressKey(...modifierKeys);
  try {
    await keyboard.pressKey(keyKeys[0]);
    await keyboard.releaseKey(keyKeys[0]);
  } finally {
    if (modifierKeys.length > 0) await keyboard.releaseKey(...modifierKeys.reverse());
  }
}

async function openApplication(name) {
  const appName = String(name || '').trim();
  if (!appName) throw new Error('Application name is required');
  if (process.platform === 'darwin') {
    await execFileAsync('open', ['-a', appName]);
    return;
  }
  if (process.platform === 'win32') {
    await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Start-Process -FilePath '${appName.replace(/'/g, "''")}'`,
    ], { windowsHide: true });
    return;
  }
  await execFileAsync('xdg-open', [appName]);
}

// Screen-capture and input arbitration: absolute screen-coordinate actions
// must resolve against all Cortex overlays before they run.
// Keyboard-only and relative-to-current-cursor actions carry no coordinate
// and are correctly excluded.
const HUD_ARBITRATED_ACTIONS = new Set(['move_mouse', 'click', 'double_click', 'drag', 'scroll', 'mouse_down', 'mouse_up']);

function pointForHudArbitration(name, args) {
  if (name === 'drag') {
    // A drag with no explicit start point begins at the current cursor
    // position, which this bridge has no way to know ahead of time; the
    // caller-supplied start point is the only one worth arbitrating.
    if (typeof args.fromX === 'number' && typeof args.fromY === 'number') return { x: args.fromX, y: args.fromY };
    return null;
  }
  if (typeof args.x === 'number' && typeof args.y === 'number') return { x: args.x, y: args.y };
  return null;
}

async function executeAction(name, args, { chatHudArbitration } = {}) {
  const point = HUD_ARBITRATED_ACTIONS.has(name) ? pointForHudArbitration(name, args) : null;
  if (!point || !chatHudArbitration) return performAction(name, args);

  const decision = await chatHudArbitration.beginClickArbitration(point);
  if (decision.action === 'fail') {
    // Never click blind: a point an overlay covers that can't be moved clear
    // must fail the tool call explicitly rather than silently activating
    // the HUD's own controls (e.g. Stop) on the model's behalf.
    const error = new Error(`A Cortex desktop overlay covers (${point.x}, ${point.y}) and could not be moved clear on this display.`);
    error.code = decision.reason || 'desktop_overlay_collision_unclearable';
    throw error;
  }
  if (decision.action !== 'moved') return performAction(name, args);
  try {
    return await performAction(name, args);
  } finally {
    await chatHudArbitration.endClickArbitration();
  }
}

async function performAction(name, args) {
  if (name === 'wait') {
    const ms = delayMs(args.ms, 1000);
    await sleep(ms);
    return { content: [{ type: 'text', text: `Waited ${ms}ms` }] };
  }
  if (name === 'open_application') {
    await openApplication(args.name);
    return { content: [{ type: 'text', text: `Opened ${args.name}` }] };
  }

  const nut = configureNut();
  const { mouse, screen, Point, Button } = nut;
  // libnut keyToggle can segfault the Electron main thread for macOS IMEs.
  const { keyboard, Key } = process.platform === 'darwin' ? require('./mac-keyboard') : nut;
  const buttons = { left: Button.LEFT, right: Button.RIGHT, middle: Button.MIDDLE };

  switch (name) {
    case 'get_screen_size': {
      const [width, height] = await Promise.all([screen.width(), screen.height()]);
      return { content: [{ type: 'text', text: JSON.stringify({ width, height, platform: process.platform }) }] };
    }
    case 'get_cursor_position': {
      const pos = await mouse.getPosition();
      return { content: [{ type: 'text', text: JSON.stringify({ x: pos.x, y: pos.y }) }] };
    }
    case 'move_mouse':
      await mouse.setPosition(new Point(args.x, args.y));
      return { content: [{ type: 'text', text: `Moved to (${args.x}, ${args.y})` }] };
    case 'click': {
      if (typeof args.x === 'number' && typeof args.y === 'number') await mouse.setPosition(new Point(args.x, args.y));
      const button = buttonName(args.button);
      const count = clickCount(args.count);
      for (let i = 0; i < count; i += 1) {
        await mouse.click(buttons[button]);
        if (i < count - 1) await sleep(70);
      }
      return { content: [{ type: 'text', text: `Clicked ${button}${count > 1 ? ` x${count}` : ''}` }] };
    }
    case 'double_click':
      if (typeof args.x === 'number' && typeof args.y === 'number') await mouse.setPosition(new Point(args.x, args.y));
      await mouse.doubleClick(Button.LEFT);
      return { content: [{ type: 'text', text: 'Double-clicked' }] };
    case 'drag': {
      if ((typeof args.fromX === 'number') !== (typeof args.fromY === 'number')) {
        throw new Error('fromX and fromY must be provided together');
      }
      if (typeof args.fromX === 'number' && typeof args.fromY === 'number') await mouse.setPosition(new Point(args.fromX, args.fromY));
      const from = await mouse.getPosition();
      await mouse.pressButton(Button.LEFT);
      try {
        await sleep(120);
        const steps = stepsCount(args.steps);
        const duration = delayMs(args.durationMs, 500);
        for (let i = 1; i <= steps; i += 1) {
          await mouse.setPosition(new Point(
            Math.round(from.x + ((args.x - from.x) * i) / steps),
            Math.round(from.y + ((args.y - from.y) * i) / steps),
          ));
          await sleep(duration / steps);
        }
        await sleep(150);
      } finally {
        await mouse.releaseButton(Button.LEFT);
      }
      return { content: [{ type: 'text', text: `Dragged to (${args.x}, ${args.y})` }] };
    }
    case 'scroll': {
      if (typeof args.x === 'number' && typeof args.y === 'number') await mouse.setPosition(new Point(args.x, args.y));
      const amount = Math.abs(args.amount);
      if ((args.axis || 'vertical') === 'horizontal') {
        if (args.amount >= 0) await mouse.scrollRight(amount);
        else await mouse.scrollLeft(amount);
      } else if (args.amount >= 0) await mouse.scrollDown(amount);
      else await mouse.scrollUp(amount);
      return { content: [{ type: 'text', text: `Scrolled ${args.amount}` }] };
    }
    case 'type_text': {
      const text = String(args.text ?? '');
      const perCharDelay = delayMs(args.perCharDelayMs, 0, 2_000);
      if (perCharDelay > 0) {
        for (const ch of Array.from(text)) {
          await nut.keyboard.type(ch);
          await sleep(perCharDelay);
        }
      } else {
        await nut.keyboard.type(text);
      }
      return { content: [{ type: 'text', text: `Typed ${text.length} chars` }] };
    }
    case 'press_key':
      await pressCombo(keyboard, Key, args.key, nut.keyboard);
      return { content: [{ type: 'text', text: `Pressed ${args.key}` }] };
    case 'mouse_down': {
      const button = buttonName(args.button);
      if (typeof args.x === 'number' && typeof args.y === 'number') await mouse.setPosition(new Point(args.x, args.y));
      await mouse.pressButton(buttons[button]);
      return { content: [{ type: 'text', text: `Mouse ${button} down` }] };
    }
    case 'mouse_up': {
      const button = buttonName(args.button);
      if (typeof args.x === 'number' && typeof args.y === 'number') await mouse.setPosition(new Point(args.x, args.y));
      await mouse.releaseButton(buttons[button]);
      return { content: [{ type: 'text', text: `Mouse ${button} up` }] };
    }
    case 'hold_key': {
      const token = String(args.key || '').toLowerCase();
      const resolved = resolveKeyToken(Key, token);
      if (resolved === null) throw new Error(`Unknown key token for hold_key: "${args.key}"`);
      if (args.action === 'down') {
        await keyboard.pressKey(resolved);
        return { content: [{ type: 'text', text: `Held ${token}` }] };
      }
      if (args.action === 'up') {
        await keyboard.releaseKey(resolved);
        return { content: [{ type: 'text', text: `Released ${token}` }] };
      }
      throw new Error('hold_key action must be "down" or "up"');
    }
    default:
      throw new Error(`Unsupported computer-control action: ${name}`);
  }
}

function execFileAsync(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, options || {}, (err, stdout, stderr) => {
      if (err) return reject(err);
      resolve({ stdout, stderr });
    });
  });
}

async function waitForState(read, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = read();
    if (state) return state;
    if (Date.now() >= deadline) return null;
    await sleep(150);
  }
}

function logTail(file) {
  try {
    const text = fs.readFileSync(file, 'utf8').trim();
    return text ? text.slice(-500) : '';
  } catch {
    return '';
  }
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : null);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function readJsonBounded(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let bytes = 0;
    let oversized = false;
    // Keep draining past the limit (rather than destroying the socket
    // mid-request) so the client sees a clean 413 response instead of a
    // connection reset; the excess bytes are counted but never buffered.
    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) { oversized = true; return; }
      raw += chunk;
    });
    req.on('end', () => {
      if (oversized) {
        const err = new Error('request body too large');
        err.code = 'request_too_large';
        reject(err);
        return;
      }
      try {
        resolve(raw ? JSON.parse(raw) : null);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function writeJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function canListenOnPort(port) {
  return new Promise((resolve) => {
    const server = http.createServer()
      .once('error', () => resolve(false))
      .once('listening', () => {
        server.close(() => resolve(true));
      })
      .listen(port, HOST);
  });
}

async function findAvailablePort(startPort) {
  for (let port = startPort; port < startPort + 100; port += 1) {
    if (await canListenOnPort(port)) return port;
  }
  throw new Error(`No free local port found from ${startPort} to ${startPort + 99}`);
}

module.exports = { createComputerControlBridge, currentCuaMacPermissionStatus };
