import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-meta-engine-'));
const priorProjectRoot = process.env.CORTEX_PROJECT_DIR;
const priorFeatureFlag = process.env.CORTEX_META_MODEL_API;
const priorCodexBin = process.env.CODEX_BIN;
const priorCodexHomes = { CODEX_HOME: process.env.CODEX_HOME, Codex_Home: process.env.Codex_Home };
const priorMetaSecrets = Object.fromEntries(
  ['CORTEX_META_MODEL_API_KEY', 'MODEL_API_KEY', 'META_API_KEY'].map((key) => [key, process.env[key]]),
);
process.env.CORTEX_PROJECT_DIR = stateRoot;
process.env.CODEX_HOME = path.join(stateRoot, 'ignored-codex-home');
process.env.Codex_Home = path.join(stateRoot, 'ignored-mixed-case-home');
delete process.env.CORTEX_META_MODEL_API_KEY;
delete process.env.MODEL_API_KEY;
delete process.env.META_API_KEY;

try {
  const {
    META_CODEX_HOME,
    META_CODEX_SKILLS_DIR,
    META_MODEL_API_DIR,
    CODEX_HOME_DIR,
  } = await import('../lib/paths');
  const { codexHarnessCapabilities } = await import('../lib/codex-harness-capabilities');
  const { claimCodexHarnessTurn, codexHarnessTurnClaim, releaseCodexHarnessTurn } = await import('../lib/codex-turn-claims');
  const { mintCrmMcpTurnCapability, revokeCrmMcpTurnCapability } = await import('../lib/comp-crm/mcp');
  const { lazyInstallCommandSkill } = await import('../lib/command-skills');
  const { listSkills } = await import('../lib/skills');
  const { mcpProviderCliContext } = await import('../lib/mcp');
  const { hostControlledTurnSelection } = await import('../lib/agent-models');
  const { FALLBACK_AGENT_MODEL_OPTIONS, formatModelContextWindow } = await import('../lib/agent-config');
  const {
    META_MODEL_CONTEXT_WINDOW,
    META_MODEL_CATALOG_PATH,
    ensureMetaAppServerModelCatalog,
    metaAppServerConfig,
    metaAppServerModelCatalog,
    metaDeveloperInstructions,
  } = await import('../lib/engines/meta');
  const { metaApiSecretEnvKeys, saveMetaApiKey } = await import('../lib/meta-model-api/config');
  const { resetMetaCredentialProxy } = await import('../lib/meta-model-api/proxy');
  const { normalizeFixableProvider } = await import('../lib/fixable-error');
  const { CONTINUE_IN_CLI_TARGETS } = await import('../lib/ui-conversation-sources');
  const { conversationalAutomationSetupPrompt, providerSupports } = await import('../lib/provider-capabilities');
  const { loadSettings, saveSettings } = await import('../lib/settings');

  assert.equal(META_CODEX_HOME, path.join(META_MODEL_API_DIR, 'codex-home'));
  const mcpContext = mcpProviderCliContext('meta');
  assert.equal(mcpContext.flavor, 'codex');
  assert.equal(mcpContext.chatgptApps, false);
  assert.equal(mcpContext.env.CODEX_HOME, META_CODEX_HOME);
  assert.deepEqual(Object.keys(mcpContext.env).filter((key) => key.toUpperCase() === 'CODEX_HOME'), ['CODEX_HOME']);
  assert.notEqual(mcpContext.env.CODEX_HOME, process.env.CODEX_HOME);
  for (const key of metaApiSecretEnvKeys()) assert.equal(mcpContext.env[key], undefined, `${key} leaked into Meta tooling CLI context`);
  assert.equal(mcpContext.env.CORTEX_META_PROXY_TOKEN, undefined);
  const codexMcpContext = mcpProviderCliContext('codex');
  assert.equal(codexMcpContext.env.CODEX_HOME, CODEX_HOME_DIR, 'Codex MCP commands use the same home as session readers');
  assert.deepEqual(Object.keys(codexMcpContext.env).filter((key) => key.toUpperCase() === 'CODEX_HOME'), ['CODEX_HOME']);

  // The host setting, rather than a possibly stale renderer payload, owns the
  // effective Meta model selection. Other providers retain request selection.
  const persistedMetaSelection = hostControlledTurnSelection(
    'meta',
    { model: 'muse-spark-1.2', reasoning: 'high' },
    {
      agentModelByProvider: { meta: 'muse-spark-1.1' },
      agentReasoningByProvider: { meta: 'medium' },
    },
  );
  assert.deepEqual(persistedMetaSelection, { model: 'muse-spark-1.1', reasoning: 'medium' });
  assert.deepEqual(
    hostControlledTurnSelection('codex', { model: 'gpt-5.6', reasoning: 'high' }),
    { model: 'gpt-5.6', reasoning: 'high' },
  );
  assert(
    FALLBACK_AGENT_MODEL_OPTIONS.meta.some((model) => model.value === 'muse-spark-1.2-contributor'),
    'Meta Contributor must remain selectable when the live catalog is temporarily unavailable.',
  );
  assert(FALLBACK_AGENT_MODEL_OPTIONS.meta.every((model) => model.contextWindow === 1_048_576));
  assert.equal(formatModelContextWindow(1_000_000), '1M context');
  assert.equal(formatModelContextWindow(1_048_576), '1M context');
  assert.equal(normalizeFixableProvider('meta'), 'meta');
  assert.equal(normalizeFixableProvider('grok'), undefined, 'Fix with LLM must not silently widen to unverified providers');
  assert.deepEqual(
    CONTINUE_IN_CLI_TARGETS.map((target) => target.value).sort(),
    ['antigravity', 'claude', 'codex', 'grok', 'kimi', 'meta'],
  );
  assert.equal(providerSupports('meta', 'conversationalAutomation'), true);
  assert.match(conversationalAutomationSetupPrompt('meta') || '', /built-in scheduling tools/);
  assert.doesNotMatch(conversationalAutomationSetupPrompt('meta') || '', /Codex|codex_app/);

  const settings = loadSettings();
  const futureMetaModel = 'muse-spark-future-fixture';
  saveSettings({
    ...settings,
    agentModelByProvider: { ...settings.agentModelByProvider, meta: futureMetaModel },
  });
  assert.equal(loadSettings().agentModelByProvider.meta, futureMetaModel, 'a live Meta model id must round-trip through settings');
  const identityInstructions = metaDeveloperInstructions('muse-spark-1.1', 'Use concise Vietnamese.');
  assert(identityInstructions.includes('muse-spark-1.1'));
  assert(identityInstructions.includes('Do not claim to be Codex'));
  assert(identityInstructions.endsWith('Use concise Vietnamese.'));
  assert.equal(META_MODEL_CONTEXT_WINDOW, 1_048_576);
  const appServerCatalog = metaAppServerModelCatalog();
  assert.deepEqual(appServerCatalog.models.map((model) => model.slug), [
    'muse-spark-1.3',
    'muse-spark-1.3-contributor',
    'muse-spark-1.2',
    'muse-spark-1.2-contributor',
    'muse-spark-1.1',
  ]);
  assert(appServerCatalog.models.every((model) => (
    model.context_window === 1_048_576
    && model.max_context_window === 1_048_576
    && model.effective_context_window_percent === 100
  )), 'Every supported Muse id needs effective 1M app-server model metadata.');
  assert(
    appServerCatalog.models.every((model) => model.use_responses_lite === false),
    'Meta must use standard Responses tool framing, not Codex-internal Responses Lite additional_tools items.',
  );
  assert(
    appServerCatalog.models.every((model) => (
      model.apply_patch_tool_type === null
      && model.tool_mode === null
      && model.web_search_tool_type === 'text'
      && model.supports_search_tool === false
      && model.multi_agent_version === null
    )),
    'Meta catalog capabilities must avoid custom tools and use the accepted text-only web-search schema.',
  );
  assert.equal(ensureMetaAppServerModelCatalog(), META_MODEL_CATALOG_PATH);
  assert.deepEqual(JSON.parse(fs.readFileSync(META_MODEL_CATALOG_PATH, 'utf8')), appServerCatalog);
  assert.equal(fs.statSync(META_MODEL_CATALOG_PATH).mode & 0o777, 0o600);
  const appServerConfig = metaAppServerConfig('http://127.0.0.1:31337');
  assert(
    appServerConfig.includes('model_context_window=1048576'),
    'Meta app-server must not fall back to Codex bundled context metadata for Muse models.',
  );
  assert(
    appServerConfig.includes(`model_catalog_json=${JSON.stringify(META_MODEL_CATALOG_PATH)}`),
    'Meta app-server must load the isolated Muse model catalog.',
  );

  // Exercise the real Meta engine adapter, not only its string helpers. A fake
  // app-server captures both fresh and resumed JSON-RPC calls so a transport
  // refactor cannot silently drop Meta identity or replace Muse 1.1 with 1.2.
  const identityCapture = path.join(stateRoot, 'meta-identity-rpc.jsonl');
  const fakeCodex = path.join(stateRoot, 'fake-codex-app-server');
  fs.writeFileSync(fakeCodex, `#!/usr/bin/env node
const fs = require('node:fs');
const readline = require('node:readline');
const capture = process.env.META_IDENTITY_CAPTURE;
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (['thread/start', 'thread/resume', 'turn/start'].includes(message.method)) {
    fs.appendFileSync(capture, JSON.stringify({ method: message.method, params: message.params }) + '\\n');
  }
  if (message.method === 'initialize') return send({ id: message.id, result: {} });
  if (message.method === 'thread/start') return send({ id: message.id, result: { thread: { id: 'meta-identity-thread' } } });
  if (message.method === 'thread/resume') return send({ id: message.id, result: { thread: { id: message.params.threadId } } });
  if (message.method === 'thread/inject_items') return send({ id: message.id, result: {} });
  if (message.method === 'turn/start') {
    send({ id: message.id, result: { turn: { id: 'meta-identity-turn' } } });
    send({ method: 'item/completed', params: { item: { type: 'agentMessage', phase: 'final_answer', text: 'Meta identity verified.' } } });
    return send({ method: 'turn/completed', params: { threadId: message.params.threadId, turn: { id: 'meta-identity-turn', status: 'completed' } } });
  }
});
`, { mode: 0o700 });
  process.env.CORTEX_META_MODEL_API = '1';
  process.env.CODEX_BIN = fakeCodex;
  process.env.META_IDENTITY_CAPTURE = identityCapture;
  saveMetaApiKey('meta-identity-verifier-key');
  const { metaEngine } = await import('../lib/engines/meta');
  const { disposeAppServerPool } = await import('../lib/engines/codex-app-server');
  const identityCwd = path.join(stateRoot, 'identity-workspace');
  const freshIdentity = await metaEngine.runTurn({
    prompt: 'Identify the selected model.',
    cwd: identityCwd,
    model: 'muse-spark-1.1',
    reasoning: 'medium',
    permissionMode: 'full',
  });
  assert.equal(freshIdentity.model, 'muse-spark-1.1');
  assert.equal(freshIdentity.reply, 'Meta identity verified.');
  disposeAppServerPool();
  const resumedIdentity = await metaEngine.runTurn({
    sessionId: freshIdentity.sessionId,
    prompt: 'Continue with the same selected model.',
    cwd: identityCwd,
    model: 'muse-spark-1.1',
    reasoning: 'medium',
    permissionMode: 'full',
  });
  assert.equal(resumedIdentity.model, 'muse-spark-1.1');
  disposeAppServerPool();
  await resetMetaCredentialProxy();
  const identityRpc = fs.readFileSync(identityCapture, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  for (const method of ['thread/start', 'thread/resume']) {
    const request = identityRpc.find((entry) => entry.method === method);
    assert(request, `${method} was not exercised through the Meta engine`);
    assert.match(request.params.developerInstructions || '', /Do not claim to be Codex/);
    assert.match(request.params.developerInstructions || '', /muse-spark-1\.1/);
  }
  const turnStarts = identityRpc.filter((entry) => entry.method === 'turn/start');
  assert.equal(turnStarts.length, 2);
  assert(turnStarts.every((entry) => entry.params.model === 'muse-spark-1.1'));

  // Rollout ownership must be namespaced even if two harnesses receive the
  // same external UUID from independent homes.
  const sharedId = '019ff552-3263-7721-845e-e5469cf66b6a';
  claimCodexHarnessTurn('codex', sharedId);
  claimCodexHarnessTurn('meta', sharedId);
  assert.equal(codexHarnessTurnClaim('codex', sharedId)?.ownerAlive, true);
  assert.equal(codexHarnessTurnClaim('meta', sharedId)?.ownerAlive, true);
  releaseCodexHarnessTurn('meta', sharedId);
  assert.equal(codexHarnessTurnClaim('meta', sharedId), null);
  assert.equal(codexHarnessTurnClaim('codex', sharedId)?.ownerAlive, true);
  releaseCodexHarnessTurn('codex', sharedId);

  // Slash-command installation and discovery must stay in Meta's isolated
  // home, never the normal ~/.codex skill root.
  lazyInstallCommandSkill('meta', '/code check the isolated Meta skill root');
  assert.equal(fs.existsSync(META_CODEX_SKILLS_DIR), true);
  assert(listSkills('meta').some((skill) => skill.name === 'code' && skill.provider === 'meta'));

  const cwd = path.join(stateRoot, 'workspace');
  fs.mkdirSync(cwd, { recursive: true });
  const crm = mintCrmMcpTurnCapability({
    sessionId: 'meta-thread',
    turnId: 'meta-turn',
    origin: 'http://127.0.0.1:3000',
  });
  const bundle = codexHarnessCapabilities({
    provider: 'meta',
    cwd,
    prompt: 'Explain a TypeScript function',
    approvalTurnId: 'meta-turn',
    computerControl: false,
    obsidian: false,
    appMcps: [],
    crm,
    cortexBuilder: false,
    cortexContext: undefined,
  });
  const metaTools = bundle.dynamicTools?.find((entry) => entry.name === 'cortex_app');
  assert(metaTools, 'Meta fresh turns need the Cortex-branded scheduling namespace');
  assert.doesNotMatch(JSON.stringify(metaTools), /Codex/, 'Meta tool descriptions must not inject a Codex identity');
  assert.equal(bundle.nativeAutomation, null, 'dynamic and MCP automation paths must not both attach');
  assert(bundle.crm, 'Meta must receive the turn-bound CRM MCP bridge');
  assert.equal(bundle.crm.env.CORTEX_CRM_MCP_SESSION, 'meta-thread');
  assert.equal(bundle.cortex, null);

  const resumedBundle = codexHarnessCapabilities({
    provider: 'meta',
    cwd,
    prompt: 'Explain a TypeScript function',
    sessionId: 'meta-resumed-thread',
    computerControl: false,
    obsidian: false,
    cortexBuilder: false,
    cortexContext: undefined,
  });
  assert.equal(resumedBundle.dynamicTools, undefined);
  assert.equal(typeof resumedBundle.onDynamicToolCall, 'function');
  assert(resumedBundle.nativeAutomation, 'resumed Meta threads need the narrow automation MCP fallback');
  revokeCrmMcpTurnCapability(crm.token);

  const list = await bundle.onDynamicToolCall?.({
    threadId: 'meta-thread',
    turnId: 'meta-turn',
    callId: 'list-projects',
    namespace: 'cortex_app',
    tool: 'list_projects',
    arguments: {},
  }) as { projects: Array<{ projectId: string }> };
  assert.equal(list.projects.length, 1);
  const created = await bundle.onDynamicToolCall?.({
    threadId: 'meta-thread',
    turnId: 'meta-turn',
    callId: 'create-automation',
    namespace: 'cortex_app',
    tool: 'automation_update',
    arguments: {
      mode: 'create',
      name: 'Meta verifier task',
      prompt: 'Reply with a bounded verification result.',
      rrule: 'RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      status: 'PAUSED',
      kind: 'cron',
      projectId: list.projects[0].projectId,
      model: 'muse-spark-1.2',
      reasoningEffort: 'medium',
      executionEnvironment: 'local',
    },
  }) as { automationId: string };
  assert(created.automationId);
  const tasks = JSON.parse(fs.readFileSync(path.join(stateRoot, 'native-automations.json'), 'utf8'));
  assert.equal(tasks.tasks[0].provider, 'meta');
  assert.equal(tasks.tasks[0].sessionId, 'meta-thread');

  console.log('Meta engine isolation and capability verification passed.');
} finally {
  if (priorProjectRoot === undefined) delete process.env.CORTEX_PROJECT_DIR;
  else process.env.CORTEX_PROJECT_DIR = priorProjectRoot;
  if (priorFeatureFlag === undefined) delete process.env.CORTEX_META_MODEL_API;
  else process.env.CORTEX_META_MODEL_API = priorFeatureFlag;
  if (priorCodexBin === undefined) delete process.env.CODEX_BIN;
  else process.env.CODEX_BIN = priorCodexBin;
  for (const [key, value] of Object.entries(priorCodexHomes)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const [key, value] of Object.entries(priorMetaSecrets)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  delete process.env.META_IDENTITY_CAPTURE;
  fs.rmSync(stateRoot, { recursive: true, force: true });
}
