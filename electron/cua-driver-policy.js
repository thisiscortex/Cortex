// Bounded-mode session policy for the managed cua-driver daemon.
//
// cua-driver has three authorization modes (`serve --permission-mode`):
// `standard` (default) lets an authorized client drive input against every
// application on the desktop; `bounded` refuses every tool and every target
// that an immutable session policy does not name; `unrestricted` disables
// approvals entirely and is never used here.
//
// Cortex defaults to `standard`, because the computer_use feature is
// general-purpose -- the user points it at whatever window they are asking
// about, and a bounded policy cannot enumerate that ahead of time (see the
// `applications` note below: the driver scopes desktop resources by concrete
// pid, not by bundle id). Bounded mode is therefore opt-in: drop a
// `session-policy.json` in the driver state root and the daemon comes up
// bounded, refusing anything outside it at the driver itself rather than
// relying only on Cortex-side arbitration.
//
// Schema below was derived against a real installed cua-driver-rs v0.19.3 by
// feeding it deliberately-wrong fields and reading its parser errors; it is
// re-asserted by electron/cua-driver-policy.test.js and exercised live by
// scripts/verify-cua-driver-tools.mjs.

'use strict';

const fs = require('node:fs');
const path = require('node:path');

/** `version: 2` is required for the `apps` identity resources used below;
 * version 1 has neither application identities nor directory roots. */
const SESSION_POLICY_VERSION = 2;

const CONFIG_FILE_NAME = 'session-policy.json';
const RENDERED_FILE_NAME = 'session-policy.yaml';
const MAX_CONFIG_BYTES = 64 * 1024;

/**
 * Exactly the driver tools electron/cua-driver-service.mjs's
 * mapCuaActionToDriverCall can ever reach. Naming them explicitly is the part
 * of bounded mode that pays off even with a permissive resource scope: it puts
 * the driver's browser_*, clipboard_*, page, kill_app, set_config, recording
 * and session tools out of reach of a compromised or confused MCP child,
 * at the driver, regardless of what that child asks for.
 */
const CORTEX_DRIVER_TOOLS = Object.freeze([
  'health_report',
  'check_permissions',
  'list_apps',
  'list_windows',
  'get_window_state',
  'get_desktop_state',
  'bring_to_front',
  'click',
  'type_text',
  'press_key',
  'hotkey',
  'scroll',
  'drag',
]);

/**
 * `get_desktop_state` is a full-display vision capture: it sees every window
 * on screen, including ones the policy's app list deliberately excludes. It is
 * therefore out of scope unless the config opts in.
 *
 * This is the tool-level lever, and it is the *only* one available: verified
 * against a real driver, `resources.desktop.display: false` refuses
 * `list_windows` too, which would leave the model with no way to obtain the
 * pid/windowId every other action requires. So `display` stays true and the
 * desktop-capture decision is made here instead.
 */
const DESKTOP_CAPTURE_TOOL = 'get_desktop_state';

// The driver parses these as durations and rejects a bare number.
const DEFAULT_EXPIRES_AFTER = '8h';
const DEFAULT_IDLE_TIMEOUT = '30m';

const BUNDLE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]{0,127}$/;

class CuaDriverPolicyError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'CuaDriverPolicyError';
    this.code = code;
  }
}

function policyError(message, code) {
  throw new CuaDriverPolicyError(message, code);
}

