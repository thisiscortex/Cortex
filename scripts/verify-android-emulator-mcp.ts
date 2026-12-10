import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { codexCortexMcpArgs, cortexMcpSpawnSpec } from '../lib/cortex-mcp';

const root = process.cwd();
const token = 'android_capability_abcdefghijklmnopqrstuvwxyz123456';
const origin = 'http://127.0.0.1:45679';
const spec = cortexMcpSpawnSpec({
  origin: 'http://127.0.0.1:3000', surface: 'cortex', sessionId: 'android-session', approvalTurnId: 'android-turn',
  workspaceRoot: '/tmp/android-workspace',
  androidEmulator: { origin, token, expiresAt: Date.now() + 60_000, mutations: true },
});
assert(spec);
const payload = JSON.parse(fs.readFileSync(spec.handoffPath, 'utf8')) as { env: Record<string, string> };
assert.equal(payload.env.CORTEX_ANDROID_EMULATOR_ORIGIN, origin);
assert.equal(payload.env.CORTEX_ANDROID_EMULATOR_CAPABILITY, token);
assert.equal(payload.env.CORTEX_ANDROID_EMULATOR_MUTATIONS, '1');
assert.equal(codexCortexMcpArgs(spec).join(' ').includes(token), false);
try { fs.unlinkSync(spec.handoffPath); } catch {}
try { fs.rmdirSync(path.dirname(spec.handoffPath)); } catch {}

const previous = {
  origin: process.env.CORTEX_ANDROID_EMULATOR_ORIGIN,
  token: process.env.CORTEX_ANDROID_EMULATOR_CAPABILITY,
  mutations: process.env.CORTEX_ANDROID_EMULATOR_MUTATIONS,
  capabilityOrigin: process.env.CORTEX_CAPABILITY_ORIGIN,
  turnId: process.env.CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID,
  workspaceRoot: process.env.CORTEX_BROWSER_DEVTOOLS_WORKSPACE_ROOT,
};
process.env.CORTEX_ANDROID_EMULATOR_ORIGIN = origin;
process.env.CORTEX_ANDROID_EMULATOR_CAPABILITY = token;
process.env.CORTEX_ANDROID_EMULATOR_MUTATIONS = '1';
process.env.CORTEX_CAPABILITY_ORIGIN = 'http://127.0.0.1:3000';
process.env.CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID = 'android-turn';
process.env.CORTEX_BROWSER_DEVTOOLS_WORKSPACE_ROOT = '/tmp/android-workspace';
try {
  const module = await import(`../scripts/cortex-mcp/android-emulator-tools.mjs?verify=${Date.now()}`);
  assert.equal(module.ANDROID_EMULATOR_ENABLED, true);
  assert.deepEqual([...module.ANDROID_EMULATOR_TOOL_NAMES], [
    'android_emulator_status', 'android_emulator_screenshot', 'android_emulator_describe_ui',
    'android_emulator_tap', 'android_emulator_swipe', 'android_emulator_type', 'android_emulator_button',
    'android_emulator_build_and_run', 'android_emulator_build_status',
  ]);
  const calls: Array<{ action: string; args: Record<string, unknown> }> = [];
  const request = async (action: string, args: Record<string, unknown>) => {
    calls.push({ action, args });
    return action === 'screenshot' ? { mimeType: 'image/png', bytes: 8, data: 'iVBORw0KGgo=' } : { ok: true };
  };
  const screenshot = await module.callAndroidEmulatorTool('android_emulator_screenshot', {}, { request });
  assert.equal(screenshot.content[1].mimeType, 'image/png');
  await module.callAndroidEmulatorTool('android_emulator_tap', { x: 10, y: 20 }, { request });
  await module.callAndroidEmulatorTool('android_emulator_button', { button: 'back' }, { request });
  await module.callAndroidEmulatorTool('android_emulator_build_and_run', {}, { request, approve: async () => undefined });
  await module.callAndroidEmulatorTool('android_emulator_build_status', {}, { request });
  assert.deepEqual(calls.map((entry) => entry.action), ['screenshot', 'tap', 'button', 'build_start', 'build_status']);
  await assert.rejects(() => module.callAndroidEmulatorTool('android_emulator_tap', { x: -1, y: 0 }, { request }), /invalid/);
} finally {
  if (previous.origin === undefined) delete process.env.CORTEX_ANDROID_EMULATOR_ORIGIN;
  else process.env.CORTEX_ANDROID_EMULATOR_ORIGIN = previous.origin;
  if (previous.token === undefined) delete process.env.CORTEX_ANDROID_EMULATOR_CAPABILITY;
  else process.env.CORTEX_ANDROID_EMULATOR_CAPABILITY = previous.token;
  for (const [key, value] of Object.entries({
    CORTEX_ANDROID_EMULATOR_MUTATIONS: previous.mutations,
    CORTEX_CAPABILITY_ORIGIN: previous.capabilityOrigin,
    CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID: previous.turnId,
    CORTEX_BROWSER_DEVTOOLS_WORKSPACE_ROOT: previous.workspaceRoot,
  })) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}

