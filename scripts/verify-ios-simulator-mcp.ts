import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { codexCortexMcpArgs, cortexMcpSpawnSpec } from '../lib/cortex-mcp';

const root = process.cwd();
const token = 'simulator_capability_abcdefghijklmnopqrstuvwxyz123456';
const origin = 'http://127.0.0.1:45678';

const absent = cortexMcpSpawnSpec({ origin: 'http://127.0.0.1:3000', surface: 'cortex', sessionId: 's', approvalTurnId: 't' });
assert(absent);
const absentEnv = handoffEnv(absent);
assert.equal(absentEnv.CORTEX_IOS_SIMULATOR_CAPABILITY, undefined);
cleanupHandoff(absent);

const readOnly = cortexMcpSpawnSpec({
  origin: 'http://127.0.0.1:3000', surface: 'cortex', sessionId: 's', approvalTurnId: 't',
  workspaceRoot: '/tmp/cortex-ios-workspace',
  iosSimulator: { origin, token, expiresAt: Date.now() + 60_000, mutations: false },
});
assert(readOnly);
const readOnlyEnv = handoffEnv(readOnly);
assert.equal(readOnlyEnv.CORTEX_IOS_SIMULATOR_MUTATIONS, undefined, 'Plan/read-only turns must not expose build tools');
cleanupHandoff(readOnly);

const present = cortexMcpSpawnSpec({
  origin: 'http://127.0.0.1:3000',
  surface: 'cortex',
  sessionId: 's',
  approvalTurnId: 't',
  workspaceRoot: '/tmp/cortex-ios-workspace',
  iosSimulator: { origin, token, expiresAt: Date.now() + 60_000, mutations: true },
});
assert(present);
const presentEnv = handoffEnv(present);
assert.equal(presentEnv.CORTEX_IOS_SIMULATOR_ORIGIN, origin);
assert.equal(presentEnv.CORTEX_IOS_SIMULATOR_CAPABILITY, token);
assert.equal(presentEnv.CORTEX_IOS_SIMULATOR_MUTATIONS, '1');
assert.equal(codexCortexMcpArgs(present).join(' ').includes(token), false, 'simulator token must never enter Codex argv');
cleanupHandoff(present);

