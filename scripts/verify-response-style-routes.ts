import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// This verifier exercises the real existing-session POST command branch with
// deterministic provider seams. It never starts a provider or reads a user
// transcript; all Cortex state and installed packages live below this temp root.
// @ts-expect-error Bun's verifier-only module has no project ambient types.
const { mock } = await import('bun:test');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-response-style-routes-'));
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_APPS_ROOT = path.join(root, 'appstore');

let nativeCollision = false;
let builderActive = false;
let persistedTurnActive = false;
const validSessionId = 'session-1';
const validSlug = 'project-a';

function writeStyle(appId: string, styleId: string, title: string, command = styleId) {
  const current = path.join(process.env.CORTEX_APPS_ROOT!, appId, 'current');
  fs.mkdirSync(path.join(current, 'skills', styleId), { recursive: true });
  fs.writeFileSync(path.join(current, 'cortex-app.json'), JSON.stringify({
    schemaVersion: 1,
    id: appId,
    name: title,
    kind: 'addon',
    version: '0.1.0',
    cortexApiRange: '>=1.6 <2',
    install: { strategy: 'package-only' },
    surfaces: {
      settings: false,
      responseStyles: [{
        id: styleId,
        title,
        entry: `skills/${styleId}/SKILL.md`,
        activation: 'installed',
        command,
        normalAliases: command === 'i-have-adhd' ? ['normal mode', 'stop adhd mode'] : [],
      }],
    },
    permissions: [],
  }));
  fs.writeFileSync(path.join(current, 'skills', styleId, 'SKILL.md'), `Use ${title} formatting.`);
  fs.writeFileSync(path.join(process.env.CORTEX_APPS_ROOT!, appId, 'install-state.json'), JSON.stringify({
    schemaVersion: 1,
    id: appId,
    status: 'installed',
  }));
}

