#!/usr/bin/env node
// Stage C integration verifier (plans/cortex-chat-hud/08-cua-driver-integration.md):
// exercises electron/cua-driver-service.mjs's real message handling, electron/
// cua-driver-main.js's real controller (crash-respawn, timeout, dispose),
// and electron/computer-control-main.js's real HTTP loopback bridge together,
// against a FAKE driver transport (no real cua-driver binary needed -- see
// scripts/verify-cua-driver-live.ts for the networked real-driver test).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createCuaDriverController } = require('../electron/cua-driver-main.js');
const { createComputerControlBridge } = require('../electron/computer-control-main.js');
const {
  CORTEX_AGENT_CURSOR_PROFILE,
  agentCursorSessionForKey,
  buildSanitizedDriverEnv,
  createCuaDriverService,
  mapCuaActionToDriverCall,
  targetFocusWasVerified,
} = await import('../electron/cua-driver-service.mjs');

const chromeAuxiliaryWindowPartial = {
  isError: true,
  structuredContent: {
    status: 'partial', request_accepted: true, process_activated: true,
    pid: 709, window_id: 337,
    exact_window_effect: { focused: true, target_visible_ordinary: true, verified: false },
    observed: {
      focused_window_id: 337, front_process_matches_target: true,
      frontmost_pid: 709, frontmost_ordinary_window_id: 9791,
    },
  },
};
const { mintCuaSessionKey } = await import('../lib/cua/mcp-authorization.ts');

process.env.CORTEX_CUA_MCP_SECRET = process.env.CORTEX_CUA_MCP_SECRET || crypto.randomBytes(32).toString('base64url');

let failures = 0;
function check(label, condition) {
  if (condition) console.log(`ok - ${label}`);
  else { failures += 1; console.error(`NOT OK - ${label}`); }
}

check('focus verification accepts Chrome only when exact AX focus and front-process evidence agree',
  targetFocusWasVerified(chromeAuxiliaryWindowPartial, 709, 337));
check('focus verification rejects a partial whose exact focused window does not match',
  !targetFocusWasVerified(chromeAuxiliaryWindowPartial, 709, 338));
check('focus verification rejects an unevidenced driver error',
  !targetFocusWasVerified({ isError: true, structuredContent: { status: 'partial' } }, 709, 337));

{
  const permissionProbe = mapCuaActionToDriverCall('permissions');
  check(
    'host-only permissions action calls CuaDriver check_permissions without prompting',
    permissionProbe.toolName === 'check_permissions'
      // The Windows driver's check_permissions declares no arguments, so
      // `prompt` is not sent there; everywhere else it must be explicitly
      // false, never absent, so no probe can open permission UI.
      && (process.platform === 'win32'
        ? permissionProbe.args.prompt === undefined
        : permissionProbe.args.prompt === false),
  );
}
async function checkRejects(label, fn, expectedCode) {
  try {
    await fn();
    failures += 1;
    console.error(`NOT OK - ${label} (did not throw)`);
  } catch (error) {
    if (expectedCode && error.code !== expectedCode) {
      failures += 1;
      console.error(`NOT OK - ${label} (threw ${error.code}, expected ${expectedCode})`);
    } else {
      console.log(`ok - ${label} (rejected: ${error.code})`);
    }
  }
}

// --- env sanitization: zero secrets reach the spawned driver ---
{
  const dirty = {
    PATH: '/usr/bin', HOME: '/home/user',
    ANTHROPIC_API_KEY: 'sk-secret', OPENAI_API_KEY: 'sk-secret',
    CORTEX_DATA_DIR: '/secret/path', ELECTRON_COMPUTER_CONTROL_TOKEN: 'tok',
    GITHUB_TOKEN: 'ghp_secret', CUSTOM_SECRET_KEY: 'x',
  };
  const clean = buildSanitizedDriverEnv(dirty);
  check('sanitized driver env keeps PATH/HOME', clean.PATH === '/usr/bin' && clean.HOME === '/home/user');
  check(
    'sanitized driver env drops every *_KEY/*_TOKEN/CORTEX_* credential',
    !Object.keys(clean).some((key) => /_KEY$|_TOKEN$|^CORTEX_/.test(key)),
  );
  check('sanitized driver env has no leftover unexpected keys', Object.keys(clean).length === 2);
}

