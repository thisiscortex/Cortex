import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-catalog-watch-state-'));
const providerRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-catalog-watch-provider-'));
const previous = {
  state: process.env.CORTEX_PROJECT_DIR,
  mode: process.env.CORTEX_SESSION_CATALOG_TEST_MODE,
  root: process.env.CORTEX_SESSION_CATALOG_TEST_ROOT,
};
process.env.CORTEX_PROJECT_DIR = stateRoot;
process.env.CORTEX_SESSION_CATALOG_TEST_MODE = '1';
process.env.CORTEX_SESSION_CATALOG_TEST_ROOT = providerRoot;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  const sessionsRoot = path.join(providerRoot, 'codex', 'sessions');
  const sessions = path.join(sessionsRoot, '2026', '09');
  fs.mkdirSync(sessions, { recursive: true });
  const write = (index: number) => {
    const id = `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
    fs.writeFileSync(path.join(sessions, `rollout-${id}.jsonl`), [
      JSON.stringify({ type: 'turn_context', payload: { session_id: id, cwd: `/fixture/catalog-watch/${index}`, model: 'fixture' } }),
      JSON.stringify({ type: 'response_item', payload: { role: 'user', content: `Watch ${index}` } }),
    ].join('\n') + '\n');
  };
  write(1);

  const route = await import('../app/api/session-catalog/route');
  const service = await import('../lib/session-catalog/service');
  const watch = await import('../lib/session-catalog/watch');
  const { SessionCatalogStore } = await import('../lib/session-catalog/store');
  const homeIdentity = service.sessionCatalogHomeIdentity('codex');
  const seeded = new SessionCatalogStore(stateRoot).write({
    provider: 'codex',
    homeIdentity,
    rows: [{
      provider: 'codex', homeIdentity, slug: '-fixture-catalog-watch-1',
      projectLabel: 'catalog-watch', sessionId: '00000000-0000-4000-8000-000000000001',
      title: 'Watch 1', updatedAt: 1,
    }],
    coverage: { complete: true, scannedRows: 1, source: 'provider-metadata' },
  });
  service.resetSessionCatalogServiceForTest();
  const warmSeeded = await route.GET(new Request('http://127.0.0.1/api/session-catalog?provider=codex&limit=100'));
  assert.equal(warmSeeded.status, 200);
  assert.equal((await warmSeeded.json()).generation, seeded.generation);
  assert.equal(service.sessionCatalogNeedsRefresh('codex', stateRoot), false,
    'a loaded durable snapshot must receive one paging grace period before fallback refresh');
  await wait(100);
  assert.equal(service.readSessionCatalog('codex', stateRoot)?.generation, seeded.generation,
    'warm snapshot paging must not schedule an immediate synchronous provider scan');

  const initial = await route.GET(new Request('http://127.0.0.1/api/session-catalog?provider=codex&limit=100&refresh=1'));
  assert.equal(initial.status, 200);
  const first = await initial.json();
  assert.equal(first.totalRows, 1);
  const firstGeneration = first.generation;
  assert.equal(service.sessionCatalogNeedsRefresh('codex', stateRoot), false, 'successful refresh must clear the observed watch generation');

  const warm = await route.GET(new Request('http://127.0.0.1/api/session-catalog?provider=codex&limit=100'));
  assert.equal((await warm.json()).generation, firstGeneration);
  await wait(100);
  assert.equal(service.readSessionCatalog('codex', stateRoot)?.generation, firstGeneration,
    'an unchanged warm poll must not publish a redundant full-scan generation');

  write(2);
  // This direct-root marker makes the invalidation portable when recursive
  // fs.watch is unavailable; real macOS/Windows watchers also see deep writes.
  fs.writeFileSync(path.join(sessionsRoot, '.catalog-watch-fixture'), String(Date.now()));
  const watchDeadline = Date.now() + 2_000;
  while (!service.sessionCatalogNeedsRefresh('codex', stateRoot) && Date.now() < watchDeadline) await wait(20);
  assert.equal(service.sessionCatalogNeedsRefresh('codex', stateRoot), true, 'provider-root watcher did not mark the catalog dirty');

  const staleWhileRefresh = await route.GET(new Request('http://127.0.0.1/api/session-catalog?provider=codex&limit=100'));
  assert.equal((await staleWhileRefresh.json()).generation, firstGeneration, 'watch invalidation must retain the last-good first response');
  const refreshDeadline = Date.now() + 3_000;
  while ((service.readSessionCatalog('codex', stateRoot)?.rows.length || 0) < 2 && Date.now() < refreshDeadline) await wait(20);
  const refreshed = service.readSessionCatalog('codex', stateRoot)!;
  assert.equal(refreshed.rows.length, 2, 'dirty watcher did not publish the provider mutation in background');
  assert.notEqual(refreshed.generation, firstGeneration);

  const observed = watch.beginSessionCatalogRefresh('codex', stateRoot);
  watch.markSessionCatalogDirtyForTest('codex', stateRoot);
  watch.completeSessionCatalogRefresh('codex', stateRoot, observed);
  assert.equal(service.sessionCatalogNeedsRefresh('codex', stateRoot), true,
    'a source event during scan must remain dirty after the older generation completes');
  await service.refreshSessionCatalog('codex', stateRoot);
  assert.equal(service.sessionCatalogNeedsRefresh('codex', stateRoot), false);
  assert.equal(service.sessionCatalogNeedsRefresh('codex', stateRoot, Date.now() + watch.SESSION_CATALOG_PERIODIC_FALLBACK_MS + 1), true,
    'periodic fallback must recover platforms/missing roots without a watcher event');

  service.resetSessionCatalogServiceForTest();
  console.log('Session catalog watcher, stale-while-refresh, race and periodic fallback verification passed.');
} finally {
  for (const [key, value] of Object.entries(previous)) {
    const name = key === 'state' ? 'CORTEX_PROJECT_DIR' : key === 'mode' ? 'CORTEX_SESSION_CATALOG_TEST_MODE' : 'CORTEX_SESSION_CATALOG_TEST_ROOT';
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  fs.rmSync(stateRoot, { recursive: true, force: true });
  fs.rmSync(providerRoot, { recursive: true, force: true });
}
