import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

const repository = process.cwd();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-page-etag-'));
const home = path.join(scratch, 'home');
const originalHome = os.homedir;
const originalState = process.env.CORTEX_PROJECT_DIR;
const id = '22222222-2222-4222-8222-222222222229';
const cwd = '/tmp/cortex-page-etag-project';
const slug = cwd.replace(/[^a-zA-Z0-9]/g, '-');
const file = path.join(home, '.codex/sessions/2026/10/rollout-2026-10-03-' + id + '.jsonl');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.mkdirSync(path.join(scratch, 'state'));
fs.cpSync(path.join(repository, 'scripts/session-transcripts'), path.join(scratch, 'scripts/session-transcripts'), { recursive: true });
fs.writeFileSync(file, [
  { type: 'session_meta', payload: { id, cwd } },
  { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'etag fixture' }] } },
  { type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'before append' }] } },
].map(value => JSON.stringify(value)).join('\n') + '\n');
os.homedir = () => home;
process.env.CORTEX_PROJECT_DIR = path.join(scratch, 'state');
process.chdir(scratch);
let close: (() => Promise<void>) | undefined;
try {
  const { GET } = await import('../app/api/session/[slug]/[sessionId]/page/route');
  close = (await import('../lib/session-transcripts/page-service')).closeSessionTranscriptPageWorkerForTest;
  const get = (query = 'limit=1', etag?: string) => GET(new Request(`http://localhost/api/session/${slug}/${id}/page?provider=codex&${query}`, {
    headers: etag ? { 'If-None-Match': etag } : {},
  }), { params: Promise.resolve({ slug, sessionId: id }) });
  const first = await get();
  assert.equal(first.status, 200);
  const tag = first.headers.get('etag')!;
  assert.match(tag, /^"[a-f0-9]{64}"$/);
  const firstPage = await first.json();
  const unchanged = await get('limit=1', tag);
  assert.equal(unchanged.status, 304);
  assert.equal(await unchanged.text(), '');
  assert.equal(unchanged.headers.get('cache-control'), 'no-store');
  assert(!unchanged.headers.get('server-timing')?.includes('parse;'), '304 must never enter the worker read');
  const limit = await get('limit=2', tag);
  assert.equal(limit.status, 200);
  assert.notEqual(limit.headers.get('etag'), tag);
  const cursor = await get('limit=1&cursor=' + encodeURIComponent(firstPage.pagination.nextCursor), tag);
  assert.equal(cursor.status, 200);
  assert.notEqual(cursor.headers.get('etag'), tag);
  fs.appendFileSync(file, JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'external append' }] } }) + '\n');
  const appended = await get('limit=1', tag);
  assert.equal(appended.status, 200);
  assert.notEqual(appended.headers.get('etag'), tag);
  const appendTag = appended.headers.get('etag')!;
  assert.equal((await get('limit=1', appendTag)).status, 304);
  // Change only the owned artifact and matching manifest. Never edit repo artifacts.
  const artifact = path.join(scratch, 'scripts/session-transcripts/generated/codex-parser.mjs');
  const manifestFile = path.join(scratch, 'scripts/session-transcripts/generated/codex-parser.manifest.json');
  fs.appendFileSync(artifact, '\n// owned etag artifact revision fixture\n');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  manifest.artifact.sha256 = createHash('sha256').update(fs.readFileSync(artifact)).digest('hex');
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  const parserChanged = await get('limit=1', appendTag);
  assert.equal(parserChanged.status, 200);
  assert.notEqual(parserChanged.headers.get('etag'), appendTag);
  assert.equal((await parserChanged.json()).revision.parserArtifactSha256, manifest.artifact.sha256);
  const { setScopedSessionSettings } = await import('../lib/session-settings');
  const { sessionCatalogHomeIdentity } = await import('../lib/session-catalog/service');
  const current = await get('limit=1');
  setScopedSessionSettings({ provider: 'codex', providerHomeKey: sessionCatalogHomeIdentity('codex'), sessionId: id }, { permissionMode: 'plan' });
  const settings = await get('limit=1', current.headers.get('etag')!);
  assert.equal(settings.status, 200, 'settings-only changes must invalidate');
  assert.equal((await settings.json()).settings.permissionMode, 'plan');
  console.log('Page ETag: 200/304, no worker timing on 304, append, limit/cursor isolation, parser rotation and settings invalidation passed.');
} finally {
  await close?.();
  process.chdir(repository);
  os.homedir = originalHome;
  if (originalState === undefined) delete process.env.CORTEX_PROJECT_DIR; else process.env.CORTEX_PROJECT_DIR = originalState;
  fs.rmSync(scratch, { recursive: true, force: true });
}
