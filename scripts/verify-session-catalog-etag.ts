import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-catalog-etag-'));
const env = ['CORTEX_PROJECT_DIR', 'CORTEX_SESSION_CATALOG_TEST_MODE', 'CORTEX_SESSION_CATALOG_TEST_ROOT'] as const;
const before = Object.fromEntries(env.map(key => [key, process.env[key]]));
process.env.CORTEX_PROJECT_DIR = path.join(scratch, 'state');
process.env.CORTEX_SESSION_CATALOG_TEST_MODE = '1';
process.env.CORTEX_SESSION_CATALOG_TEST_ROOT = path.join(scratch, 'providers');
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });
fs.mkdirSync(process.env.CORTEX_SESSION_CATALOG_TEST_ROOT, { recursive: true });
let reset: (() => void) | undefined;
try {
  const { GET } = await import('../app/api/session-catalog/route');
  const service = await import('../lib/session-catalog/service'); reset = service.resetSessionCatalogServiceForTest;
  const get = (query = '', etag?: string) => GET(new Request(`http://localhost/api/session-catalog?provider=codex&limit=1${query}`, {
    headers: etag ? { 'If-None-Match': etag } : {},
  }));
  const empty = await get(); const emptyTag = empty.headers.get('etag')!;
  assert.equal(empty.status, 200); assert.equal((await empty.json()).totalRows, 0);
  assert.equal((await get('', emptyTag)).status, 304);
  // A root that did not exist at startup must not wait for the 60 s fallback.
  const sessions = path.join(scratch, 'providers/codex/sessions/2026/10');
  fs.mkdirSync(sessions, { recursive: true });
  fs.mkdirSync(path.join(scratch, 'project'), { recursive: true });
  const write = (index: number) => {
    const id = `22222222-2222-4222-8222-${index.toString().padStart(12, '0')}`;
    fs.writeFileSync(path.join(sessions, `rollout-${id}.jsonl`), [
      { type: 'session_meta', payload: { id, cwd: path.join(scratch, 'project') } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `Catalog etag fixture ${index}` }] } },
    ].map(row => JSON.stringify(row)).join('\n') + '\n');
  };
  write(1); write(2);
  const changed = await get('', emptyTag); assert.equal(changed.status, 200);
  const first = await changed.json(); assert.equal(first.totalRows, 2); assert(first.nextCursor);
  const tag = changed.headers.get('etag')!; assert.notEqual(tag, emptyTag);
  const same = await get('', tag); assert.equal(same.status, 304);
  assert.equal(await same.text(), ''); assert.equal(same.headers.get('cache-control'), 'no-store');
  const stable = await service.refreshSessionCatalog('codex'); assert.equal(stable.generation, first.generation);
  assert.equal((await get('&refresh=1', tag)).status, 200, 'forced reload bypasses validators');
  const limit = await GET(new Request('http://localhost/api/session-catalog?provider=codex&limit=2', { headers: { 'If-None-Match': tag } }));
  assert.equal(limit.status, 200); assert.notEqual(limit.headers.get('etag'), tag);
  const cursor = await get(`&cursor=${encodeURIComponent(first.nextCursor)}`, tag); assert.equal(cursor.status, 200);
  const projectHeads = await GET(new Request('http://localhost/api/session-catalog?provider=codex&view=projects'));
  assert.equal(projectHeads.status, 200);
  const projectTag = projectHeads.headers.get('etag')!;
  assert.notEqual(projectTag, tag, 'project-head and flat selectors have independent exact-body validators');
  const projectBody = await projectHeads.json();
  assert.equal(projectBody.projects.length, 1);
  const { setProjectPinned } = await import('../lib/project-pins');
  setProjectPinned('codex', projectBody.projects[0].slug, true);
  const pinnedHeads = await GET(new Request('http://localhost/api/session-catalog?provider=codex&view=projects', {
    headers: { 'If-None-Match': projectTag },
  }));
  assert.equal(pinnedHeads.status, 200, 'pin mutation must invalidate only the project-head body');
  assert.notEqual(pinnedHeads.headers.get('etag'), projectTag);
  const pinnedBody = await pinnedHeads.json();
  assert.equal(pinnedBody.projects[0].pinned, true);
  assert.equal(pinnedBody.generation, projectBody.generation, 'pin mutation must not create a catalog generation');
  assert.equal((await get('', tag)).status, 304, 'pin mutation must not alter the flat catalog body or validator');
  write(3);
  // Observe the real filesystem watcher before requesting the conditional page.
  const deadline = Date.now() + 1000;
  while (!service.sessionCatalogNeedsRefresh('codex') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  const appended = await get('', tag); assert.equal(appended.status, 200);
  assert.equal((await appended.json()).totalRows, 3); assert.notEqual(appended.headers.get('etag'), tag);
  const oldCursor = await get(`&cursor=${encodeURIComponent(first.nextCursor)}`);
  assert.equal(oldCursor.status, 200, 'the original leased snapshot remains pageable');
  console.log('Catalog ETag: 200/304, missing-root discovery, stable generations, forced reload, selectors, leased paging and new-session invalidation passed.');
} finally {
  reset?.();
  for (const key of env) { if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key]; }
  fs.rmSync(scratch, { recursive: true, force: true });
}
