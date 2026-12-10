const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,512}$/;
const MAX_RESPONSE_BYTES = 12 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 20_000;

function connection(env = process.env) {
  const token = String(env.CORTEX_ANDROID_EMULATOR_CAPABILITY || '');
  if (!TOKEN_PATTERN.test(token)) return null;
  try {
    const url = new URL(String(env.CORTEX_ANDROID_EMULATOR_ORIGIN || ''));
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port
      || url.pathname !== '/' || url.search || url.hash || url.username || url.password) return null;
    return { origin: url.origin, token };
  } catch { return null; }
}

export const ANDROID_EMULATOR_ENABLED = connection() !== null;

function buildConnection(env = process.env) {
  const emulator = connection(env);
  if (!emulator || env.CORTEX_ANDROID_EMULATOR_MUTATIONS !== '1') return null;
  const turnId = String(env.CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID || '');
  const workspaceRoot = String(env.CORTEX_BROWSER_DEVTOOLS_WORKSPACE_ROOT || '');
  if (!/^[A-Za-z0-9._:-]{1,512}$/.test(turnId) || !path.isAbsolute(workspaceRoot)) return null;
  try {
    const url = new URL(String(env.CORTEX_CAPABILITY_ORIGIN || ''));
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/' || url.search || url.hash) return null;
    return { origin: url.origin, turnId, workspaceRoot, token: emulator.token };
  } catch { return null; }
}
export const ANDROID_EMULATOR_MUTATIONS_ENABLED = ANDROID_EMULATOR_ENABLED && buildConnection() !== null;

const BASE_TOOLS = [
  tool('android_emulator_status', 'Read the Android AVD explicitly attached to this Cortex session.', {}, true),
  tool('android_emulator_screenshot', 'Capture the attached Android emulator screen as a bounded PNG image.', {}, true),
  tool('android_emulator_describe_ui', 'Read a bounded UIAutomator projection without text or input values.', {}, true),
  tool('android_emulator_tap', 'Tap one point grounded in the current screenshot or UI projection.', {
    x: coordinateSchema(), y: coordinateSchema(),
  }, false, ['x', 'y']),
  tool('android_emulator_swipe', 'Swipe between two grounded screen points.', {
    startX: coordinateSchema(), startY: coordinateSchema(), endX: coordinateSchema(), endY: coordinateSchema(),
  }, false, ['startX', 'startY', 'endX', 'endY']),
  tool('android_emulator_type', 'Type bounded US-keyboard text into the focused Android field. Text crosses the host adb process through stdin, not argv.', {
    text: { type: 'string', minLength: 1, maxLength: 4000, pattern: '^[\\t\\n\\r -~]+$' },
  }, false, ['text']),
  tool('android_emulator_button', 'Press one fixed Android hardware/navigation key.', {
    button: { type: 'string', enum: ['home', 'back', 'recent', 'power'] },
  }, false, ['button']),
];
const BUILD_TOOLS = [
  tool('android_emulator_build_and_run', 'After Cortex permission approval, start a cancellable Gradle debug build, install and launch the single APK on the attached Android emulator. Returns immediately; poll android_emulator_build_status.', {
    project: { type: 'string', minLength: 1, maxLength: 512 },
  }, false),
  tool('android_emulator_build_status', 'Read the current session-bound Android build/install/launch job.', {}, true),
];
export const ANDROID_EMULATOR_TOOLS = ANDROID_EMULATOR_ENABLED
  ? [...BASE_TOOLS, ...(ANDROID_EMULATOR_MUTATIONS_ENABLED ? BUILD_TOOLS : [])]
  : [];

export const ANDROID_EMULATOR_TOOL_NAMES = new Set(ANDROID_EMULATOR_TOOLS.map((entry) => entry.name));