const previous = {
  origin: process.env.CORTEX_IOS_SIMULATOR_ORIGIN,
  token: process.env.CORTEX_IOS_SIMULATOR_CAPABILITY,
  mutations: process.env.CORTEX_IOS_SIMULATOR_MUTATIONS,
  capabilityOrigin: process.env.CORTEX_CAPABILITY_ORIGIN,
  turnId: process.env.CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID,
  workspaceRoot: process.env.CORTEX_BROWSER_DEVTOOLS_WORKSPACE_ROOT,
};
process.env.CORTEX_IOS_SIMULATOR_ORIGIN = origin;
process.env.CORTEX_IOS_SIMULATOR_CAPABILITY = token;
process.env.CORTEX_IOS_SIMULATOR_MUTATIONS = '1';
process.env.CORTEX_CAPABILITY_ORIGIN = 'http://127.0.0.1:3000';
process.env.CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID = 'turn-1';
process.env.CORTEX_BROWSER_DEVTOOLS_WORKSPACE_ROOT = '/tmp/cortex-ios-workspace';
try {
  const module = await import(`../scripts/cortex-mcp/ios-simulator-tools.mjs?verify=${Date.now()}`);
  assert.equal(module.IOS_SIMULATOR_ENABLED, true);
  assert.deepEqual([...module.IOS_SIMULATOR_TOOL_NAMES], [
    'ios_simulator_status',
    'ios_simulator_screenshot',
    'ios_simulator_describe_ui',
    'ios_simulator_tap',
    'ios_simulator_swipe',
    'ios_simulator_type',
    'ios_simulator_button',
    'ios_simulator_build_and_run',
    'ios_simulator_build_status',
  ]);
  const calls: Array<{ action: string; args: Record<string, unknown> }> = [];
  const request = async (action: string, args: Record<string, unknown>) => {
    calls.push({ action, args });
    if (action === 'screenshot') return { mimeType: 'image/jpeg', bytes: 4, data: '/9j/2Q==' };
    return { ok: true };
  };
  const status = await module.callIosSimulatorTool('ios_simulator_status', {}, { request });
  assert.equal(status.structuredContent.ok, true);
  const screenshot = await module.callIosSimulatorTool('ios_simulator_screenshot', {}, { request });
  assert.equal(screenshot.content[1].type, 'image');
  await module.callIosSimulatorTool('ios_simulator_tap', { x: 20, y: 30 }, { request });
  await module.callIosSimulatorTool('ios_simulator_type', { text: 'safe text' }, { request });
  await module.callIosSimulatorTool('ios_simulator_build_and_run', { scheme: 'Fixture' }, { request, approve: async () => undefined });
  await module.callIosSimulatorTool('ios_simulator_build_status', {}, { request });
  assert.deepEqual(calls.map((call) => call.action), ['status', 'screenshot', 'tap', 'type', 'build_start', 'build_status']);
  await assert.rejects(() => module.callIosSimulatorTool('ios_simulator_tap', { x: -1, y: 0 }, { request }), /invalid/);
  await assert.rejects(() => module.callIosSimulatorTool('ios_simulator_type', { text: 'bonjour é' }, { request }), /US-keyboard/);
} finally {
  if (previous.origin === undefined) delete process.env.CORTEX_IOS_SIMULATOR_ORIGIN;
  else process.env.CORTEX_IOS_SIMULATOR_ORIGIN = previous.origin;
  if (previous.token === undefined) delete process.env.CORTEX_IOS_SIMULATOR_CAPABILITY;
  else process.env.CORTEX_IOS_SIMULATOR_CAPABILITY = previous.token;
  for (const [key, value] of Object.entries({
    CORTEX_IOS_SIMULATOR_MUTATIONS: previous.mutations,
    CORTEX_CAPABILITY_ORIGIN: previous.capabilityOrigin,
    CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID: previous.turnId,
    CORTEX_BROWSER_DEVTOOLS_WORKSPACE_ROOT: previous.workspaceRoot,
  })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

const providerAnchors: Record<string, string[]> = {
  'lib/engines/claude.ts': ['cortexMcpSpawnSpec'],
  'lib/engines/codex-app-server.ts': ['CortexMcpSpawnSpec', 'codexCortexMcpArgs'],
  'lib/engines/local.ts': ['cortexMcpSpawnSpec'],
  'lib/engines/meta.ts': ['codexHarnessCapabilities'],
  'lib/antigravity-cli-runner.ts': ['cortexMcpSpawnSpec'],
  'lib/grok-cli-runner.ts': ['cortexMcpSpawnSpec'],
  'lib/kimi-cli-runner.ts': ['cortexMcpSpawnSpec'],
};
for (const [file, anchors] of Object.entries(providerAnchors)) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  for (const anchor of anchors) assert(source.includes(anchor), `${file} is missing ${anchor}`);
}

for (const route of ['app/api/session/new/route.ts', 'app/api/session/[slug]/[sessionId]/route.ts']) {
  const source = fs.readFileSync(path.join(root, route), 'utf8');
  assert(source.includes('mintIosSimulatorTurnCapability'), `${route} does not mint turn authority`);
  assert(source.includes('revokeIosSimulatorTurnCapability'), `${route} does not revoke turn authority`);
}

const approvalRoute = fs.readFileSync(path.join(root, 'app/api/ios-simulator/build-approval/route.ts'), 'utf8');
assert(approvalRoute.includes('requestApproval'), 'build/run must use the live turn approval registry');
assert(approvalRoute.includes('approveIosSimulatorBuildCapability'), 'approval must be enforced by the Electron capability host');

console.log('iOS Simulator MCP verified: conditional nine-tool surface, scoped Cortex MCP env, approval-gated build/run, route mint/revoke, provider injection anchors.');

function handoffEnv(spec: NonNullable<ReturnType<typeof cortexMcpSpawnSpec>>): Record<string, string> {
  const payload = JSON.parse(fs.readFileSync(spec.handoffPath, 'utf8')) as { env?: unknown };
  assert(payload.env && typeof payload.env === 'object' && !Array.isArray(payload.env));
  return payload.env as Record<string, string>;
}

function cleanupHandoff(spec: NonNullable<ReturnType<typeof cortexMcpSpawnSpec>>): void {
  try { fs.unlinkSync(spec.handoffPath); } catch { /* launcher/test may already consume it */ }
  try { fs.rmdirSync(path.dirname(spec.handoffPath)); } catch { /* best effort */ }
}
