import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-catalog-route-state-'));
const providerRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-catalog-route-provider-'));
const previous = {
  state: process.env.CORTEX_PROJECT_DIR,
  mode: process.env.CORTEX_SESSION_CATALOG_TEST_MODE,
  root: process.env.CORTEX_SESSION_CATALOG_TEST_ROOT,
};
process.env.CORTEX_PROJECT_DIR = stateRoot;
process.env.CORTEX_SESSION_CATALOG_TEST_MODE = '1';
process.env.CORTEX_SESSION_CATALOG_TEST_ROOT = providerRoot;

try {
  const sessions = path.join(providerRoot, 'codex', 'sessions', '2026', '09');
  fs.mkdirSync(sessions, { recursive: true });
  const write = (index: number, cwd = `/fixture/catalog-route/${index}`) => {
    const id = `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
    fs.writeFileSync(path.join(sessions, `rollout-${id}.jsonl`), [
      JSON.stringify({ type: 'turn_context', payload: { session_id: id, cwd, model: 'fixture' } }),
      JSON.stringify({ type: 'response_item', payload: { role: 'user', content: `Route ${index}` } }),
    ].join('\n') + '\n');
    return id;
  };
  write(1);
  write(2);
  const route = await import('../app/api/session-catalog/route');
  const initial = await route.GET(new Request('http://127.0.0.1/api/session-catalog?provider=codex&limit=1&refresh=1'));
  assert.equal(initial.status, 200);
  const first = await initial.json();
  assert.equal(first.rows.length, 1);
  assert.equal(first.totalRows, 2);
  assert.equal(first.coverage.complete, true);
  assert.equal(typeof first.nextCursor, 'string');
  assert.deepEqual(Object.keys(first).sort(), [
    'coverage', 'generation', 'homeIdentity', 'nextCursor', 'provider', 'rows', 'schemaVersion', 'totalRows',
  ], 'the default flat response shape must remain unchanged');

  const mixed = await route.GET(new Request(`http://127.0.0.1/api/session-catalog?provider=codex&cursor=${encodeURIComponent(first.nextCursor)}&refresh=1`));
  assert.equal(mixed.status, 400);
  assert.equal((await mixed.json()).code, 'invalid_request');
  const malformed = await route.GET(new Request('http://127.0.0.1/api/session-catalog?provider=codex&refresh=yes'));
  assert.equal(malformed.status, 400);

  write(3);
  const refreshed = await route.GET(new Request('http://127.0.0.1/api/session-catalog?provider=codex&limit=100&refresh=1'));
  assert.equal(refreshed.status, 200);
  assert.equal((await refreshed.json()).totalRows, 3, 'explicit refresh must publish provider mutations before responding');

  const sharedIds = Array.from({ length: 12 }, (_, offset) => write(10 + offset, '/fixture/catalog-route/shared'));
  const headsResponse = await route.GET(new Request('http://127.0.0.1/api/session-catalog?provider=codex&view=projects&refresh=1'));
  assert.equal(headsResponse.status, 200);
  const heads = await headsResponse.json();
  assert.equal(heads.projectionVersion, 1);
  const shared = heads.projects.find((project: { indexedSessionCount: number }) => project.indexedSessionCount === 12);
  assert(shared, 'project-head view must contain the shared 12-session project');
  assert.equal(shared.sessions.length, 5);
  assert.equal(typeof shared.nextCursor, 'string');
  assert.equal(shared.projectWritable, true);

  const secondResponse = await route.GET(new Request(`http://127.0.0.1/api/session-catalog?provider=codex&view=project&slug=${encodeURIComponent(shared.slug)}&cursor=${encodeURIComponent(shared.nextCursor)}`));
  assert.equal(secondResponse.status, 200);
  const second = await secondResponse.json();
  assert.equal(second.sessions.length, 5);
  const lastResponse = await route.GET(new Request(`http://127.0.0.1/api/session-catalog?provider=codex&view=project&slug=${encodeURIComponent(shared.slug)}&cursor=${encodeURIComponent(second.nextCursor)}`));
  assert.equal(lastResponse.status, 200);
  const last = await lastResponse.json();
  assert.equal(last.sessions.length, 2);
  assert.equal(last.nextCursor, null);

  const badSelector = await route.GET(new Request('http://127.0.0.1/api/session-catalog?provider=codex&view=projects&limit=5'));
  assert.equal(badSelector.status, 400);
  const wrongProject = await route.GET(new Request(`http://127.0.0.1/api/session-catalog?provider=codex&view=project&slug=wrong&cursor=${encodeURIComponent(shared.nextCursor)}`));
  assert.equal(wrongProject.status, 400);

  const resolver = await import('../app/api/session-catalog/resolve/route');
  const resolvedResponse = await resolver.POST(new Request('http://127.0.0.1/api/session-catalog/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'codex', refs: [{ slug: shared.slug, sessionId: sharedIds[11] }] }),
  }));
  assert.equal(resolvedResponse.status, 200);
  assert.equal(resolvedResponse.headers.get('cache-control'), 'no-store');
  assert.deepEqual((await resolvedResponse.json()).rows.map((row: { sessionId: string }) => row.sessionId), [sharedIds[11]]);
  const oversizedResolve = await resolver.POST(new Request('http://127.0.0.1/api/session-catalog/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'codex', refs: Array.from({ length: 201 }, () => ({ sessionId: sharedIds[0] })) }),
  }));
  assert.equal(oversizedResolve.status, 400);
  write(30, '/fixture/catalog-route/shared');
  const newerHeads = await route.GET(new Request('http://127.0.0.1/api/session-catalog?provider=codex&view=projects&refresh=1'));
  assert.equal(newerHeads.status, 200);
  assert.notEqual((await newerHeads.json()).generation, heads.generation);
  const staleProjectCursor = await route.GET(new Request(`http://127.0.0.1/api/session-catalog?provider=codex&view=project&slug=${encodeURIComponent(shared.slug)}&cursor=${encodeURIComponent(shared.nextCursor)}`));
  assert.equal(staleProjectCursor.status, 409, 'project cursor must expire when the current catalog generation changes');
  assert.equal((await staleProjectCursor.json()).code, 'cursor_expired');
  console.log('Session catalog route verification passed.');
} finally {
  for (const [key, value] of Object.entries(previous)) {
    const name = key === 'state' ? 'CORTEX_PROJECT_DIR' : key === 'mode' ? 'CORTEX_SESSION_CATALOG_TEST_MODE' : 'CORTEX_SESSION_CATALOG_TEST_ROOT';
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  fs.rmSync(stateRoot, { recursive: true, force: true });
  fs.rmSync(providerRoot, { recursive: true, force: true });
}