for (const route of ['app/api/session/new/route.ts', 'app/api/session/[slug]/[sessionId]/route.ts']) {
  const source = fs.readFileSync(path.join(root, route), 'utf8');
  assert(source.includes('mintAndroidEmulatorTurnCapability'));
  assert(source.includes('revokeAndroidEmulatorTurnCapability'));
}
for (const [file, anchor] of [
  ['lib/engines/claude.ts', 'cortexMcpSpawnSpec'],
  ['lib/engines/codex-app-server.ts', 'codexCortexMcpArgs'],
  ['lib/antigravity-cli-runner.ts', 'cortexMcpSpawnSpec'],
  ['lib/grok-cli-runner.ts', 'cortexMcpSpawnSpec'],
  ['lib/kimi-cli-runner.ts', 'cortexMcpSpawnSpec'],
] as const) assert(fs.readFileSync(path.join(root, file), 'utf8').includes(anchor));

const mobilePanel = fs.readFileSync(path.join(root, 'components/mobile-emulator/MobileEmulatorPanel.tsx'), 'utf8');
for (const anchor of ['iosSimulator', 'androidEmulator', 'previous.suspend(owner)', "type Backend = 'ios' | 'android'"]) assert(mobilePanel.includes(anchor));
assert(!mobilePanel.includes('previous.release(owner)'), 'platform switching must preserve the prior backend attachment');
const sessionsApp = fs.readFileSync(path.join(root, 'components/SessionsApp.tsx'), 'utf8');
assert(!sessionsApp.includes('loadStoredBool(VIEW_TOGGLE_STORAGE_KEYS.simulator'), 'Mobile Emulator must start closed instead of restoring pane visibility');
assert(sessionsApp.includes('setSimulatorOpen((prev) => !prev)') && sessionsApp.includes('setSimulatorOpen((open) => !open)'), 'View menu and header must retain explicit Mobile Emulator toggles');
const preload = fs.readFileSync(path.join(root, 'electron/preload.js'), 'utf8');
assert(preload.includes("['darwin', 'win32'].includes(process.platform)"));
const main = fs.readFileSync(path.join(root, 'electron/main.js'), 'utf8');
assert(main.includes("label: 'Mobile Emulator'") && main.includes("process.platform === 'darwin' || process.platform === 'win32'"));
assert(main.includes('await androidEmulatorController.reapOrphans()') && main.indexOf('await androidEmulatorController.reapOrphans()') < main.indexOf('androidEmulatorController.supported()') && main.indexOf('await androidEmulatorController.reapOrphans()') < main.indexOf('androidEmulatorController.startBridge()'), 'owned Android emulator orphans must be reaped before SDK gating and startup bridge');
const beforeQuitStart = main.indexOf("app.on('before-quit'");
const quitStart = main.indexOf("app.on('quit'", beforeQuitStart);
assert(beforeQuitStart >= 0 && quitStart > beforeQuitStart, 'Electron main must retain its bounded before-quit interlock');
const beforeQuit = main.slice(beforeQuitStart, quitStart);
const androidDispose = beforeQuit.indexOf('shutdowns.push(androidEmulatorController.dispose())');
const awaitShutdowns = beforeQuit.indexOf('Promise.all(shutdowns)');
const resumedQuit = beforeQuit.indexOf('electronQuitReady = true;');
assert(androidDispose >= 0 && androidDispose < awaitShutdowns && awaitShutdowns < resumedQuit && beforeQuit.indexOf('app.quit()', resumedQuit) > resumedQuit, 'before-quit must await Android emulator disposal before resuming app quit');

const approvalRoute = fs.readFileSync(path.join(root, 'app/api/android-emulator/build-approval/route.ts'), 'utf8');
assert(approvalRoute.includes('requestApproval') && approvalRoute.includes('approveAndroidEmulatorBuildCapability'));

console.log('Android Emulator MCP verified: seven base plus two approved build tools, private handoff, route mint/revoke and all-provider anchors.');