// --- fake utility process + real service.mjs message handling, driven through the real controller ---
function makeFakeUtilityProcess({ onCall, crashOnce } = {}) {
  const emitter = new EventEmitter();
  let crashed = false;
  const service = createCuaDriverService({
    createTransport: async (key) => {
      let closed = false;
      return {
        callTool: async (name, args) => {
          if (onCall) onCall(key, name, args);
          return { content: [{ type: 'text', text: JSON.stringify({ ok: true, name }) }] };
        },
        close: async () => { closed = true; },
        _closed: () => closed,
      };
    },
  });
  const proc = {
    postMessage: async (message) => {
      if (crashOnce && !crashed) {
        crashed = true;
        setImmediate(() => emitter.emit('exit', 1));
        return;
      }
      const response = await service.handleMessage(message);
      setImmediate(() => emitter.emit('message', response));
    },
    on: (event, cb) => emitter.on(event, cb),
    kill: () => emitter.emit('exit', 0),
    _service: service,
  };
  return proc;
}

// Regression: the public adapter resolves element=N to an opaque token. That
// token must survive the utility-service envelope and reach the real driver
// call; layer-by-layer protocol tests previously passed while handleCall()
// silently dropped this field.
{
  let seen = null;
  const seenCalls = [];
  const service = createCuaDriverService({
    mutationEnabled: true,
    createTransport: async () => ({
      callTool: async (name, args) => {
        seen = { name, args };
        seenCalls.push(seen);
        return { content: [], structuredContent: {} };
      },
      close: async () => {},
    }),
  });
  const response = await service.handleMessage({
    type: 'call', requestId: 1, key: 'semantic-session', action: 'click',
    pid: 42, windowId: 7, elementToken: 's00000001:3',
  });
  check('semantic element token survives service validation and reaches the driver',
    response.ok === true && seen?.name === 'click'
      && seen?.args?.element_token === 's00000001:3'
      && seen?.args?.x === undefined && seen?.args?.y === undefined);
  const cursorSession = agentCursorSessionForKey('semantic-session');
  check('each driver session initializes one hidden, themed cursor before its first action',
    seenCalls[0]?.name === 'start_session'
      && seenCalls[0]?.args?.session === cursorSession
      && seenCalls[0]?.args?.cursor_theme?.theme_id === CORTEX_AGENT_CURSOR_PROFILE.themeId
      && seenCalls[1]?.name === 'set_agent_cursor_motion'
      && seenCalls[1]?.args?.glide_duration_ms === CORTEX_AGENT_CURSOR_PROFILE.glideDurationMs
      && seenCalls[1]?.args?.dwell_after_click_ms === CORTEX_AGENT_CURSOR_PROFILE.dwellAfterClickMs
      && seenCalls[1]?.args?.idle_hide_ms === CORTEX_AGENT_CURSOR_PROFILE.idleHideMs
      && seenCalls[2]?.name === 'set_agent_cursor_enabled'
      && seenCalls[2]?.args?.enabled === false);
  check('the exact target window is focused before the cursor appears and the action runs',
    seenCalls[3]?.name === 'bring_to_front'
      && seenCalls[3]?.args?.pid === 42
      && seenCalls[3]?.args?.window_id === 7
      && seenCalls[4]?.name === 'set_agent_cursor_enabled'
      && seenCalls[4]?.args?.enabled === true
      && seenCalls[5]?.name === 'click');
  check('semantic click carries the stable cursor session with foreground delivery',
    seen?.args?.session === cursorSession && seen?.args?.delivery_mode === 'foreground');
  await service.handleMessage({
    type: 'call', requestId: 2, key: 'semantic-session', action: 'type',
    pid: 42, windowId: 7, elementToken: 's00000001:4', text: 'targeted',
  });
  check('semantic type_text reaches the target element without a preceding click',
    seen?.name === 'type_text' && seen?.args?.element_token === 's00000001:4'
      && seen?.args?.text === 'targeted' && seen?.args?.session === cursorSession
      && seen?.args?.delivery_mode === 'foreground');
  await service.handleMessage({
    type: 'call', requestId: 3, key: 'semantic-session', action: 'scroll',
    pid: 42, windowId: 7, elementToken: 's00000001:4', amount: -3,
  });
  check('semantic scroll uses an element token instead of pixel coordinates',
    seen?.name === 'scroll' && seen?.args?.element_token === 's00000001:4'
      && seen?.args?.x === undefined && seen?.args?.direction === 'up'
      && seen?.args?.session === cursorSession && seen?.args?.delivery_mode === 'foreground');
  await service.handleMessage({
    type: 'call', requestId: 4, key: 'semantic-session', action: 'key',
    pid: 42, windowId: 7, elementToken: 's00000001:4', keyCombo: 'cmd+b',
  });
  check('semantic press_key focuses the target element',
    seen?.name === 'press_key' && seen?.args?.element_token === 's00000001:4'
      && seen?.args?.key === 'b' && seen?.args?.modifiers?.[0] === 'cmd'
      && seen?.args?.session === cursorSession && seen?.args?.delivery_mode === 'foreground');
  await service.handleMessage({
    type: 'call', requestId: 5, key: 'semantic-session', action: 'drag',
    pid: 42, windowId: 7, fromX: 10, fromY: 20, toX: 110, toY: 120, durationMs: 600, steps: 24,
  });
  check('native drag mapping preserves its complete window-local path',
    seen?.name === 'drag' && seen?.args?.from_x === 10 && seen?.args?.from_y === 20
      && seen?.args?.to_x === 110 && seen?.args?.to_y === 120
      && seen?.args?.duration_ms === 600 && seen?.args?.steps === 24
      && seen?.args?.session === cursorSession && seen?.args?.delivery_mode === 'foreground');
  for (const mode of ['ax', 'som', 'vision']) {
    const capture = await service.handleMessage({
      type: 'call', requestId: 6, key: 'semantic-session', action: 'capture', mode, pid: 42, windowId: 7,
    });
    check(`capture ${mode} requests actionable elements and limits image work`,
      capture.ok && seen.name === 'get_window_state' && seen.args.full_output === true
        && seen.args.session === cursorSession
        && (mode === 'ax' ? seen.args.include_screenshot === false && !seen.args.screenshot_out_file
          : seen.args.max_dimension === 1280 && !!seen.args.screenshot_out_file));
  }
  check('cursor identity is stable but does not expose the raw provider session key',
    cursorSession === agentCursorSessionForKey('semantic-session')
      && cursorSession !== agentCursorSessionForKey('other-session')
      && !cursorSession.includes('semantic-session'));
  check('Cortex leaves the synthetic cursor enabled across the live computer-use sequence',
    seenCalls.filter((call) => call.name === 'set_agent_cursor_enabled' && call.args?.enabled === false).length === 1
      && seenCalls.filter((call) => call.name === 'set_agent_cursor_enabled' && call.args?.enabled === true).length === 5
      && CORTEX_AGENT_CURSOR_PROFILE.idleHideMs === 15 * 60_000);
  const call = { type: 'call', key: 'semantic-session', pid: 42 };
  await service.handleMessage({ ...call, action: 'list_windows', onScreenOnly: true });
  check('window filters match the platform schema', seen.name === 'list_windows' &&
    (process.platform === 'darwin' ? seen.args.pid === 42 && seen.args.on_screen_only === true : !Object.keys(seen.args).length));
  for (const [amount, semantic] of [[-50, false], [17, false], [50, true]]) {
    const target = semantic ? { elementToken: 's00000001:4' } : { x: 8, y: 4 };
    await service.handleMessage({ ...call, action: 'scroll', windowId: 7, amount, ...target });
    const usePages = process.platform === 'darwin' && amount === -50;
    check('scroll preserves distance and direction for ' + amount,
      seen.name === 'scroll' && seen.args.by === (usePages ? 'page' : undefined)
      && seen.args.amount === (usePages ? 10 : Math.abs(amount))
      && seen.args.direction === (amount < 0 ? 'up' : 'down'));
  }
  await service.releaseAll();
  check('releasing a driver session removes its synthetic cursor', seen?.name === 'end_session' && seen?.args?.session === cursorSession);
}