function coordinateSchema() { return { type: 'number', minimum: 0, maximum: 8192 }; }
function tool(name, description, properties, readOnly, required = []) {
  return {
    name, description,
    annotations: { readOnlyHint: readOnly, destructiveHint: false, idempotentHint: readOnly, openWorldHint: false },
    inputSchema: { type: 'object', additionalProperties: false, properties, ...(required.length ? { required } : {}) },
  };
}
function exactArgs(value, keys) {
  const args = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const actual = Object.keys(args).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) throw new Error('Invalid Android emulator tool arguments.');
  return args;
}
function coordinate(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 8192) throw new Error(`${label} is invalid.`);
  return value;
}
function optionalBuildArgs(value) {
  const args = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const keys = Object.keys(args);
  if (keys.some((key) => key !== 'project') || (args.project !== undefined && (typeof args.project !== 'string' || args.project.length < 1 || args.project.length > 512 || /[\0\r\n]/.test(args.project)))) throw new Error('Invalid Android build arguments.');
  return args;
}
async function requestBuildApproval(fetchImpl = fetch) {
  const bridge = buildConnection();
  if (!bridge) throw new Error('Android build/run is unavailable for this turn.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55_000);
  try {
    const response = await fetchImpl(`${bridge.origin}/api/android-emulator/build-approval`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: bridge.token, turnId: bridge.turnId, cwd: bridge.workspaceRoot }),
      signal: controller.signal, redirect: 'error', cache: 'no-store',
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !['allow', 'allow_always'].includes(body?.decision)) throw new Error('The Android build was not approved.');
  } catch (error) {
    if (controller.signal.aborted) throw new Error('The Android build approval timed out; nothing ran.');
    throw error;
  } finally { clearTimeout(timeout); }
}
async function actionRequest(action, args, fetchImpl = fetch) {
  const bridge = connection();
  if (!bridge) throw new Error('The Android emulator capability is unavailable for this turn.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${bridge.origin}/v1/action`, {
      method: 'POST', headers: { Authorization: `Bearer ${bridge.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, args }), signal: controller.signal, redirect: 'error', cache: 'no-store',
    });
    const declared = Number(response.headers.get('content-length') || 0);
    if (declared > MAX_RESPONSE_BYTES) throw new Error('The Android emulator response is too large.');
    const text = await response.text();
    if (Buffer.byteLength(text) > MAX_RESPONSE_BYTES) throw new Error('The Android emulator response is too large.');
    let body;
    try { body = text ? JSON.parse(text) : {}; } catch { throw new Error('The Android emulator returned invalid JSON.'); }
    if (!response.ok || body?.ok !== true) throw new Error(typeof body?.error === 'string' ? body.error : 'The Android emulator action failed.');
    return body.result;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('The Android emulator action timed out.');
    throw error;
  } finally { clearTimeout(timeout); }
}
function textResult(value) { return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value }; }

export async function callAndroidEmulatorTool(name, input = {}, options = {}) {
  if (!ANDROID_EMULATOR_TOOL_NAMES.has(name)) throw new Error(`Unknown Android emulator tool: ${name}`);
  const request = options.request ?? actionRequest;
  if (name === 'android_emulator_status') return textResult(await request('status', exactArgs(input, [])));
  if (name === 'android_emulator_screenshot') {
    const result = await request('screenshot', exactArgs(input, []));
    if (!result || result.mimeType !== 'image/png' || typeof result.data !== 'string' || result.data.length > 16 * 1024 * 1024) throw new Error('The Android emulator returned invalid screenshot data.');
    return { content: [{ type: 'text', text: JSON.stringify({ mimeType: result.mimeType, bytes: result.bytes }) }, { type: 'image', data: result.data, mimeType: result.mimeType }] };
  }
  if (name === 'android_emulator_describe_ui') return textResult(await request('describe_ui', exactArgs(input, [])));
  if (name === 'android_emulator_build_status') return textResult(await request('build_status', exactArgs(input, [])));
  if (name === 'android_emulator_build_and_run') {
    const args = optionalBuildArgs(input);
    await (options.approve ?? requestBuildApproval)(options.fetch);
    return textResult(await request('build_start', args));
  }
  if (name === 'android_emulator_tap') {
    const args = exactArgs(input, ['x', 'y']);
    return textResult(await request('tap', { x: coordinate(args.x, 'x'), y: coordinate(args.y, 'y') }));
  }
  if (name === 'android_emulator_swipe') {
    const args = exactArgs(input, ['startX', 'startY', 'endX', 'endY']);
    return textResult(await request('swipe', Object.fromEntries(Object.entries(args).map(([key, value]) => [key, coordinate(value, key)]))));
  }
  if (name === 'android_emulator_type') {
    const args = exactArgs(input, ['text']);
    if (typeof args.text !== 'string' || args.text.length < 1 || args.text.length > 4000 || /[^\x09\x0a\x0d\x20-\x7e]/.test(args.text)) throw new Error('text must contain 1–4,000 supported US-keyboard characters.');
    return textResult(await request('type', { text: args.text }));
  }
  const args = exactArgs(input, ['button']);
  if (!['home', 'back', 'recent', 'power'].includes(args.button)) throw new Error('button is invalid.');
  return textResult(await request('button', { button: args.button }));
}
import path from 'node:path';
