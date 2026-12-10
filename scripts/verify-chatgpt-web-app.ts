import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * ChatGPT Web model routing through the GPT x Codex App Store app.
 *
 * Pure checks always run. The integration part drives the REAL app control service from a sibling
 * `cortex-app-gpt-x-codex` checkout (or GPTX_APP_DIR) with its fake launcher, through Cortex's own
 * managed-service supervisor — no Electron, ChatGPT account or network.
 */

const tempRoot = fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'cxgptx-'));
process.env.CORTEX_APPS_ROOT = path.join(tempRoot, 'apps');
process.env.CORTEX_PROJECT_DIR = path.join(tempRoot, 'project');
process.env.CORTEX_DATA_DIR = path.join(tempRoot, 'data');
for (const dir of [process.env.CORTEX_PROJECT_DIR, process.env.CORTEX_DATA_DIR]) fs.mkdirSync(dir, { recursive: true });

const { isChatGptWebModel, chatGptWebExtraConfig, classifyChatGptWebFailure, prepareChatGptWebRoute, availableChatGptWebModels, interruptChatGptWebTurn } = await import('../lib/chatgpt-web-app');
const { resetChatGptWebModelsCache } = await import('../lib/chatgpt-web-app/route');
const { runAppServerCompaction } = await import('../lib/engines/codex-app-server');
const { appPaths } = await import('../lib/appstore/paths');
const { writeAppInstallState } = await import('../lib/appstore/state');
const { stopManagedServices } = await import('../lib/appstore/runtime-manager');
const { readCortexAppManifest } = await import('../lib/appstore/manifest');

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
async function rejectsWith(run: () => Promise<unknown>, code: string, label: string) {
  try { await run(); } catch (error) {
    assert((error as { code?: string }).code === code, `${label}: expected ${code}, got ${(error as { code?: string }).code}: ${String(error)}`);
    return;
  }
  throw new Error(`${label}: expected ${code}, but it resolved`);
}

// Pure -------------------------------------------------------------------------------------------
assert(isChatGptWebModel('chatgpt-web/medium') && !isChatGptWebModel('chatgpt-web/') && !isChatGptWebModel('gpt-5.5') && !isChatGptWebModel(undefined), 'slug predicate');
const config = chatGptWebExtraConfig('http://127.0.0.1:4951', { slug: 'chatgpt-web/medium', display_name: 'ChatGPT Web — Medium', context_window: 111193, auto_compact_token_limit: 95000, default_reasoning_level: 'medium' });
assert(JSON.stringify(config) === JSON.stringify([
  'openai_base_url="http://127.0.0.1:4951/v1"',
  'experimental_realtime_webrtc_call_base_url="https://chatgpt.com/backend-api/codex"',
  'model_context_window=111193',
  'model_auto_compact_token_limit=95000',
]), `extraConfig ${JSON.stringify(config)}`);
assert((classifyChatGptWebFailure(new Error('ChatGPT Web already has 5 browser tabs; close one')) as { code?: string }).code === 'CHATGPT_WEB_TAB_LIMIT', 'tab limit classification');
const other = new Error('boom');
assert(classifyChatGptWebFailure(other) === other, 'other failures pass through');
console.log('PASS slug predicate, per-process overrides and tab-limit classification');

await rejectsWith(() => runAppServerCompaction({ binPath: '/usr/bin/false', cwd: tempRoot, sessionId: 'x', model: 'chatgpt-web/medium' }), 'CHATGPT_WEB_ROUTE_MISSING', 'unrouted app-server spawn');
console.log('PASS an app-server spawned for a ChatGPT Web slug without its route fails before starting');

// Exposure boundary: only Cortex chat surfaces may run ChatGPT Web models.
const { codexEngine } = await import('../lib/engines/codex');
await rejectsWith(() => codexEngine.runTurn({ prompt: 'x', model: 'chatgpt-web/medium' }), 'CHATGPT_WEB_SURFACE_FORBIDDEN', 'engine turn without cortex-chat access');
const { runHeadlessStructuredInference } = await import('../lib/headless-structured-inference');
await rejectsWith(() => runHeadlessStructuredInference({ provider: 'codex', model: 'chatgpt-web/medium', reasoning: 'medium', prompt: 'x', systemPrompt: 'x', schema: {}, signal: new AbortController().signal }), 'CHATGPT_WEB_SURFACE_FORBIDDEN', 'headless app/AI Trader/CRM inference');
fs.writeFileSync(path.join(process.env.CORTEX_PROJECT_DIR!, 'settings.json'), JSON.stringify({ defaultProvider: 'codex', agentModelByProvider: { codex: 'chatgpt-web/medium' }, agentReasoningByProvider: { codex: 'medium' } }));
const { appAgUiRuntime } = await import('../lib/appstore/ag-ui/runtime');
const agUi = appAgUiRuntime.selection();
assert(agUi.provider === 'codex' && !isChatGptWebModel(agUi.model), `AG-UI selection must stay native, got ${JSON.stringify(agUi)}`);
const { getAgentModelCatalog, getSelectableAgentModelCatalog, resolveAgentTurnConfig } = await import('../lib/agent-models');
console.log('PASS exposure boundary: engine turns need cortex-chat access, headless inference refuses, AG-UI selection stays native');

