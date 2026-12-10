import path from 'node:path';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,512}$/;
const MAX_RESPONSE_BYTES = 12 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 20_000;
const APPROVAL_TIMEOUT_MS = 55_000;

function connection(env = process.env) {
  const token = String(env.CORTEX_IOS_SIMULATOR_CAPABILITY || '');
  if (!TOKEN_PATTERN.test(token)) return null;
  try {
    const url = new URL(String(env.CORTEX_IOS_SIMULATOR_ORIGIN || ''));
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port
      || url.pathname !== '/' || url.search || url.hash || url.username || url.password) return null;
    return { origin: url.origin, token };
  } catch {
    return null;
  }
}

export const IOS_SIMULATOR_ENABLED = connection() !== null;

function buildConnection(env = process.env) {
  if (env.CORTEX_IOS_SIMULATOR_MUTATIONS !== '1') return null;
  const simulator = connection(env);
  if (!simulator) return null;
  const turnId = String(env.CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID || '');
  const workspaceRoot = String(env.CORTEX_BROWSER_DEVTOOLS_WORKSPACE_ROOT || '');
  if (!/^[A-Za-z0-9._:-]{1,512}$/.test(turnId) || !path.isAbsolute(workspaceRoot)) return null;
  try {
    const url = new URL(String(env.CORTEX_CAPABILITY_ORIGIN || ''));
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)
      || url.pathname !== '/' || url.search || url.hash || url.username || url.password) return null;
    return { origin: url.origin, turnId, workspaceRoot, token: simulator.token };
  } catch {
    return null;
  }
}

export const IOS_SIMULATOR_MUTATIONS_ENABLED = IOS_SIMULATOR_ENABLED && buildConnection() !== null;

const BASE_TOOLS = [
  {
    name: 'ios_simulator_status',
    description: 'Read the iOS Simulator device explicitly attached to this Cortex session. This never attaches, switches, boots, shuts down, or erases a device.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  },
  {
    name: 'ios_simulator_screenshot',
    description: 'Capture the current attached iOS Simulator screen as a JPEG. Use this before and after actions to verify visible state.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  },
  {
    name: 'ios_simulator_describe_ui',
    description: 'Read a bounded accessibility projection for the attached simulator. Values typed into controls are never returned. Use labels/frames to ground actions.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  },
  {
    name: 'ios_simulator_tap',
    description: 'Tap one logical point on the attached simulator. Coordinates must come from the current screenshot or accessibility projection.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { x: { type: 'number', minimum: 0, maximum: 4096 }, y: { type: 'number', minimum: 0, maximum: 4096 } },
      required: ['x', 'y'],
    },
  },
  {
    name: 'ios_simulator_swipe',
    description: 'Swipe between two logical points on the attached simulator. Re-read the screen after navigation or layout changes.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        startX: { type: 'number', minimum: 0, maximum: 4096 }, startY: { type: 'number', minimum: 0, maximum: 4096 },
        endX: { type: 'number', minimum: 0, maximum: 4096 }, endY: { type: 'number', minimum: 0, maximum: 4096 },
      },
      required: ['startX', 'startY', 'endX', 'endY'],
    },
  },
  {
    name: 'ios_simulator_type',
    description: 'Type bounded US-keyboard text into the currently focused simulator field. Text goes to the native helper through stdin and is not logged or placed in process argv.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { text: { type: 'string', minLength: 1, maxLength: 4000, pattern: '^[\\t\\n\\r -~]+$' } },
      required: ['text'],
    },
  },
  {
    name: 'ios_simulator_button',
    description: 'Press a fixed hardware control on the attached simulator.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { button: { type: 'string', enum: ['home', 'lock', 'side-button'] } },
      required: ['button'],
    },
  },
];

const BUILD_TOOLS = [
  {
    name: 'ios_simulator_build_and_run',
    description: 'After Cortex permission approval, start a cancellable Xcode build from this session workspace, install its single app product on the attached simulator, launch it, and verify the installed app container. Returns a job immediately; poll ios_simulator_build_status. Optional container and scheme values must come from a previous selection-required job error.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        container: { type: 'string', minLength: 1, maxLength: 512 },
        scheme: { type: 'string', minLength: 1, maxLength: 512 },
      },
    },
  },
  {
    name: 'ios_simulator_build_status',
    description: 'Read the current session-bound simulator build/install/launch job. Poll until succeeded, failed, or cancelled; Stop and turn completion cancel unfinished work.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  },
];

export const IOS_SIMULATOR_TOOLS = IOS_SIMULATOR_ENABLED
  ? [...BASE_TOOLS, ...(IOS_SIMULATOR_MUTATIONS_ENABLED ? BUILD_TOOLS : [])]
  : [];

export const IOS_SIMULATOR_TOOL_NAMES = new Set(IOS_SIMULATOR_TOOLS.map((tool) => tool.name));

function exactArgs(value, keys) {
  const args = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const actual = Object.keys(args).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new Error('Invalid iOS Simulator tool arguments.');
  }
  return args;
}

function coordinate(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 4096) throw new Error(`${label} is invalid.`);
  return value;
}