// A failed focus verification must leave both the cursor and target untouched.
{
  const calls = [];
  const service = createCuaDriverService({
    mutationEnabled: true,
    createTransport: async () => ({
      callTool: async (name, args) => {
        calls.push({ name, args });
        if (name === 'bring_to_front') return { isError: true, content: [] };
        return { content: [], structuredContent: {} };
      },
      close: async () => {},
    }),
  });
  const response = await service.handleMessage({
    type: 'call', requestId: 1, key: 'focus-failure', action: 'click',
    pid: 42, windowId: 7, x: 10, y: 20,
  });
  check('a target-focus failure stops before showing the cursor or delivering input',
    response.ok === false
      && response.code === 'target_focus_failed'
      && calls.some((call) => call.name === 'bring_to_front')
      && !calls.some((call) => call.name === 'click')
      && !calls.some((call, index) => call.name === 'set_agent_cursor_enabled' && call.args?.enabled === true && index > 2));
  await service.releaseAll();
}

{
  let spawnCount = 0;
  const calls = [];
  const controller = createCuaDriverController({
    resolveInstall: () => ({ installed: true, driverExecutable: '/fake/driver' }),
    forkUtilityProcess: () => {
      spawnCount += 1;
      return makeFakeUtilityProcess({ onCall: (key, name) => calls.push({ key, name }) });
    },
  });
  const identityA = { provider: 'claude', slug: 'proj-a', sessionId: 'sess-a' };
  const identityB = { provider: 'codex', slug: 'proj-b', sessionId: 'sess-b' };

  const status0 = await controller.status();
  check('status before any call reports not running', status0.running === false);

  const r1 = await controller.call(identityA, { action: 'list_apps' });
  check('call maps action to a real driver tool (list_apps)', r1.driverTool === 'list_apps');

  const [r2, r3] = await Promise.all([
    controller.call(identityA, { action: 'list_windows' }),
    controller.call(identityA, { action: 'status' }),
  ]);
  check('concurrent calls for the same identity both succeed (serialized)', r2.driverTool === 'list_windows' && r3.driverTool === 'health_report');

  const r4 = await controller.call(identityB, { action: 'wait', timeoutMs: 5 });
  check('a distinct identity gets its own session', r4.action === 'wait');
  check('exactly one utility process was spawned for both identities', spawnCount === 1);

  const releaseA = await controller.release(identityA);
  check('release reports success', releaseA.released === true);
  const releaseAAgain = await controller.release(identityA);
  check('releasing an already-released session is a harmless no-op', releaseAAgain.released === false);

  await controller.dispose();
  await checkRejects('call after dispose is rejected', () => controller.call(identityA, { action: 'wait' }), 'controller_disposed');
}

