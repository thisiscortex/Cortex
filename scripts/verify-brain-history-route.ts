import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error bun:test is provided by the isolated verifier runtime.
import { mock } from 'bun:test';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-brain-history-route-'));
const previousProject = process.env.CORTEX_PROJECT_DIR;
const previousData = process.env.CORTEX_DATA_DIR;
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
let home = 'history-route-home';
let denied = false;
// Only canonical provider catalog ownership is substituted. The real route,
// mutation-intent boundary, schema, selection service, store and MCP adapter run.
mock.module('../lib/response-style/session', () => ({
  assertCanonicalResponseStyleSession: (_provider: string, slug: string, sessionId: string) => {
    if (denied || slug !== 'history-fixture' || !sessionId.startsWith('history-route-')) {
      throw Object.assign(new Error('The conversation is not available.'), { status: 404 });
    }
  },
}));
const catalog = await import('../lib/session-catalog/service');
mock.module('../lib/session-catalog/service', () => ({ ...catalog, sessionCatalogHomeIdentity: () => home }));

try {
  const { GET, PUT } = await import('../app/api/session/[slug]/[sessionId]/perspective/route');
  const { controlBrains } = await import('../lib/cortex-tools/brains');
  const { validateCortexTool } = await import('../lib/cortex-tools/contract');
  const store = await import('../lib/perspectives/store');
  const { readBrainSelection } = await import('../lib/perspectives/session');
  const origin = 'http://localhost:3100';
  const sessionId = 'history-route-session';
  const params = (id = sessionId) => ({ params: Promise.resolve({ slug: 'history-fixture', sessionId: id }) });
  const url = (query = '', id = sessionId) => `${origin}/api/session/history-fixture/${id}/perspective?provider=codex${query}`;
  const get = (query = '', id = sessionId) => GET(new Request(url(query, id)), params(id));
  const put = (ref: unknown, trusted = true, id = sessionId, provider = 'codex') => PUT(new Request(
    url('', id).replace('provider=codex', `provider=${provider}`),
    { method: 'PUT', headers: { 'Content-Type': 'application/json', host: 'localhost:3100', origin, ...(trusted ? { 'x-cortex-perspective': '1' } : {}) }, body: JSON.stringify({ ref }) },
  ), params(id));
  const okay = async (response: Response) => {
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };
  const call = async (tool: string, args: Record<string, unknown>) => {
    const validated = validateCortexTool({ tool, arguments: args });
    return await controlBrains(validated.tool, validated.args, { sessionId: 'history-route-authority', turnId: 'history-route-turn', isActive: () => true }) as any;
  };
  const selectionArgs = { provider: 'codex', slug: 'history-fixture', conversationId: sessionId };
  const brain = store.savePerspective({ name: 'History Route Alpha', summary: 'History transport fixture', categories: ['thinkers'], domains: ['Testing'], principles: [], calibration: { question: 'Why?', expectedAnswerPoints: [] }, markdown: '# Fixture\nHistory reasoning.', sources: [{ id: 'fixture', kind: 'manual', title: 'Fixture', transcript: 'History source evidence. '.repeat(30) }] });
  const ref = { id: brain.id, revision: brain.revision };

  assert.equal((await put(ref, false)).status, 403, 'intent header required');
  assert.equal((await PUT(new Request(url(), {
    method: 'PUT', headers: { 'Content-Type': 'application/json', host: 'localhost:3100', origin: 'https://untrusted.example', 'x-cortex-perspective': '1' }, body: JSON.stringify({ ref }),
  }), params())).status, 403, 'cross-origin mutation rejected despite intent header');
  assert.equal((await put({ id: '../unsafe', revision: 1 })).status, 400, 'unsafe ref rejected');
  assert.equal((await put({ id: 'missing-history-brain', revision: 1 })).status, 404, 'missing Brain rejected');
  assert.equal((await put({ ...ref, revision: 99 })).status, 409, 'stale revision rejected');
  assert.equal((await put(ref, true, sessionId, 'kimi')).status, 409, 'unqualified provider rejected');
  for (const query of ['&historyLimit=0', '&historyLimit=101', '&historyLimit=1.5', '&historyBefore=-1', '&historyAfter=NaN', '&historyAfter=9&historyBefore=8', '&historyCursor=', '&historyCursor=unsafe%2Fcursor']) {
    assert.equal((await get(query)).status, 400, query);
  }
  denied = true;
  assert.equal((await put(ref)).status, 404, 'canonical ownership checked before mutation');
  assert.equal((await get()).status, 404, 'canonical ownership checked before readback');
  denied = false;
  const beforeSelection = await okay(await get());
  assert.deepEqual(beforeSelection.history.events, [], 'rejected setters produced no success event');

  const first = await okay(await put(ref));
  assert.deepEqual(first.ref, ref);
  assert.equal(first.history.events.length, 1);
  assert.equal(first.history.events[0].displayName, brain.name);
  assert.deepEqual(first.history.events[0].ref, ref);
  assert.equal(first.history.events[0].source, 'selection');
  const repeated = await okay(await put(ref));
  assert.deepEqual(repeated.history, first.history, 'selecting the same revision is a no-op');
  const readback = await okay(await get());
  const mcpReadback = await call('brain_selection_get', selectionArgs);
  assert.deepEqual(mcpReadback.history, readback.history, 'HTTP and MCP read the same persisted event metadata');
  await call('brain_selection_set', { ...selectionArgs, ref: null });
  const cleared = await okay(await get());
  assert.equal(cleared.ref, null);
  assert.equal(cleared.history.events.length, 2);
  assert.equal(cleared.history.events[1].displayName, 'Normal');
  assert.equal(cleared.history.events[1].ref, null);
  assert.equal(JSON.stringify(cleared).includes(root), false, 'readback has no filesystem paths');

  const newest = await okay(await get('&historyLimit=1'));
  assert.equal(newest.history.events.length, 1);
  assert.equal(newest.history.hasMore, true);
  assert.equal(newest.history.events[0].eventId, cleared.history.events[1].eventId);
  const cursor = newest.history.nextCursor;
  assert.equal(typeof cursor, 'string');
  const older = await okay(await get(`&historyLimit=1&historyCursor=${encodeURIComponent(cursor)}`));
  assert.equal(older.history.events.length, 1);
  assert.equal(older.history.events[0].eventId, first.history.events[0].eventId);
  assert.equal(older.history.hasMore, false);
  assert.equal((await get(`&historyLimit=1&historyCursor=${encodeURIComponent(cursor)}`, 'history-route-other')).status, 400, 'cursor cannot cross session scopes');
  assert.equal((await get(`&historyBefore=0&historyCursor=${encodeURIComponent(cursor)}`)).status, 400, 'cursor binds timestamp range');
  assert.equal((await get('&historyCursor=forged')).status, 400, 'syntactically valid but forged cursor rejected');
  assert.deepEqual((await okay(await get('&historyBefore=0'))).history.events, []);
  const newestTime = Math.max(...cleared.history.events.map((event: { selectedAt: number }) => event.selectedAt));
  assert.deepEqual((await okay(await get(`&historyAfter=${newestTime + 1}`))).history.events, []);
  const mcpNewest = await call('brain_selection_get', { ...selectionArgs, historyLimit: 1 });
  assert.deepEqual(mcpNewest.history, newest.history, 'MCP and HTTP pagination parity');
  await assert.rejects(call('brain_selection_get', { ...selectionArgs, historyAfter: 9, historyBefore: 8 }), /range|history/i);
  await assert.rejects(call('brain_selection_get', { ...selectionArgs, historyLimit: 101 }), /historyLimit/);

  const serviceReadback = readBrainSelection('codex', 'history-fixture', sessionId);
  assert.deepEqual(serviceReadback.ref, null);
  assert.equal(store.deletePerspective(brain.id), true);
  const afterDeletion = await okay(await get());
  assert.equal(JSON.stringify(afterDeletion.history).includes('History Route Alpha'), true, 'deleted Brain retains historical display name');

  home = 'another-history-home';
  const isolated = await okay(await get());
  assert.equal(isolated.ref, null, 'same session ID in another provider home is isolated');
  assert.equal(JSON.stringify(isolated.history).includes('History Route Alpha'), false, 'history is scoped by provider home');
  console.log('verify:brain-history-route ok');
} finally {
  mock.restore();
  if (previousProject === undefined) delete process.env.CORTEX_PROJECT_DIR;
  else process.env.CORTEX_PROJECT_DIR = previousProject;
  if (previousData === undefined) delete process.env.CORTEX_DATA_DIR;
  else process.env.CORTEX_DATA_DIR = previousData;
  fs.rmSync(root, { recursive: true, force: true });
}