try {
  writeStyle('i-have-adhd', 'i-have-adhd', 'ADHD-friendly');
  writeStyle('other-style', 'other-style', 'Other style');

  const engines = await import('../lib/engines');
  mock.module('../lib/engines', () => ({
    ...engines,
    getEngine: () => ({
      getProjectDirectory: () => '/tmp/project-a',
      readSession: (_slug: string, sessionId: string) => {
        if (sessionId === 'missing') throw Object.assign(new Error('Session not found'), { status: 404 });
        if (sessionId !== validSessionId) throw new Error('Provider reader failed');
        return { activeTurn: persistedTurnActive, messages: [] };
      },
    }),
  }));
  mock.module('../lib/engines/codex', () => ({
    codexSessionMatchesSlug: (slug: string, sessionId: string) =>
      sessionId === validSessionId && (slug === validSlug || slug === 'captured-project'),
  }));
  mock.module('../lib/skills', () => ({
    listSkills: () => nativeCollision ? [{ name: 'i-have-adhd' }] : [],
  }));
  mock.module('../lib/cortex-builder-mcp', () => ({
    cortexBuilderEnabledForCwd: () => builderActive,
    builderSystemPromptForCwd: () => '',
  }));

  const { POST } = await import('../app/api/session/[slug]/[sessionId]/route');
  const { setDefaultResponseStyle } = await import('../lib/response-style/settings');
  const { getScopedSessionSettings, setScopedSessionSettings } = await import('../lib/session-settings');
  const { sessionCatalogHomeIdentity } = await import('../lib/session-catalog/service');
  const { registerActiveTurn } = await import('../lib/turn-control-registry');
  const { handleSteerRequest } = await import('../lib/steering-api');
  const { parseResponseStyleCommand } = await import('../lib/response-style/commands');
  const skillsRoute = await import('../app/api/skills/route');

  const failures: string[] = [];
  async function check(name: string, run: () => Promise<void> | void) {
    try {
      await run();
      console.log(`PASS: ${name}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${name}: ${message}`);
      console.error(`FAIL: ${name}: ${message}`);
    }
  }

  async function send(
    message: string,
    options: { provider?: string; slug?: string; sessionId?: string; voice?: boolean; surface?: string } = {},
  ) {
    const provider = options.provider ?? 'claude';
    const response = await POST(
      new Request(`http://127.0.0.1:3100/api/session/${options.slug ?? validSlug}/${options.sessionId ?? validSessionId}?provider=${provider}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, provider, ...(options.voice ? { voice: true } : {}), ...(options.surface ? { surface: options.surface } : {}) }),
      }),
      { params: Promise.resolve({ slug: options.slug ?? validSlug, sessionId: options.sessionId ?? validSessionId }) },
    );
    return { response, text: await response.text() };
  }

  setDefaultResponseStyle({ appId: 'i-have-adhd', styleId: 'i-have-adhd' });
  const identity = (provider: 'claude' | 'codex' | 'kimi' = 'claude', sessionId = validSessionId) => ({
    provider,
    providerHomeKey: sessionCatalogHomeIdentity(provider),
    sessionId,
  });
  for (const provider of ['claude', 'codex', 'kimi'] as const) {
    setScopedSessionSettings(identity(provider), { responseStyleOverride: 'inherit' });
  }

  await check('status reports the effective installed default', async () => {
    setScopedSessionSettings(identity(), { responseStyleOverride: 'inherit' });
    const { response, text } = await send('/i-have-adhd status');
    assert.equal(response.status, 200);
    assert.match(text, /Response style: ADHD-friendly\./);
  });

  await check('normal alias stores a conversation override', async () => {
    const { response } = await send('normal mode');
    assert.equal(response.status, 200);
    assert.equal(getScopedSessionSettings(identity()).responseStyleOverride, 'normal');
  });

  await check('on selects an explicit installed style when another default is active', async () => {
    setDefaultResponseStyle({ appId: 'other-style', styleId: 'other-style' });
    setScopedSessionSettings(identity(), { responseStyleOverride: 'inherit' });
    const { response } = await send('/i-have-adhd on');
    assert.equal(response.status, 200);
    assert.deepEqual(getScopedSessionSettings(identity()).responseStyleOverride, { appId: 'i-have-adhd', styleId: 'i-have-adhd' });
  });

  await check('invalid command arguments do not mutate session state', async () => {
    setScopedSessionSettings(identity(), { responseStyleOverride: 'inherit' });
    const { response } = await send('/i-have-adhd enable');
    assert.equal(response.status, 400);
    assert.equal(getScopedSessionSettings(identity()).responseStyleOverride, 'inherit');
  });

  await check('a same-name native skill returns a collision instead of double invocation', async () => {
    nativeCollision = true;
    const { response, text } = await send('/i-have-adhd on');
    assert.equal(response.status, 400);
    assert.match(text, /also a native skill/);
    const discovery = await skillsRoute.GET(new Request('http://127.0.0.1:3100/api/skills?provider=codex'));
    const payload = await discovery.json() as { skills: Array<{ name: string }>; responseStyles: Array<{ commandName: string }> };
    assert.equal(payload.skills.filter((skill) => skill.name === 'i-have-adhd').length, 1);
    assert.equal(payload.responseStyles.filter((style) => style.commandName === 'i-have-adhd').length, 1);
    nativeCollision = false;
  });

  await check('forged Codex slug is rejected before the provider reader can accept it', async () => {
    const { response } = await send('/i-have-adhd status', { provider: 'codex', slug: 'forged-project' });
    assert.equal(response.status, 404);
  });

  await check('validated Codex catalog alias is accepted by session controls', async () => {
    const { response } = await send('/i-have-adhd status', { provider: 'codex', slug: 'captured-project' });
    assert.notEqual(response.status, 404);
  });

  await check('a nonexistent session is rejected', async () => {
    const { response } = await send('/i-have-adhd status', { provider: 'claude', sessionId: 'missing' });
    assert.equal(response.status, 404);
  });

  await check('an unexpected provider-reader failure remains a server error', async () => {
    const { response } = await send('/i-have-adhd status', { provider: 'claude', sessionId: 'damaged' });
    assert.equal(response.status, 500);
  });

  await check('unsupported providers cannot change response style', async () => {
    const { response } = await send('/i-have-adhd status', { provider: 'kimi' });
    assert.equal(response.status, 409);
  });

  await check('voice, Builder, and HUD surfaces cannot change response style', async () => {
    assert.equal((await send('/i-have-adhd status', { voice: true })).response.status, 409);
    builderActive = true;
    assert.equal((await send('/i-have-adhd status')).response.status, 409);
    builderActive = false;
    assert.equal((await send('/i-have-adhd status', { surface: 'chat-hud' })).response.status, 409);
  });

  await check('persisted and in-memory active turns reject response-style commands', async () => {
    persistedTurnActive = true;
    assert.equal((await send('/i-have-adhd status', { provider: 'codex' })).response.status, 409);
    persistedTurnActive = false;
    const turn = registerActiveTurn({ turnId: 'route-style-busy', provider: 'codex', sessionId: validSessionId });
    try {
      assert.equal((await send('/i-have-adhd status', { provider: 'codex' })).response.status, 409);
    } finally {
      turn.finish('completed');
    }
  });

  await check('steering rejects style controls without consuming ordinary steering', async () => {
    const turn = registerActiveTurn({ turnId: 'route-style-steer', provider: 'codex', sessionId: validSessionId });
    try {
      const styleResponse = await handleSteerRequest(new Request('http://127.0.0.1:3100/api/session/steer', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ turnId: 'route-style-steer', clientMessageId: 'style-control', message: '/i-have-adhd off' }),
      }));
      assert.equal(styleResponse.status, 409);
      const ordinaryResponse = await handleSteerRequest(new Request('http://127.0.0.1:3100/api/session/steer', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ turnId: 'route-style-steer', clientMessageId: 'ordinary-steer', message: 'Continue with the next item.' }),
      }));
      assert.equal(ordinaryResponse.status, 202);
    } finally {
      turn.finish('completed');
    }
  });

  await check('a longer same-prefix native command is not treated as a style command', () => {
    nativeCollision = true;
    try {
      assert.equal(parseResponseStyleCommand('/i-have-adhd-other', 'codex'), null);
    } finally {
      nativeCollision = false;
    }
  });

  await check('two installed styles with one command cannot select an arbitrary first style', async () => {
    writeStyle('command-clone', 'clone-style', 'Clone style', 'i-have-adhd');
    setScopedSessionSettings(identity(), { responseStyleOverride: 'inherit' });
    const { response } = await send('/i-have-adhd on');
    assert.equal(response.status, 400);
    assert.equal(getScopedSessionSettings(identity()).responseStyleOverride, 'inherit');
  });

  if (failures.length) throw new Error(`Response-style route verification failed:\n${failures.join('\n')}`);
  console.log('PASS: response-style existing-session command routes');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