// --- crash-respawn: utility process dies mid-lifecycle, controller recovers without throwing to the app ---
{
  let spawnCount = 0;
  const controller = createCuaDriverController({
    resolveInstall: () => ({ installed: true, driverExecutable: '/fake/driver' }),
    forkUtilityProcess: () => {
      spawnCount += 1;
      // First spawn crashes on its very first call; the respawned instance behaves normally.
      return makeFakeUtilityProcess({ crashOnce: spawnCount === 1 });
    },
  });
  const identity = { provider: 'local', slug: 'crash-test', sessionId: 'sess-1' };
  await checkRejects('a call against a process that crashes mid-call surfaces cua_service_crashed', () => controller.call(identity, { action: 'wait' }), 'cua_service_crashed');
  const recovered = await controller.call(identity, { action: 'wait', timeoutMs: 5 });
  check('a subsequent call respawns and succeeds', recovered.action === 'wait');
  check('exactly one respawn happened', spawnCount === 2);
  await controller.dispose();
}

// --- embedded-host lifecycle. The driver daemon is hosted by
// EmbeddedCuaDriverHost (@trycua/cua-driver), which owns readiness, restart
// detection and teardown. What Cortex still owns, and what is checked here, is:
// start exactly once per launch, hand the host's own MCP invocation to the
// utility process rather than reconstructing a CLI line, mint the bounded
// policy per start, and always destroy the native handle on disposal.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cua-daemon-'));
  const socketPath = path.join(tempRoot, 'run', 'cua-driver.sock');
  const hostCalls = [];
  let forkEnv = null;
  let destroyed = 0;
  try {
    const controller = createCuaDriverController({
      resolveInstall: () => ({ installed: true, driverExecutable: '/fake/driver' }),
      socketPath,
      driverRoot: tempRoot,
      hostBundleId: 'com.local.cortex',
      createEmbeddedHost: (options) => {
        hostCalls.push(options);
        return {
          start: async () => ({
            pid: 4321,
            generation: 'gen-1',
            driverVersion: '0.76.8',
            socketPath: options.socketPath,
            mcp: {
              command: '/fake/driver',
              args: ['mcp', '--embedded', '--socket', options.socketPath],
              environment: [{ name: 'CUA_DRIVER_EMBEDDED', value: '1' }],
            },
          }),
          stop: async () => { hostCalls.push({ stopped: true }); },
          uniffiDestroy: () => { destroyed += 1; },
        };
      },
      forkUtilityProcess: (modulePath, args, options) => {
        forkEnv = options.env;
        return makeFakeUtilityProcess();
      },
    });

    const response = await controller.call({ provider: 'claude', slug: 'daemon-test', sessionId: 'session' }, { action: 'list_windows' });
    check('the embedded host is started and the call reaches the driver', response.driverTool === 'list_windows' && hostCalls.length === 1);
    check('the host is given Cortex\'s own bundle id, so TCC attributes to the app', hostCalls[0].hostBundleId === 'com.local.cortex');
    check('no session policy config means standard mode, not bounded', hostCalls[0].bounded === false && hostCalls[0].sessionPolicyPath === undefined);

    const mcp = JSON.parse(forkEnv.CUA_DRIVER_MCP_CONNECTION);
    check('the host\'s own MCP invocation is handed to the utility process', mcp.command === '/fake/driver' && mcp.args.includes('--socket'));

    // A second call must reuse the running daemon rather than starting another.
    await controller.call({ provider: 'claude', slug: 'daemon-test', sessionId: 'session' }, { action: 'list_apps' });
    check('the daemon is started once per launch, not per call', hostCalls.length === 1);

    await controller.dispose();
    check('the embedded host is stopped and its native handle destroyed on disposal',
      hostCalls.some((entry) => entry.stopped) && destroyed === 1);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

// --- bounded mode: a session-policy config switches the host into bounded
// mode and mints the policy file the daemon is started against.
{
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cua-bounded-'));
  try {
    fs.writeFileSync(path.join(tempRoot, 'session-policy.json'), JSON.stringify({ apps: [{ bundleId: 'com.apple.finder' }] }));
    let started = null;
    const controller = createCuaDriverController({
      resolveInstall: () => ({ installed: true, driverExecutable: '/fake/driver' }),
      socketPath: path.join(tempRoot, 'run', 'cua-driver.sock'),
      driverRoot: tempRoot,
      hostBundleId: 'com.local.cortex',
      resolvePids: () => [4242],
      createEmbeddedHost: (options) => {
        started = options;
        return {
          start: async () => ({ pid: 1, generation: 'g', mcp: { command: '/fake/driver', args: ['mcp'], environment: [] } }),
          stop: async () => {},
          uniffiDestroy: () => {},
        };
      },
      forkUtilityProcess: () => makeFakeUtilityProcess(),
    });
    await controller.call({ provider: 'claude', slug: 'bounded', sessionId: 'session' }, { action: 'list_windows' });
    check('a session-policy config starts the daemon in bounded mode', started.bounded === true && typeof started.sessionPolicyPath === 'string');
    const policy = fs.readFileSync(started.sessionPolicyPath, 'utf8');
    check('the minted policy scopes the driver to the resolved live pids', /applications: \[4242\]/.test(policy) && /mode: bounded/.test(policy));
    await controller.dispose();
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

// --- authenticated HTTP loopback bridge, end to end ---
{
  const calls = [];
  const fakeController = {
    status: async () => ({ running: true, sessions: 1 }),
    call: async (identity, opts) => { calls.push({ identity, opts }); return { action: opts.action, ok: true }; },
    release: async (identity) => { calls.push({ identity, released: true }); return { released: true }; },
  };
  const bridge = createComputerControlBridge({ preferredPort: 0, cuaDriverController: fakeController });
  const url = await bridge.start();
  const base = url.replace('/api/computer-control', '');
  const token = bridge.launchToken();
  const sessionKey = mintCuaSessionKey({ provider: 'claude', slug: 'http-test', sessionId: 'sess-http' });

  async function post(path, body, headers) {
    const res = await fetch(base + path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });
    return { status: res.status, body: await res.json() };
  }

  const noAuth = await post('/api/computer-control/cua/status', { sessionKey });
  check('missing bearer is rejected', noAuth.status === 401);
  const wrongAuth = await post('/api/computer-control/cua/status', { sessionKey }, { authorization: 'Bearer wrong' });
  check('wrong bearer is rejected', wrongAuth.status === 401);
  const okStatus = await post('/api/computer-control/cua/status', { sessionKey }, { authorization: `Bearer ${token}` });
  check('correct bearer + valid session key succeeds', okStatus.status === 200 && okStatus.body.running === true);
  const metaSessionKey = mintCuaSessionKey({ provider: 'meta', slug: 'meta-http-test', sessionId: 'meta-sess-http' });
  const metaStatus = await post('/api/computer-control/cua/status', { sessionKey: metaSessionKey }, { authorization: `Bearer ${token}` });
  check('Meta Muse session keys are accepted by the authenticated CUA bridge', metaStatus.status === 200 && metaStatus.body.running === true);
  const forgedKey = `${sessionKey.slice(0, -4)}AAAA`;
  const badKey = await post('/api/computer-control/cua/status', { sessionKey: forgedKey }, { authorization: `Bearer ${token}` });
  check('forged session key is rejected even with a correct bearer', badKey.status === 401);

  const spoofed = await post(
    '/api/computer-control/cua/call',
    { sessionKey, action: 'list_windows', identity: { provider: 'codex', slug: 'attacker', sessionId: 'x' } },
    { authorization: `Bearer ${token}` },
  );
  check('call succeeds', spoofed.status === 200);
  check('attacker-supplied body identity is ignored; only the verified token identity reaches the controller', calls[0].identity.slug === 'http-test');

  const big = await post('/api/computer-control/cua/call', { sessionKey, action: 'wait', filler: 'x'.repeat(70 * 1024) }, { authorization: `Bearer ${token}` });
  check('oversized request body is rejected with 413', big.status === 413);

  const legacy = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'wait', args: { ms: 1 } }) });
  check('legacy generic path still works untokened (soft phase)', legacy.status === 200);

  const noController = createComputerControlBridge({ preferredPort: 0 });
  const url2 = await noController.start();
  const res2 = await fetch(url2.replace('/api/computer-control', '') + '/api/computer-control/cua/status', {
    method: 'POST',
    headers: { authorization: `Bearer ${noController.launchToken()}`, 'content-type': 'application/json' },
    body: JSON.stringify({ sessionKey }),
  });
  const body2 = await res2.json();
  check('no controller wired -> 503 cua_service_unavailable, never a silent fallback', res2.status === 503 && body2.code === 'cua_service_unavailable');
  await noController.stop();
  await bridge.stop();
}

