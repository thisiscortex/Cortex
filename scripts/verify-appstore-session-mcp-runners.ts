import assert from 'node:assert/strict';
// @ts-expect-error Bun's verifier-only module has no project ambient types.
const { mock } = await import('bun:test');
import type { AppServerTurnInput } from '../lib/engines/codex-app-server';

// Only launched by verify-appstore-session-mcp, against its disposable installed app.
assert(process.env.CORTEX_APPS_ROOT && process.env.CORTEX_DATA_DIR && process.env.CORTEX_PROJECT_DIR,
  'Run this fixture through verify:appstore-session-mcp to isolate all state.');

const transport = await import('../lib/engines/codex-app-server');
const captured: AppServerTurnInput[] = [];
mock.module('../lib/engines/codex-app-server', () => ({
  ...transport,
  runAppServerTurn: async (input: AppServerTurnInput) => {
    captured.push(input);
    return { sessionId: input.sessionId || 'fixture-new-thread', reply: 'fixture reply' };
  },
}));
const auth = await import('../lib/codex-cli-auth');
mock.module('../lib/codex-cli-auth', () => ({ ...auth, ensureCodexCliLoggedIn: () => {} }));
const paths = await import('../lib/paths');
mock.module('../lib/paths', () => ({ ...paths, findCodexBin: () => '/fixture/no-provider-process' }));
const config = await import('../lib/meta-model-api/config');
mock.module('../lib/meta-model-api/config', () => ({
  ...config,
  metaModelApiFeatureEnabled: () => true,
  readMetaApiCredential: () => ({ key: 'fixture-only' }),
}));
mock.module('../lib/meta-model-api/access-mode', () => ({ metaAccessMode: () => 'api' }));
mock.module('../lib/meta-model-api/proxy', () => ({
  ensureMetaCredentialProxy: async () => ({ capability: 'fixture-only', origin: 'http://127.0.0.1:1' }),
}));

const { codexEngine } = await import('../lib/engines/codex');
const { metaEngine } = await import('../lib/engines/meta');
for (const engine of [codexEngine, metaEngine]) {
  for (const sessionId of [undefined, 'fixture-resumed-thread']) {
    for (const optedIn of [false, true]) {
      await engine.runTurn({
        cwd: process.env.CORTEX_PROJECT_DIR,
        prompt: 'session MCP fixture',
        model: engine.kind === 'meta' ? 'muse-spark-fixture' : 'gpt-fixture',
        sessionId,
        appMcps: optedIn ? ['session-mcp-fixture'] : undefined,
        permissionMode: 'plan',
      });
      const input = captured.at(-1)!;
      const fixture = input.appMcps?.find((spec) => spec.appId === 'session-mcp-fixture');
      assert.equal(Boolean(fixture), optedIn,
        `${engine.kind} ${sessionId ? 'resumed' : 'new'} runner must forward the session MCP opt-in`);
      if (fixture) {
        assert.equal(fixture.env.CORTEX_ENGINE_KIND, engine.kind);
        assert.equal(fixture.env.CORTEX_PERMISSION_MODE, 'plan');
        assert.equal(fixture.required, true);
        assert.equal(fixture.startupTimeoutSec, 30);
        assert.equal(fixture.toolTimeoutSec, 450);
      }
    }
  }
}
assert.equal(captured.length, 8);
console.log('Session MCP engine runners OK — Codex/Meta new/resumed opt-in and default-off plumbing.');