function quoteYamlScalar(value) {
  // Single-quoted YAML with doubled quotes: the only escape that exists in
  // that style, so no input can break out of the scalar.
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * Renders the immutable YAML session policy the daemon is started with.
 *
 * `apps[].bundle_id`/`executable` scope *application identity* (which app may
 * be launched or terminated); `desktop.applications` scopes *window
 * observation and input* and takes concrete pids, not identities -- that
 * asymmetry is the driver's, and it is why the caller must resolve live pids
 * at daemon-spawn time and why adding an app needs a daemon restart.
 *
 * @param {object} config
 * @param {Array<{bundleId?: string, executable?: string, pids?: number[]}>} config.apps
 * @param {string[]} [config.tools] defaults to CORTEX_DRIVER_TOOLS
 * @param {boolean} [config.allowDesktopCapture] whether full-display vision capture is in scope
 * @param {string} [config.expiresAfter]
 * @param {string} [config.idleTimeout]
 */
function renderSessionPolicy(config) {
  const apps = Array.isArray(config?.apps) ? config.apps : [];
  if (apps.length === 0) {
    policyError('A bounded cua-driver session policy must name at least one application.', 'policy_no_apps');
  }
  const defaultTools = config?.allowDesktopCapture === true
    ? CORTEX_DRIVER_TOOLS
    : CORTEX_DRIVER_TOOLS.filter((tool) => tool !== DESKTOP_CAPTURE_TOOL);
  const tools = Array.isArray(config?.tools) && config.tools.length > 0 ? config.tools : defaultTools;
  const unknownTools = tools.filter((tool) => !CORTEX_DRIVER_TOOLS.includes(tool));
  if (unknownTools.length > 0) {
    // A tool Cortex never calls cannot be needed, and allowing one would widen
    // the driver's surface past what the computer_use vocabulary can express.
    policyError(`The session policy names tools Cortex never calls: ${unknownTools.join(', ')}.`, 'policy_unknown_tool');
  }

  const pids = [];
  const appLines = [];
  for (const app of apps) {
    const hasBundleId = typeof app?.bundleId === 'string' && app.bundleId.length > 0;
    const hasExecutable = typeof app?.executable === 'string' && app.executable.length > 0;
    if (hasBundleId === hasExecutable) {
      policyError('Each session-policy application must declare exactly one of bundleId or executable.', 'policy_app_identity');
    }
    if (hasBundleId && !BUNDLE_ID_PATTERN.test(app.bundleId)) {
      policyError('A session-policy bundleId is not a valid bundle identifier.', 'policy_app_identity');
    }
    if (hasExecutable && !path.isAbsolute(app.executable)) {
      // The driver requires canonical absolute executable identities and
      // rejects the policy outright otherwise; fail here with a clear message.
      policyError('A session-policy executable must be an absolute path.', 'policy_app_identity');
    }
    appLines.push(`    - ${hasBundleId ? 'bundle_id' : 'executable'}: ${quoteYamlScalar(hasBundleId ? app.bundleId : app.executable)}`);
    appLines.push('      windows: all');
    for (const pid of Array.isArray(app?.pids) ? app.pids : []) {
      if (!Number.isInteger(pid) || pid < 1) policyError('A session-policy pid is invalid.', 'policy_app_pid');
      if (!pids.includes(pid)) pids.push(pid);
    }
  }

  const lines = [
    '# Generated by Cortex. Edit session-policy.json instead; this file is',
    '# rewritten from it every time the cua-driver daemon starts.',
    `version: ${SESSION_POLICY_VERSION}`,
    'mode: bounded',
    `expires_after: ${quoteYamlScalar(config?.expiresAfter || DEFAULT_EXPIRES_AFTER)}`,
    `idle_timeout: ${quoteYamlScalar(config?.idleTimeout || DEFAULT_IDLE_TIMEOUT)}`,
    'resources:',
    '  apps:',
    ...appLines,
    '  desktop:',
    `    applications: [${pids.join(', ')}]`,
    // Always true -- see DESKTOP_CAPTURE_TOOL: this resource gates window
    // *enumeration*, not just screen capture, and false breaks list_windows.
    '    display: true',
    'allow:',
    '  tools:',
    ...tools.map((tool) => `    - ${tool}`),
  ];
  return `${lines.join('\n')}\n`;
}

function readPolicyConfig(driverRoot) {
  const configPath = path.join(driverRoot, CONFIG_FILE_NAME);
  let stat;
  try {
    stat = fs.lstatSync(configPath);
  } catch {
    return null; // No config: standard mode, the documented default.
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_CONFIG_BYTES) {
    policyError('The cua-driver session policy config is not a readable regular file.', 'policy_config_unreadable');
  }
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch {
    policyError('The cua-driver session policy config is not valid JSON.', 'policy_config_invalid');
  }
  return null;
}

/**
 * Writes the bounded-mode session policy and returns where it lives, or null
 * when no config exists (the standard-mode default). Called at every daemon
 * start, not once at controller creation, so `resolvePids` sees the pids that
 * are live *now* -- a policy minted against a stale pid would silently scope
 * the driver to a process that no longer exists.
 *
 * @param {object} options
 * @param {string} options.driverRoot Cortex's cua-driver state root.
 * @param {(app: {bundleId?: string, executable?: string}) => number[]} options.resolvePids
 * @param {(entry: string, extra?: object) => void} [options.log]
 * @returns {{ policyPath: string, apps: number } | null}
 */
function resolveSessionPolicy({ driverRoot, resolvePids, log = () => {} }) {
  const config = readPolicyConfig(driverRoot);
  if (!config) return null;

  const apps = (Array.isArray(config.apps) ? config.apps : []).map((app) => ({
    ...app,
    pids: resolvePids({ bundleId: app?.bundleId, executable: app?.executable }),
  }));
  const yaml = renderSessionPolicy({ ...config, apps });

  const policyPath = path.join(driverRoot, RENDERED_FILE_NAME);
  fs.mkdirSync(driverRoot, { recursive: true });
  fs.writeFileSync(policyPath, yaml, { mode: 0o600 });
  log('cua-driver bounded session policy written', { policyPath, apps: apps.length });

  return { policyPath, apps: apps.length };
}

module.exports = {
  CORTEX_DRIVER_TOOLS,
  CONFIG_FILE_NAME,
  RENDERED_FILE_NAME,
  SESSION_POLICY_VERSION,
  CuaDriverPolicyError,
  renderSessionPolicy,
  readPolicyConfig,
  resolveSessionPolicy,
};