await rejectsWith(() => prepareChatGptWebRoute({ model: 'chatgpt-web/medium' }), 'CHATGPT_WEB_APP_NOT_INSTALLED', 'not installed');
assert((await availableChatGptWebModels()).length === 0, 'no rows without the app');
console.log('PASS without GPT x Codex installed: coded error and no model rows');

// Integration with the real control service ---------------------------------------------------------
const appDir = process.env.GPTX_APP_DIR || path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'cortex-app-gpt-x-codex');
if (!fs.existsSync(path.join(appDir, 'control', 'server.mjs'))) {
  console.log(`SKIP integration: no GPT x Codex checkout at ${appDir}`);
} else {
  const paths = appPaths('gpt-x-codex');
  fs.mkdirSync(paths.current, { recursive: true });
  for (const entry of ['cortex-app.json', 'package.json', 'control', 'lib', 'settings', 'lifecycle']) {
    fs.cpSync(path.join(appDir, entry), path.join(paths.current, entry), { recursive: true });
  }
  // Match a real install: the manifest is only in current/ (nothing is copied to the app root).
  const manifest = readCortexAppManifest(path.join(paths.current, 'cortex-app.json'));
  assert(manifest, 'wrapper manifest parses');
  const port = 4920 + Math.floor(Math.random() * 20);
  writeAppInstallState('gpt-x-codex', { status: 'installed', version: manifest.version, strategy: 'artifact', ports: { control: port } } as never);
  const fake = path.join(appDir, 'scripts', 'fixtures', 'fake-launcher.mjs');
  const withMode = async (mode: string, run: () => Promise<void>) => {
    await stopManagedServices(manifest).catch(() => {});
    fs.rmSync(paths.data, { recursive: true, force: true });
    resetChatGptWebModelsCache();
    process.env.GPTX_LAUNCHER_COMMAND = JSON.stringify([process.execPath, fake, `--fake-mode=${mode}`]);
    try { await run(); } finally { await stopManagedServices(manifest).catch(() => {}); }
  };

  await withMode('ready', async () => {
    const route = await prepareChatGptWebRoute({ model: 'chatgpt-web/medium' });
    assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(route.daemonOrigin), `daemon origin ${route.daemonOrigin}`);
    assert(route.extraConfig.includes(`openai_base_url="${route.daemonOrigin}/v1"`), 'route points app-server at the daemon');
    assert(route.extraConfig.includes('model_context_window=90000') && route.extraConfig.includes('model_auto_compact_token_limit=80000'), 'context limits come from the account row');
    await rejectsWith(() => prepareChatGptWebRoute({ model: 'chatgpt-web/pro' }), 'CHATGPT_WEB_MODEL_UNAVAILABLE', 'model not on the account');
    const rows = await availableChatGptWebModels();
    assert(rows.length === 1 && rows[0].slug === 'chatgpt-web/medium', `picker rows ${JSON.stringify(rows)}`);
    const selectable = await getSelectableAgentModelCatalog('codex');
    const plain = await getAgentModelCatalog('codex');
    assert(selectable.models.at(-1)?.value === 'chatgpt-web/medium' && !isChatGptWebModel(selectable.activeModel), 'picker catalog appends ChatGPT Web after native models');
    assert(!plain.models.some((option) => isChatGptWebModel(option.value)), 'the shared catalog (AI Trader, council, fast models) never lists ChatGPT Web');
    assert((await resolveAgentTurnConfig('codex', 'chatgpt-web/medium', 'medium', { cortexChat: true })).model === 'chatgpt-web/medium', 'Cortex chat keeps the selected ChatGPT Web model');
    assert(!isChatGptWebModel((await resolveAgentTurnConfig('codex', 'chatgpt-web/medium', 'medium')).model), 'every other turn resolver falls back to a native model');
    console.log('PASS catalogs: picker and Cortex chat see ChatGPT Web, shared catalog and other resolvers do not');
    await interruptChatGptWebTurn({ threadId: '01a09ef3-6baa', turnId: '01a09ef3-6c20' });
    const events = fs.readFileSync(path.join(paths.data, 'fake-events.log'), 'utf8');
    assert(/^start hidden$/m.test(events) && /^interrupt 1/m.test(events), `launcher events ${events}`);
    console.log('PASS ready runtime: hidden launcher, per-process route, account limits, picker rows, interrupt');
  });

  await withMode('login', async () => {
    await rejectsWith(() => prepareChatGptWebRoute({ model: 'chatgpt-web/medium' }), 'CHATGPT_WEB_LOGIN_REQUIRED', 'signed out');
    console.log('PASS signed-out session reports CHATGPT_WEB_LOGIN_REQUIRED');
  });
}

fs.rmSync(tempRoot, { recursive: true, force: true });
console.log('ChatGPT Web app routing verification passed.');
process.exit(0);