function optionalBuildArgs(value) {
  const args = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const keys = Object.keys(args);
  if (keys.some((key) => key !== 'container' && key !== 'scheme')) throw new Error('Invalid iOS Simulator build arguments.');
  for (const key of keys) {
    if (typeof args[key] !== 'string' || args[key].length < 1 || args[key].length > 512 || /[\0\r\n]/.test(args[key])) {
      throw new Error(`${key} is invalid.`);
    }
  }
  return args;
}

async function requestBuildApproval(fetchImpl = fetch) {
  const bridge = buildConnection();
  if (!bridge) throw new Error('iOS Simulator build/run is unavailable for this turn.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), APPROVAL_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${bridge.origin}/api/ios-simulator/build-approval`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        turnId: bridge.turnId,
        token: bridge.token,
        cwd: bridge.workspaceRoot,
      }),
      signal: controller.signal,
      redirect: 'error',
      cache: 'no-store',
    });
    const text = await response.text();
    if (Buffer.byteLength(text) > 64 * 1024) throw new Error('The Cortex approval response is too large.');
    let body;
    try { body = text ? JSON.parse(text) : {}; } catch { throw new Error('Cortex returned an invalid approval response.'); }
    if (!response.ok || !['allow', 'allow_always'].includes(body?.decision)) {
      throw new Error('The simulator build was not approved.');
    }
  } catch (error) {
    if (controller.signal.aborted) throw new Error('The simulator build approval timed out; nothing ran.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function actionRequest(action, args, fetchImpl = fetch) {
  const bridge = connection();
  if (!bridge) throw new Error('The iOS Simulator capability is unavailable for this turn.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${bridge.origin}/v1/action`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bridge.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, args }),
      signal: controller.signal,
      redirect: 'error',
      cache: 'no-store',
    });
    const declared = Number(response.headers.get('content-length') || 0);
    if (declared > MAX_RESPONSE_BYTES) throw new Error('The iOS Simulator response is too large.');
    const text = await response.text();
    if (Buffer.byteLength(text) > MAX_RESPONSE_BYTES) throw new Error('The iOS Simulator response is too large.');
    let body;
    try { body = text ? JSON.parse(text) : {}; } catch { throw new Error('The iOS Simulator returned invalid JSON.'); }
    if (!response.ok || body?.ok !== true) throw new Error(typeof body?.error === 'string' ? body.error : 'The iOS Simulator action failed.');
    return body.result;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('The iOS Simulator action timed out.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function textResult(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value };
}

export async function callIosSimulatorTool(name, input = {}, options = {}) {
  if (!IOS_SIMULATOR_TOOL_NAMES.has(name)) throw new Error(`Unknown iOS Simulator tool: ${name}`);
  const request = options.request ?? actionRequest;
  if (name === 'ios_simulator_status') return textResult(await request('status', exactArgs(input, [])));
  if (name === 'ios_simulator_screenshot') {
    const result = await request('screenshot', exactArgs(input, []));
    if (!result || result.mimeType !== 'image/jpeg' || typeof result.data !== 'string' || result.data.length > 16 * 1024 * 1024) {
      throw new Error('The iOS Simulator returned invalid screenshot data.');
    }
    return {
      content: [
        { type: 'text', text: JSON.stringify({ mimeType: result.mimeType, bytes: result.bytes }) },
        { type: 'image', data: result.data, mimeType: result.mimeType },
      ],
    };
  }
  if (name === 'ios_simulator_describe_ui') return textResult(await request('describe_ui', exactArgs(input, [])));
  if (name === 'ios_simulator_build_status') return textResult(await request('build_status', exactArgs(input, [])));
  if (name === 'ios_simulator_build_and_run') {
    const args = optionalBuildArgs(input);
    await (options.approve ?? requestBuildApproval)(options.fetch);
    return textResult(await request('build_start', args));
  }
  if (name === 'ios_simulator_tap') {
    const args = exactArgs(input, ['x', 'y']);
    return textResult(await request('tap', { x: coordinate(args.x, 'x'), y: coordinate(args.y, 'y') }));
  }
  if (name === 'ios_simulator_swipe') {
    const args = exactArgs(input, ['startX', 'startY', 'endX', 'endY']);
    return textResult(await request('swipe', {
      startX: coordinate(args.startX, 'startX'), startY: coordinate(args.startY, 'startY'),
      endX: coordinate(args.endX, 'endX'), endY: coordinate(args.endY, 'endY'),
    }));
  }
  if (name === 'ios_simulator_type') {
    const args = exactArgs(input, ['text']);
    if (typeof args.text !== 'string' || args.text.length < 1 || args.text.length > 4000 || /[^\x09\x0a\x0d\x20-\x7e]/.test(args.text)) {
      throw new Error('text must contain 1–4,000 supported US-keyboard characters.');
    }
    return textResult(await request('type', { text: args.text }));
  }
  const args = exactArgs(input, ['button']);
  if (!['home', 'lock', 'side-button'].includes(args.button)) throw new Error('button is invalid.');
  return textResult(await request('button', { button: args.button }));
}
