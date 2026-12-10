import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-delete-idempotency-'));
const home = path.join(root, 'home');
const state = path.join(root, 'state');
const project = path.join(root, 'project');
const originalHome = os.homedir;
const originalProjectDir = process.env.CORTEX_PROJECT_DIR;
const originalCatalogRoot = process.env.CORTEX_SESSION_CATALOG_TEST_ROOT;

os.homedir = () => home;
process.env.CORTEX_PROJECT_DIR = state;
process.env.CORTEX_SESSION_CATALOG_TEST_ROOT = state;
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(state, { recursive: true });
fs.mkdirSync(project, { recursive: true });

try {
  const [route, engines, catalog, settings, displayNames, pins] = await Promise.all([
    import('../app/api/session/[slug]/[sessionId]/route'),
    import('../lib/engines'),
    import('../lib/session-catalog/service'),
    import('../lib/session-settings'),
    import('../lib/display-names'),
    import('../lib/session-pins'),
  ]);

  const provider = 'codex' as const;
  const slug = project.replace(/[^a-zA-Z0-9]/g, '-');
  const homeIdentity = catalog.sessionCatalogHomeIdentity(provider);
  const engine = engines.getEngine(provider);
  const originalDelete = engine.deleteSession;

  assert.ok(originalDelete, 'Codex must support session deletion');

  const identity = (sessionId: string) => ({ provider, providerHomeKey: homeIdentity, sessionId } as const);
  const params = (sessionId: string) => ({ params: Promise.resolve({ slug, sessionId }) });
  const endpoint = (sessionId: string) => `http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${encodeURIComponent(sessionId)}?provider=${provider}`;
  function seed(sessionId: string): void {
    settings.setScopedSessionSettings(identity(sessionId), { obsidian: true });
    displayNames.setSessionDisplayName(provider, slug, sessionId, `Alias ${sessionId}`);
    pins.setSessionPinned(provider, slug, sessionId, true);
  }

  function assertRetained(sessionId: string): void {
    assert.equal(settings.getScopedSessionSettings(identity(sessionId)).obsidian, true);
    assert.equal(displayNames.readSessionDisplayName(provider, slug, sessionId), `Alias ${sessionId}`);
    assert.ok(pins.readSessionPins(provider).some((pin) => pin.slug === slug && pin.sessionId === sessionId));
  }

  function assertPruned(sessionId: string): void {
    assert.equal(settings.getScopedSessionSettings(identity(sessionId)).obsidian, false);
    assert.equal(displayNames.readSessionDisplayName(provider, slug, sessionId), null);
    assert.ok(!pins.readSessionPins(provider).some((pin) => pin.slug === slug && pin.sessionId === sessionId));
  }

  async function deleteWith(sessionId: string, error: Error & { code?: string; status?: number }): Promise<Response> {
    engine.deleteSession = () => { throw error; };
    return route.DELETE(new Request(endpoint(sessionId), { method: 'DELETE' }), params(sessionId));
  }

  try {
    const enoentId = '00000000-0000-4000-8000-000000000101';
    seed(enoentId);
    const enoent = await deleteWith(enoentId, Object.assign(new Error('provider file disappeared'), { code: 'ENOENT' }));
    assert.equal(enoent.status, 200, 'ENOENT is an idempotent delete');
    assert.deepEqual(await enoent.json(), { ok: true, refreshed: true });
    assertPruned(enoentId);

    const missingId = '00000000-0000-4000-8000-000000000102';
    seed(missingId);
    const missing = await deleteWith(missingId, Object.assign(new Error('Not found'), { status: 404 }));
    assert.equal(missing.status, 200, 'provider 404 is an idempotent delete');
    assert.deepEqual(await missing.json(), { ok: true, refreshed: true });
    assertPruned(missingId);

    const realErrors: ReadonlyArray<readonly [string, Error & { code?: string; status?: number }]> = [
      ['103', Object.assign(new Error('permission denied'), { code: 'EACCES' })],
      ['104', Object.assign(new Error('Unlock first'), { status: 423 })],
      ['105', Object.assign(new Error('Provider owns this session'), { status: 409 })],
    ];
    for (const [suffix, error] of realErrors) {
      const sessionId = `00000000-0000-4000-8000-000000000${suffix}`;
      seed(sessionId);
      const failed = await deleteWith(sessionId, error);
      assert.equal(failed.status, 500, `${error.message} remains a delete failure`);
      assertRetained(sessionId);
    }
  } finally {
    engine.deleteSession = originalDelete;
  }

  console.log('Session delete idempotency verification passed');
} finally {
  os.homedir = originalHome;
  if (originalProjectDir === undefined) delete process.env.CORTEX_PROJECT_DIR;
  else process.env.CORTEX_PROJECT_DIR = originalProjectDir;
  if (originalCatalogRoot === undefined) delete process.env.CORTEX_SESSION_CATALOG_TEST_ROOT;
  else process.env.CORTEX_SESSION_CATALOG_TEST_ROOT = originalCatalogRoot;
  fs.rmSync(root, { recursive: true, force: true });
}