// --- Stage F: targeted mutation args reach the controller. CUA coordinates
// are window-local capture pixels, so they must never be compared against HUD
// screen bounds by the Electron bridge.
{
  const calls = [];
  const fakeController = {
    status: async () => ({ running: true, sessions: 1 }),
    call: async (identity, opts) => { calls.push(opts); return { action: opts.action, ok: true }; },
    release: async () => ({ released: true }),
  };
  const arbitrationCalls = [];
  const fakeArbitration = {
    decision: { action: 'pass' },
    async beginClickArbitration(point) { arbitrationCalls.push(point); return this.decision; },
    async endClickArbitration() { arbitrationCalls.push('end'); },
  };
  const bridge = createComputerControlBridge({ preferredPort: 0, cuaDriverController: fakeController, chatHudArbitration: fakeArbitration });
  const url = await bridge.start();
  const base = url.replace('/api/computer-control', '');
  const token = bridge.launchToken();
  const sessionKey = mintCuaSessionKey({ provider: 'claude', slug: 'stage-f-test', sessionId: 'sess-f' });

  async function post(path, body) {
    const res = await fetch(base + path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    });
    return { status: res.status, body: await res.json() };
  }

  const target = { pid: 99, windowId: 77 };
  const click = await post('/api/computer-control/cua/call', { sessionKey, action: 'click', ...target, x: 10, y: 20, button: 'right', count: 2 });
  check('click args (x/y/button/count) reach the controller', click.status === 200
    && calls[0].x === 10 && calls[0].y === 20 && calls[0].button === 'right' && calls[0].count === 2);
  check('targeted window click is not incorrectly arbitrated as a HUD screen point', arbitrationCalls.length === 0);

  arbitrationCalls.length = 0;
  const scroll = await post('/api/computer-control/cua/call', { sessionKey, action: 'scroll', ...target, x: 5, y: 6, amount: -3, axis: 'horizontal' });
  check('scroll args (x/y/amount/axis) reach the controller', scroll.status === 200
    && calls[1].x === 5 && calls[1].y === 6 && calls[1].amount === -3 && calls[1].axis === 'horizontal');
  check('targeted window scroll is not incorrectly arbitrated as a HUD screen point', arbitrationCalls.length === 0);

  arbitrationCalls.length = 0;
  const typeCall = await post('/api/computer-control/cua/call', { sessionKey, action: 'type', ...target, elementToken: 's00000001:4', text: 'hello' });
  check('type args (element token/text) reach the controller', typeCall.status === 200 && calls[2].text === 'hello' && calls[2].elementToken === 's00000001:4');
  check('type carries no coordinate and is never arbitrated', arbitrationCalls.length === 0);

  const keyCall = await post('/api/computer-control/cua/call', { sessionKey, action: 'key', ...target, keyCombo: 'cmd+s' });
  check('key args (keyCombo) reach the controller', keyCall.status === 200 && calls[3].keyCombo === 'cmd+s');
  check('key carries no coordinate and is never arbitrated', arbitrationCalls.length === 0);

  const dragCall = await post('/api/computer-control/cua/call', {
    sessionKey, action: 'drag', ...target, fromX: 10, fromY: 20, toX: 110, toY: 120, durationMs: 600, steps: 24,
  });
  check('drag args reach the controller', dragCall.status === 200
    && calls[4].fromX === 10 && calls[4].fromY === 20 && calls[4].toX === 110 && calls[4].toY === 120
    && calls[4].durationMs === 600 && calls[4].steps === 24);

  // Window-local CUA points cannot collide with the HUD coordinate space.
  arbitrationCalls.length = 0;
  fakeArbitration.decision = { action: 'moved' };
  const movedClick = await post('/api/computer-control/cua/call', { sessionKey, action: 'click', ...target, x: 1, y: 1 });
  check('a targeted click succeeds without a mismatched HUD move', movedClick.status === 200 && arbitrationCalls.length === 0);

  // An unrelated HUD collision decision must not block a driver-targeted call.
  fakeArbitration.decision = { action: 'fail', reason: 'chat_hud_collision_unclearable' };
  const blockedClick = await post('/api/computer-control/cua/call', { sessionKey, action: 'click', ...target, x: 1, y: 1 });
  check('an unrelated HUD collision decision does not block a driver-targeted click', blockedClick.status === 200);

  const axClick = await post('/api/computer-control/cua/call', { sessionKey, action: 'click', ...target, elementToken: 's00000001:2' });
  check('an AX element-token click reaches the controller without pixel coordinates', axClick.status === 200
    && calls.at(-1).elementToken === 's00000001:2' && calls.at(-1).x === undefined && calls.at(-1).y === undefined);

  await bridge.stop();
}

console.log('');
if (failures > 0) {
  console.error(`${failures} check(s) failed.`);
  process.exitCode = 1;
} else {
  console.log('All cua-driver Stage C service checks passed.');
}
