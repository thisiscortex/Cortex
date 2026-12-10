#!/usr/bin/env bun
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error Bun provides this test-only module at runtime.
import { mock } from 'bun:test';
import type { AgentModelOption } from '../lib/agent-config';
import type { EngineKind, RunTurnInput, RunTurnResult } from '../lib/engines/types';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-fast-routes-'));
const workspace = path.join(root, 'workspace');
const codexChatWorkspace = path.join(root, 'Documents', 'Codex', 'new-chat');
fs.mkdirSync(workspace);
fs.mkdirSync(codexChatWorkspace, { recursive: true });
const previousProjectDir = process.env.CORTEX_PROJECT_DIR;
const previousDataDir = process.env.CORTEX_DATA_DIR;
const originalHomedir = os.homedir;
os.homedir = () => root;
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_DATA_DIR = path.join(root, 'data');

const model = (
  value: string,
  fastMode?: { description: string; serviceTier?: string },
): AgentModelOption => ({
  value,
  label: value,
  contextWindow: 200_000,
  reasoningLevels: ['low', 'medium', 'high'],
  defaultReasoning: 'medium',
  ...(fastMode ? { fastMode } : {}),
});

const catalogs: Record<'claude' | 'codex', { models: AgentModelOption[]; activeModel: string }> = {
  claude: {
    models: [model('opus', { description: 'Claude Fast' }), model('haiku')],
    activeModel: 'opus',
  },
  codex: {
    models: [model('gpt-5.4', { description: 'Codex Fast', serviceTier: 'provider-priority' }), model('gpt-5.6-luna')],
    activeModel: 'gpt-5.4',
  },
};
const captures: Array<{ provider: EngineKind; input: RunTurnInput }> = [];

