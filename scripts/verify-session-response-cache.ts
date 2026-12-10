import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sessionCacheByteBudget } from '../lib/session-transcripts/cache-limits';
import { SessionResponseCache, sessionResponseCache, sessionResponseIdentity } from '../lib/session-transcripts/response-cache';

const representation = {
  revision: 'revision-1', title: 'Title', cwd: '/tmp/project', messageCount: 4,
  activeTurn: false, settings: { permissionMode: 'default' }, limit: null, before: null,
};
const body = Buffer.from(JSON.stringify({ text: 'α'.repeat(500) }));
const identity = (provider: string, id: string) => sessionResponseIdentity(provider, 'home', 'slug', id);
const cache = new SessionResponseCache(8_000, 3);
for (const provider of ['codex', 'meta', 'local', 'claude']) {
  cache.put(identity(provider, '1'), 'source-1', 'etag-1', representation, body);
  assert.ok(cache.stats.bytes <= cache.maxBytes, 'all providers share the same byte budget');
}
assert.equal(cache.stats.entries, 3, 'the global entry cap spans provider stores');
assert.equal(cache.peek(identity('codex', '1'), 'source-1'), null, 'oldest admission is evicted');
const meta = cache.get(identity('meta', '1'), 'source-1', 'etag-1')!;
assert.equal(meta.body, body, 'admission retains the original raw UTF-8 Buffer without copying');
cache.put(identity('codex', '2'), 'source-1', 'etag-1', representation, body);
assert.equal(cache.peek(identity('local', '1'), 'source-1'), null, 'a hit promotes the LRU entry');
assert.equal(cache.peek(identity('meta', '1'), 'source-2'), null, 'revision changes release old bytes');
const beforeInvalidate = cache.stats.bytes;
cache.invalidate(identity('claude', '1'));
assert.ok(cache.stats.bytes < beforeInvalidate);
assert.equal(cache.get(identity('codex', '2'), 'source-1', 'etag-2'), null, 'representation changes invalidate');
assert.equal(cache.stats.bytes, 0);
assert.equal(cache.put('active', 'source', 'etag', { ...representation, activeTurn: true }, body), null);
assert.equal(new SessionResponseCache(100).put('oversized', 'source', 'etag', representation, body), null);
const byteCapped = new SessionResponseCache(3_000, 100);
for (let i = 0; i < 20; i++) byteCapped.put(String(i), 'source', 'etag', representation, body);
assert.ok(byteCapped.stats.entries < 20 && byteCapped.stats.bytes <= 3_000, 'bytes evict below the entry cap');
assert.deepEqual(byteCapped.peek('19', 'source')!.body, body);
const entryCapped = new SessionResponseCache(64 * 1024 * 1024);
entryCapped.put('small', 'source', 'etag', representation, body);
const beforeOversize = entryCapped.stats;
assert.equal(entryCapped.put('large', 'source', 'etag', representation, Buffer.alloc(39_529_300)), null);
assert.deepEqual(entryCapped.stats, beforeOversize, 'a 39 MB reply cannot evict small bodies or consume the budget');
const boundaryBody = Buffer.alloc(entryCapped.maxEntryBytes);
assert.ok(entryCapped.put('boundary', 'source', 'etag', representation, boundaryBody), 'the ceiling is inclusive');
assert.equal(entryCapped.put('boundary', 'source', 'new-etag', representation, Buffer.alloc(boundaryBody.length + 1)), null);
assert.equal(entryCapped.peek('boundary', 'source'), null, 'rejected replacement releases stale bytes');
assert.equal(entryCapped.peek('small', 'source')!.body, body);
for (const defaultMiB of [64, 4]) {
  for (const value of [undefined, '', '0', '-1', 'NaN', 'Infinity', '1e50']) {
    assert.equal(sessionCacheByteBudget(value, defaultMiB), defaultMiB * 1024 * 1024);
  }
}
assert.equal(sessionCacheByteBudget('32', 64), 32 * 1024 * 1024);
assert.equal(sessionCacheByteBudget('0.5', 4), 512 * 1024);
const savedOverride = process.env.CORTEX_SESSION_RESPONSE_CACHE_MB;
const savedEntryOverride = process.env.CORTEX_SESSION_RESPONSE_ENTRY_MB;
delete process.env.CORTEX_SESSION_RESPONSE_CACHE_MB;
delete process.env.CORTEX_SESSION_RESPONSE_ENTRY_MB;
globalThis.__cortexSessionResponseCache = undefined;
assert.equal(sessionResponseCache().maxBytes, 64 * 1024 * 1024);
assert.equal(sessionResponseCache().maxEntryBytes, 4 * 1024 * 1024);
process.env.CORTEX_SESSION_RESPONSE_CACHE_MB = '0.5';
process.env.CORTEX_SESSION_RESPONSE_ENTRY_MB = '0.25';
globalThis.__cortexSessionResponseCache = undefined;
assert.equal(sessionResponseCache().maxBytes, 512 * 1024);
assert.equal(sessionResponseCache().maxEntryBytes, 256 * 1024);
assert.equal(sessionResponseCache(), sessionResponseCache(), 'route bundles use one process-global instance');
globalThis.__cortexSessionResponseCache = undefined;
if (savedOverride === undefined) delete process.env.CORTEX_SESSION_RESPONSE_CACHE_MB;
else process.env.CORTEX_SESSION_RESPONSE_CACHE_MB = savedOverride;
if (savedEntryOverride === undefined) delete process.env.CORTEX_SESSION_RESPONSE_ENTRY_MB;
else process.env.CORTEX_SESSION_RESPONSE_ENTRY_MB = savedEntryOverride;

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-response-cache-'));
const home = path.join(root, 'home');
const state = path.join(root, 'state');
const cwd = path.join(root, 'project');
const slug = cwd.replace(/[^a-zA-Z0-9]/g, '-');
const id = '00000000-0000-4000-8000-000000000001';
const sessions = path.join(home, '.codex', 'sessions');
const file = (sessionId: string) => path.join(sessions, `rollout-2026-09-30-${sessionId}.jsonl`);
function write(sessionId: string, answer = 'answer', active = false) {
  fs.mkdirSync(sessions, { recursive: true });
  fs.writeFileSync(file(sessionId), [
    { type: 'session_meta', payload: { cwd, id: sessionId } },
    { type: 'event_msg', payload: { type: 'task_started', turn_id: sessionId } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'title' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: answer }] } },
    ...active ? [] : [{ type: 'event_msg', payload: { type: 'task_complete', turn_id: sessionId } }],
  ].map((row) => JSON.stringify(row)).join('\n') + '\n');
}
const savedHome = os.homedir;
const savedState = process.env.CORTEX_PROJECT_DIR;
os.homedir = () => home;
process.env.CORTEX_PROJECT_DIR = state;
fs.mkdirSync(state, { recursive: true });
fs.mkdirSync(cwd, { recursive: true });
try {
  write(id, 'large fixture '.repeat(20_000));
  const route = await import('../app/api/session/[slug]/[sessionId]/route');
  const { getEngine } = await import('../lib/engines');
  const { sessionCatalogHomeIdentity } = await import('../lib/session-catalog/service');
  const { codexCachedSessionSummary } = await import('../lib/engines/codex');
  const engine = getEngine('codex');
  const originalRead = engine.readSession;
  let reads = 0;
  engine.readSession = (...args) => { reads++; return originalRead(...args); };
  const endpoint = `http://127.0.0.1/api/session/${slug}/${id}?provider=codex`;
  const params = { params: Promise.resolve({ slug, sessionId: id }) };
  const request = (suffix = '', headers?: HeadersInit) => route.GET(new Request(endpoint + suffix, { headers }), params);
  const first = await request();
  const firstBytes = await first.text();
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('content-encoding'), null);
  assert.equal(first.headers.get('vary'), null);
  const firstEtag = first.headers.get('etag')!;
  const cacheKey = sessionResponseIdentity('codex', sessionCatalogHomeIdentity('codex'), slug, id);
  assert.equal(sessionResponseCache().stats.entries, 1);
  // Evict the parsed graph through its unchanged production reader policy.
  for (let i = 2; i <= 70; i++) {
    const other = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    write(other);
    engine.readSession(slug, other);
  }
  assert.equal(codexCachedSessionSummary(slug, id), null);
  const readsBeforeHit = reads;
  const stringify = JSON.stringify;
  JSON.stringify = ((value: any, ...args: any[]) => {
    assert.ok(!value?.messages, 'a hit must skip full-conversation JSON.stringify');
    return (stringify as any)(value, ...args);
  }) as typeof JSON.stringify;
  let hit: Response;
  try { hit = await request(); } finally { JSON.stringify = stringify; }
  assert.equal(await hit!.text(), firstBytes);
  assert.equal(reads, readsBeforeHit, 'a hit skips readSession after parsed eviction');
  const conditional = await request('', { 'If-None-Match': firstEtag });
  assert.equal(conditional.status, 304);
  assert.equal(conditional.headers.get('vary'), null);
  assert.equal(await conditional.text(), '');
  const acceptsGzip = await request('', { 'Accept-Encoding': 'gzip' });
  assert.equal(acceptsGzip.headers.get('content-encoding'), null);
  assert.equal(acceptsGzip.headers.get('vary'), null);
  assert.equal(await acceptsGzip.text(), firstBytes);
  const retainedCache = sessionResponseCache();
  globalThis.__cortexSessionResponseCache = new SessionResponseCache(64 * 1024 * 1024, 256, 1_000);
  try {
    const beforeLargeRead = reads;
    for (let i = 0; i < 2; i++) {
      const large = await request();
      assert.equal(large.status, 200);
      assert.equal(await large.text(), firstBytes, 'over-ceiling bodies keep canonical JSON readback');
      assert.equal(sessionResponseCache().stats.entries, 0, 'over-ceiling route bodies are never admitted');
    }
    assert.equal(reads, beforeLargeRead + 2, 'every over-ceiling request uses the canonical reader');
  } finally { globalThis.__cortexSessionResponseCache = retainedCache; }
  const page = await request('&limit=1');
  assert.notEqual(page.headers.get('etag'), firstEtag);
  assert.equal((await page.json()).messages.length, 1);
  const older = await request('&limit=1&before=1');
  assert.equal((await older.json()).messages[0].role, 'user');
  await request();
  const patch = await route.PATCH(new Request(endpoint, { method: 'PATCH', body: JSON.stringify({ settings: { obsidian: true } }) }), params);
  assert.equal(patch.status, 200);
  assert.equal(sessionResponseCache().stats.entries, 0, 'PATCH releases serialized bytes');
  const settings = await request();
  assert.equal((await settings.json()).settings.obsidian, true);
  assert.notEqual(settings.headers.get('etag'), firstEtag);
  write(id, 'rewritten answer');
  const rewritten = await request();
  assert.equal((await rewritten.json()).messages.at(-1).text, 'rewritten answer');
  assert.notEqual(rewritten.headers.get('etag'), settings.headers.get('etag'));
  write(id, 'live answer', true);
  const live = await request();
  assert.equal((await live.json()).activeTurn, true);
  assert.equal(sessionResponseCache().stats.entries, 0, 'persisted active turns bypass caching');
  write(id);
  await request();
  const { registerActiveTurn, unregisterActiveTurn } = await import('../lib/turn-control-registry');
  registerActiveTurn({ turnId: 'fixture-owned', provider: 'codex', slug, sessionId: id, onEvent() {} });
  try { await request(); assert.equal(sessionResponseCache().stats.entries, 0, 'owned turn bypasses before a provider write'); }
  finally { unregisterActiveTurn('fixture-owned'); }
  await request();
  const deleted = await route.DELETE(new Request(endpoint, { method: 'DELETE' }), params);
  assert.equal(deleted.status, 200);
  assert.equal(sessionResponseCache().stats.entries, 0, 'DELETE releases bytes across route bundles');
  assert.equal((await request()).status, 404);
  assert.equal(sessionResponseCache().stats.entries, 0, 'errors are not cached');
  engine.readSession = originalRead;
  assert.ok(cacheKey);
  const { LOCAL_CODEX_SESSIONS_DIR, PROJECTS_DIR } = await import('../lib/paths');
  const { setSessionDisplayName, deleteSessionDisplayName } = await import('../lib/display-names');
  const names = await import('../app/api/session/[slug]/[sessionId]/name/route');
  write(id);
  fs.mkdirSync(LOCAL_CODEX_SESSIONS_DIR, { recursive: true });
  fs.copyFileSync(file(id), path.join(LOCAL_CODEX_SESSIONS_DIR, path.basename(file(id))));
  const localEndpoint = endpoint.replace('provider=codex', 'provider=local');
  setSessionDisplayName('local', slug, id, 'Local alias');
  const aliased = await route.GET(new Request(localEndpoint), params);
  assert.equal((await aliased.json()).title, 'Local alias');
  deleteSessionDisplayName('local', slug, id);
  const reset = await route.GET(new Request(localEndpoint), params);
  assert.equal((await reset.json()).title, 'title', 'alias removal cannot reuse an aliased representation');
  assert.notEqual(reset.headers.get('etag'), aliased.headers.get('etag'));
  const localRename = await names.PUT(new Request(endpoint, { method: 'PUT', body: JSON.stringify({ provider: 'local', name: 'Renamed local' }) }), params);
  assert.equal(localRename.status, 200);
  assert.equal(sessionResponseCache().stats.entries, 0, 'rename releases the existing entry');
  const claudeFile = path.join(PROJECTS_DIR, slug, id + '.jsonl');
  fs.mkdirSync(path.dirname(claudeFile), { recursive: true });
  fs.writeFileSync(claudeFile, [
    { type: 'user', cwd, sessionId: id, uuid: 'user', message: { role: 'user', content: 'Claude title' } },
    { type: 'assistant', uuid: 'assistant', message: { role: 'assistant', model: 'claude', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Claude answer' }] } },
  ].map((row) => JSON.stringify(row)).join('\n') + '\n');
  const claudeEndpoint = endpoint.replace('provider=codex', 'provider=claude');
  const claude = await route.GET(new Request(claudeEndpoint), params);
  assert.equal(claude.status, 200);
  const claudeBody = await claude.text();
  const claudeEngine = getEngine('claude');
  const readClaude = claudeEngine.readSession;
  claudeEngine.readSession = () => { throw new Error('Claude hit must skip readSession'); };
  try { assert.equal(await (await route.GET(new Request(claudeEndpoint), params)).text(), claudeBody); }
  finally { claudeEngine.readSession = readClaude; }
  const claudeRename = await names.PUT(new Request(endpoint, { method: 'PUT', body: JSON.stringify({ provider: 'claude', name: 'Renamed Claude' }) }), params);
  assert.equal(claudeRename.status, 200);
  assert.equal(sessionResponseCache().stats.entries, 0);
  assert.equal((await (await route.GET(new Request(claudeEndpoint), params)).json()).title, 'Renamed Claude');
  console.log('Session response cache: raw JSON byte/entry LRU, per-body ceiling, overrides, oversized canonical bypass, Codex/Claude hits after parsed eviction, selectors, settings/revision/rename/delete and live bypass passed.');
} finally {
  os.homedir = savedHome;
  if (savedState === undefined) delete process.env.CORTEX_PROJECT_DIR;
  else process.env.CORTEX_PROJECT_DIR = savedState;
  globalThis.__cortexSessionResponseCache = undefined;
  fs.rmSync(root, { recursive: true, force: true });
}
