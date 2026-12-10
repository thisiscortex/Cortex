#!/usr/bin/env bun
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-fast-mode-'));
const settingsFile = path.join(stateRoot, 'settings.json');
const previousProjectDir = process.env.CORTEX_PROJECT_DIR;
process.env.CORTEX_PROJECT_DIR = stateRoot;

function source(relative: string): string {
  return fs.readFileSync(path.join(repoRoot, relative), 'utf8');
}

function assertOrdered(text: string, labels: Array<[string, string]>): void {
  let previous = -1;
  for (const [label, needle] of labels) {
    const index = text.indexOf(needle);
    assert(index >= 0, `${label} anchor is missing`);
    assert(index > previous, `${label} must follow the previous Fast-mode anchor`);
    previous = index;
  }
}

try {
  const [{ ENGINE_KINDS }, settingsModule, configModule, fastModeModule] = await Promise.all([
    import('../lib/engines/types'),
    import('../lib/settings'),
    import('../lib/agent-config'),
    import('../lib/agent-fast-mode'),
  ]);
  const { loadSettings, normalizeAgentFastModeByProvider, saveSettings } = settingsModule;
  const { sanitizeAgentFastModeCapability, sanitizeProviderFastModeCapability } = configModule;
  const { resolveFastModeTurnConfig } = fastModeModule;

  // Missing/corrupt/legacy state always migrates to an isolated, provider-total Off map.
  assert.deepEqual(loadSettings().agentFastModeByProvider, Object.fromEntries(ENGINE_KINDS.map((provider) => [provider, false])));
  fs.writeFileSync(settingsFile, '{not-json');
  assert.deepEqual(loadSettings().agentFastModeByProvider, Object.fromEntries(ENGINE_KINDS.map((provider) => [provider, false])));
  fs.writeFileSync(settingsFile, JSON.stringify({
    agentFastModeByProvider: {
      claude: true,
      codex: false,
      meta: true,
      local: true,
      antigravity: 'true',
      unknown: true,
    },
  }));
  assert.deepEqual(loadSettings().agentFastModeByProvider, {
    claude: true,
    codex: false,
    meta: false,
    local: false,
    antigravity: false,
    grok: false,
    kimi: false,
  });
  assert.deepEqual(normalizeAgentFastModeByProvider(null), Object.fromEntries(ENGINE_KINDS.map((provider) => [provider, false])));
  assert.deepEqual(normalizeAgentFastModeByProvider([]), Object.fromEntries(ENGINE_KINDS.map((provider) => [provider, false])));

  const saved = saveSettings({
    ...loadSettings(),
    agentFastModeByProvider: {
      claude: false,
      codex: true,
      meta: true,
      local: true,
      antigravity: true,
      grok: true,
      kimi: true,
    },
  });
  assert.deepEqual(saved.agentFastModeByProvider, {
    claude: false,
    codex: true,
    meta: false,
    local: false,
    antigravity: false,
    grok: false,
    kimi: false,
  });
  assert.deepEqual(loadSettings().agentFastModeByProvider, saved.agentFastModeByProvider, 'Fast preference must round-trip');

  const settingsRouteModule = await import('../app/api/settings/route');
  const patchSettings = (body: unknown) => settingsRouteModule.PATCH(new Request('http://cortex.test/api/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));
  assert.equal((await patchSettings({ agentFastModeByProvider: null })).status, 400);
  assert.equal((await patchSettings({ agentFastModeByProvider: { claude: 'true' } })).status, 400);
  assert.equal((await patchSettings({ agentFastModeByProvider: { meta: true } })).status, 409);
  const safeOffResponse = await patchSettings({ agentFastModeByProvider: { claude: false, meta: false } });
  assert.equal(safeOffResponse.status, 200, 'Off must remain safe for supported and unsupported providers');
  const afterPartialPatch = await safeOffResponse.json();
  assert.equal(afterPartialPatch.agentFastModeByProvider.claude, false);
  assert.equal(afterPartialPatch.agentFastModeByProvider.codex, true, 'partial PATCH must not overwrite another provider');

  // Provider capability data is bounded before either renderer or turn resolver sees it.
  assert.deepEqual(sanitizeAgentFastModeCapability({ description: '  Fast\nmode  ' }), { description: 'Fast mode' });
  assert.deepEqual(
    sanitizeAgentFastModeCapability({ description: '2x speed', serviceTier: 'priority.v2' }),
    { description: '2x speed', serviceTier: 'priority.v2' },
  );
  for (const malformed of [
    null,
    [],
    {},
    { description: '' },
    { description: 'x'.repeat(241) },
    { description: 'Fast', serviceTier: '' },
    { description: 'Fast', serviceTier: '../priority' },
    { description: 'Fast', serviceTier: 'x'.repeat(65) },
  ]) assert.equal(sanitizeAgentFastModeCapability(malformed), undefined);
  assert.deepEqual(
    sanitizeProviderFastModeCapability('claude', { description: 'Claude Fast', serviceTier: 'must-not-reach-renderer' }),
    { description: 'Claude Fast' },
  );
  assert.deepEqual(
    sanitizeProviderFastModeCapability('codex', { description: 'Codex Fast', serviceTier: 'priority' }),
    { description: 'Codex Fast', serviceTier: 'priority' },
  );
  assert.equal(sanitizeProviderFastModeCapability('codex', { description: 'Missing tier' }), undefined);
  assert.equal(sanitizeProviderFastModeCapability('codex', { description: 'Bad tier', serviceTier: '../priority' }), undefined);
  for (const provider of ['meta', 'local', 'antigravity', 'grok', 'kimi'] as const) {
    assert.equal(sanitizeProviderFastModeCapability(provider, { description: 'No Fast', serviceTier: 'priority' }), undefined);
  }

  const model = (value: string, fastMode?: { description: string; serviceTier?: string }) => ({
    value,
    label: value,
    contextWindow: 200_000,
    reasoningLevels: ['medium' as const],
    defaultReasoning: 'medium' as const,
    ...(fastMode ? { fastMode } : {}),
  });
  const claudeModels = [model('opus', { description: 'Claude Fast' }), model('sonnet')];
  const codexModels = [model('gpt-native', { description: 'Codex Fast', serviceTier: 'provider-priority' }), model('gpt-standard')];

  assert.deepEqual(resolveFastModeTurnConfig({ provider: 'claude', model: 'opus', enabled: true, models: claudeModels }), {
    provider: 'claude', enabled: true,
  });
  assert.deepEqual(resolveFastModeTurnConfig({ provider: 'claude', model: 'opus', enabled: false, models: claudeModels }), {
    provider: 'claude', enabled: false,
  });
  assert.deepEqual(resolveFastModeTurnConfig({ provider: 'claude', model: 'sonnet', enabled: true, models: claudeModels }), {
    provider: 'claude', enabled: false,
  }, 'final unsupported Claude model must fail closed without changing the saved preference');
  assert.equal(resolveFastModeTurnConfig({ provider: 'claude', model: 'sonnet', enabled: true, models: [model('sonnet')] }), undefined,
    'an unverified Claude catalog must preserve older CLI behavior');
  assert.deepEqual(resolveFastModeTurnConfig({ provider: 'codex', model: 'gpt-native', enabled: true, models: codexModels }), {
    provider: 'codex', serviceTier: 'provider-priority',
  });
  assert.deepEqual(resolveFastModeTurnConfig({ provider: 'codex', model: 'gpt-native', enabled: false, models: codexModels }), {
    provider: 'codex', serviceTier: 'default',
  });
  assert.deepEqual(resolveFastModeTurnConfig({ provider: 'codex', model: 'gpt-standard', enabled: true, models: codexModels }), {
    provider: 'codex', serviceTier: 'default',
  }, 'missing Codex capability must fail closed to Standard');
  assert.equal(resolveFastModeTurnConfig({ provider: 'codex', model: 'gpt-standard', enabled: true, models: [model('gpt-standard')] }), undefined,
    'an unverified Codex catalog must preserve older app-server behavior');
  assert.equal(resolveFastModeTurnConfig({
    provider: 'codex',
    model: 'chatgpt-web/gpt-test',
    enabled: true,
    models: [model('chatgpt-web/gpt-test', { description: 'bad fixture', serviceTier: 'priority' })],
  }), undefined, 'ChatGPT Web must never receive a native Codex tier');
  for (const provider of ['meta', 'local', 'antigravity', 'grok', 'kimi'] as const) {
    assert.equal(resolveFastModeTurnConfig({ provider, model: 'fixture', enabled: true, models: [model('fixture')] }), undefined);
  }

  const settingsRoute = source('app/api/settings/route.ts');
  assert.match(settingsRoute, /agentFastModeByProvider must be an object/);
  assert.match(settingsRoute, /agentFastModeByProvider\.\$\{provider\} must be a boolean/);
  assert.match(settingsRoute, /provider !== 'claude' && provider !== 'codex'/);
  assert.match(settingsRoute, /getSelectableAgentModelCatalog\(provider\)/);
  assert.match(settingsRoute, /if \(!selected\?\.fastMode\)/);
  assertOrdered(settingsRoute, [
    ['model validation', "if ('agentModelByProvider' in body)"],
    ['Fast validation', "if ('agentFastModeByProvider' in body)"],
  ]);

  for (const routePath of ['app/api/session/new/route.ts', 'app/api/session/[slug]/[sessionId]/route.ts']) {
    const route = source(routePath);
    assertOrdered(route, [
      ['voice policy', 'applyVoiceModelPolicy({'],
      ['Fast resolver', 'const fastMode = resolveFastModeTurnConfig({'],
      ['engine Fast config', 'fastMode,'],
    ]);
    assert.match(route, /enabled: settings\.agentFastModeByProvider\[providerKind\]/);
  }
  const newRoute = source('app/api/session/new/route.ts');
  const digestStart = newRoute.indexOf('sessionForkFirstSendRequestDigest({');
  const digestEnd = newRoute.indexOf('const claim = claimSessionForkFirstSend', digestStart);
  assert(digestStart >= 0 && digestEnd > digestStart);
  assert.match(newRoute.slice(digestStart, digestEnd), /execution:[\s\S]*fastMode,/,
    'fork dispatch digest must bind Fast mode before first send');

  const claude = source('lib/engines/claude.ts');
  assert.match(claude, /if \(fastMode\?\.provider === 'claude'\) turnSettings\.fastMode = fastMode\.enabled/);
  assert.match(claude, /streamArgs\.push\('--settings', claudeTradingSkillSettings\(prompt, JSON\.stringify\(turnSettings\)\)\)/);
  const compactStart = claude.indexOf('export async function compactClaudeTurn');
  const compactEnd = claude.indexOf('function claudeStreamErrorMessage', compactStart);
  assert(compactStart >= 0 && compactEnd > compactStart);
  assert.doesNotMatch(claude.slice(compactStart, compactEnd), /fastMode/,
    'Claude context compaction must remain outside Cortex Fast mode');

  const codex = source('lib/engines/codex-app-server.ts');
  const turnStart = codex.indexOf("await client.request('turn/start'");
  assert(turnStart >= 0);
  assert.match(codex.slice(turnStart, turnStart + 1_500), /serviceTierForTurn: fastMode\.serviceTier/);
  assert.doesNotMatch(codex.slice(0, turnStart), /serviceTierForTurn/,
    'Codex tier must not enter pool, initialize, thread/start, or thread/resume');
  assert.match(codex.slice(turnStart, turnStart + 1_500), /provider === 'codex'/);
  const local = source('lib/engines/local.ts');
  assert.doesNotMatch(local, /fastMode/, 'Local runner must not forward Cortex Fast mode to the shared app-server');

  const catalog = source('lib/agent-models.ts');
  const baseCatalogStart = catalog.indexOf('export async function getAgentModelCatalog');
  const selectableStart = catalog.indexOf('export async function getSelectableAgentModelCatalog');
  assert(baseCatalogStart >= 0 && selectableStart > baseCatalogStart);
  assert.doesNotMatch(catalog.slice(baseCatalogStart, selectableStart), /getFastModeCapabilityProbe/,
    'base/strict consumers must not trigger chat-only Fast probes');
  assert.match(catalog.slice(selectableStart), /Promise\.all\([\s\S]*getAgentModelCatalog\(provider\)[\s\S]*getFastModeCapabilityProbe\(provider\)/);
  assert.match(catalog, /timeout: 7_500/);
  assert.match(catalog, /timeout: 15_000/);
  assert.match(catalog, /fastModeCapabilityCache/);
  assert.match(catalog, /fastModeCapabilityRequests/);

  const control = source('components/session-workspace/FastModeControl.tsx');
  assert.match(control, /aria-pressed=\{enabled\}/);
  assert.match(control, /disabled=\{disabled\}/);
  const workspace = source('components/SessionsApp.tsx');
  assert.match(workspace, /operation: 'fastMode'/);
  assert.match(workspace, /previousFastMode/);
  assert.match(workspace, /agentModelSelectionVersionRef\.current\[provider\] !== selectionVersion/);
  const popup = source('components/chat-popup/usePopupControls.ts');
  assert.match(popup, /const previous = fastModeByProvider\[target\.provider\] === true/);
  assert.match(popup, /setFastModeByProvider\(current => \(\{ \.\.\.current, \[target\.provider\]: previous \}\)\)/);
  assert.match(popup, /request !== version\.current \|\| savingRef\.current/);

  const translationKeys = ['fastMode', 'fastModeEnable', 'fastModeDisable', 'fastModeCaveat', 'savingFastMode', 'fastModeSaveError'];
  const translations = ['en', 'vi', 'fr'].map((locale) => JSON.parse(source(`messages/${locale}.json`)).sessionWorkspace);
  for (const key of translationKeys) {
    for (const [index, messages] of translations.entries()) {
      assert.equal(typeof messages[key], 'string', `${['en', 'vi', 'fr'][index]}.${key} must exist`);
      assert(messages[key].trim(), `${['en', 'vi', 'fr'][index]}.${key} must not be empty`);
    }
  }

  console.log('PASS: Fast mode settings, capability, final-model, route, transport, UI and localization contracts');
} finally {
  if (previousProjectDir === undefined) delete process.env.CORTEX_PROJECT_DIR;
  else process.env.CORTEX_PROJECT_DIR = previousProjectDir;
  fs.rmSync(stateRoot, { recursive: true, force: true });
}