try {
  const settingsModule = await import('../lib/settings');
  const settings = settingsModule.loadSettings();
  settings.permissionMode = 'full';
  settings.voiceExecutorModel = 'balanced';
  settings.agentModelByProvider.claude = 'opus';
  settings.agentModelByProvider.codex = 'gpt-5.4';
  settings.agentFastModeByProvider.claude = true;
  settings.agentFastModeByProvider.codex = true;
  settingsModule.saveSettings(settings);

  const realAgentModels = await import('../lib/agent-models');
  mock.module('../lib/agent-models', () => ({
    ...realAgentModels,
    hostControlledTurnSelection: (_provider: EngineKind, requested: { model?: unknown; reasoning?: unknown }) => requested,
    resolveAgentTurnConfig: async (provider: EngineKind, requestedModel: unknown, requestedReasoning: unknown) => {
      assert(provider === 'claude' || provider === 'codex');
      const catalog = catalogs[provider];
      const selected = typeof requestedModel === 'string' && catalog.models.some((entry) => entry.value === requestedModel)
        ? requestedModel
        : catalog.activeModel;
      return {
        model: selected,
        reasoning: typeof requestedReasoning === 'string' ? requestedReasoning : 'medium',
        catalog: { provider, models: catalog.models, activeModel: catalog.activeModel, activeReasoning: 'medium', source: 'provider' },
      };
    },
  }));

  const { codexProjectForCwd } = await import('../lib/engines/codex-project');
  const { cwdToSlug } = await import('../lib/sessions');
  const realEngines = await import('../lib/engines');
  const engines = new Map<EngineKind, any>();
  const fixtureEngine = (provider: EngineKind) => {
    const existing = engines.get(provider);
    if (existing) return existing;
    const engine = {
      kind: provider,
      listProjects: () => [],
      getProjectDirectory: () => workspace,
      readSession: () => ({ title: 'Fixture', messages: [], activeTurn: false }),
      runTurn: async (input: RunTurnInput): Promise<RunTurnResult> => {
        captures.push({ provider, input });
        const sessionId = input.sessionId || `${provider}-minted-session`;
        if (provider === 'codex' && !input.sessionId) {
          input.control?.onSessionIdentified?.(sessionId);
          input.control?.onSessionResumable?.(sessionId);
        }
        return {
          sessionId,
          slug: provider === 'codex' && !input.sessionId ? codexProjectForCwd(input.cwd || workspace).slug : 'fixture',
          reply: `reply-${captures.length}`,
        };
      },
    };
    engines.set(provider, engine);
    return engine;
  };
  mock.module('../lib/engines', () => ({
    ...realEngines,
    getEngine: (provider?: string | null) => fixtureEngine(realEngines.normalizeEngineKind(provider) || 'claude'),
  }));

  // Drive the route-owned retry closure twice without provider/network waits.
  const realUsageLimit = await import('../lib/usage-limit-continuation');
  mock.module('../lib/usage-limit-continuation', () => ({
    ...realUsageLimit,
    runWithUsageLimitAutoContinue: async (options: any) => {
      const attempts = String(options.initialPrompt).includes('[retry]') ? 2 : 1;
      let result: RunTurnResult | undefined;
      for (let index = 0; index < attempts; index += 1) {
        result = await options.runAttempt(options.initialPrompt, () => {});
      }
      return result!;
    },
  }));

  // Drive the route-owned goal continuation closure twice. This mock only
  // schedules calls; model/Fast derivation and engine input remain production.
  mock.module('../lib/goal-loop', () => ({
    handleGoalAwareTurn: async (options: any) => {
      let result = await options.runTurn(options.initialPrompt);
      if (String(options.message).includes('[goal-repeat]')) result = await options.runTurn('goal continuation [retry]');
      options.send({ type: 'done', reply: result.reply, sessionId: result.sessionId, slug: result.slug });
    },
  }));

  const [newRoute, existingRoute] = await Promise.all([
    import('../app/api/session/new/route'),
    import('../app/api/session/[slug]/[sessionId]/route'),
  ]);

  async function invokeNew(provider: 'claude' | 'codex', voice: boolean, message = 'fixture message', cwd = workspace) {
    const response = await newRoute.POST(new Request(`http://127.0.0.1:3000/api/session/new?provider=${provider}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, message, cwd, model: catalogs[provider].activeModel, permissionMode: 'full', voice }),
    }));
    assert.equal(response.status, 200, await response.clone().text());
    const body = await response.text();
    assert.match(body, /"type":"done"/, body);
    return body;
  }

  async function invokeExisting(provider: 'claude' | 'codex', voice: boolean, message = 'fixture message') {
    const response = await existingRoute.POST(
      new Request(`http://127.0.0.1:3000/api/session/fixture/${provider}-existing?provider=${provider}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, message, model: catalogs[provider].activeModel, permissionMode: 'full', voice }),
      }),
      { params: Promise.resolve({ slug: 'fixture', sessionId: `${provider}-existing` }) },
    );
    assert.equal(response.status, 200, await response.clone().text());
    const body = await response.text();
    assert.match(body, /"type":"done"/, body);
  }

  const captureRange = async (run: () => Promise<unknown>) => {
    const start = captures.length;
    await run();
    return captures.slice(start);
  };

  const claudeOrdinary = await captureRange(() => invokeNew('claude', false, 'ordinary [goal-repeat] [retry]'));
  assert.equal(claudeOrdinary.length, 4, 'goal continuation and retry must each reuse the request Fast snapshot');
  assert(claudeOrdinary.every(({ input }) => input.model === 'opus'
    && input.fastMode?.provider === 'claude' && input.fastMode.enabled === true));

  const claudeVoice = await captureRange(() => invokeNew('claude', true));
  assert.equal(claudeVoice.length, 1);
  assert.equal(claudeVoice[0].input.model, 'opus');
  assert.deepEqual(claudeVoice[0].input.fastMode, { provider: 'claude', enabled: true });

  const groupedBody = await invokeNew('codex', false, 'grouped chat identity', codexChatWorkspace);
  const groupedEvents = groupedBody.trim().split('\n').map((line) => JSON.parse(line));
  const groupedSlug = codexProjectForCwd(codexChatWorkspace).slug;
  assert.notEqual(groupedSlug, cwdToSlug(codexChatWorkspace), 'fixture must exercise Codex child-chat grouping');
  for (const type of ['turn', 'session_identified', 'done']) {
    assert.equal(groupedEvents.find((event) => event.type === type)?.slug, groupedSlug,
      `${type} must publish the durable Codex project slug`);
  }

  const codexOrdinary = await captureRange(() => invokeExisting('codex', false, 'ordinary [goal-repeat] [retry]'));
  assert.equal(codexOrdinary.length, 4, 'resumed goal continuation and retry must reuse the exact tier');
  assert(codexOrdinary.every(({ input }) => input.model === 'gpt-5.4'
    && input.fastMode?.provider === 'codex' && input.fastMode.serviceTier === 'provider-priority'));

  const codexVoice = await captureRange(() => invokeExisting('codex', true));
  assert.equal(codexVoice.length, 1);
  assert.equal(codexVoice[0].input.model, 'gpt-5.4');
  assert.deepEqual(codexVoice[0].input.fastMode, { provider: 'codex', serviceTier: 'provider-priority' });

  console.log('PASS: new/resumed session routes derive Fast from final voice model and reuse the request snapshot for goal/retry calls');
} finally {
  os.homedir = originalHomedir;
  if (previousProjectDir === undefined) delete process.env.CORTEX_PROJECT_DIR;
  else process.env.CORTEX_PROJECT_DIR = previousProjectDir;
  if (previousDataDir === undefined) delete process.env.CORTEX_DATA_DIR;
  else process.env.CORTEX_DATA_DIR = previousDataDir;
  fs.rmSync(root, { recursive: true, force: true });
}
