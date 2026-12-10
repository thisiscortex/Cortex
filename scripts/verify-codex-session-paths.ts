import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-codex-session-paths-'));
const home = path.join(root, 'home');
const originalHome = os.homedir;
const envKeys = ['CORTEX_PROJECT_DIR', 'CORTEX_DATA_DIR', 'CORTEX_SESSION_CATALOG_TEST_MODE', 'CORTEX_SESSION_CATALOG_TEST_ROOT'] as const;
const originalEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
fs.mkdirSync(home, { recursive: true });
os.homedir = () => home;
process.env.CORTEX_PROJECT_DIR = path.join(root, 'state');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_SESSION_CATALOG_TEST_MODE = '1';
process.env.CORTEX_SESSION_CATALOG_TEST_ROOT = root;
let closeWorker: (() => Promise<void>) | undefined;

async function verify() {
try {
  const { CODEX_SESSIONS_DIR } = await import('../lib/paths');
  const { scanCodexCatalogProjects } = await import('../lib/session-catalog/adapters');
  const { codexThreadMetadata } = await import('../lib/engines/codex-thread-names');
  const { codexProjectForCwd } = await import('../lib/engines/codex-project');
  const { normalizeSessionCwd } = await import('../lib/session-metadata/path');
  const { GET: pageGet } = await import('../app/api/session/[slug]/[sessionId]/page/route');
  const { GET: exportGet } = await import('../app/api/session/[slug]/[sessionId]/export/route');
  const { closeSessionTranscriptPageWorkerForTest } = await import('../lib/session-transcripts/page-service');
  closeWorker = closeSessionTranscriptPageWorkerForTest;
  const { SessionCatalogStore } = await import('../lib/session-catalog/store');
  const { readSessionCatalog, refreshSessionCatalog, sessionCatalogHomeIdentity } = await import('../lib/session-catalog/service');

  const project = path.join(home, 'cortex-custom');
  const codexChat = path.join(home, 'Documents', 'Codex', 'old-chat');
  const otherProject = path.join(home, 'other-project');
  for (const directory of [project, codexChat, otherProject, CODEX_SESSIONS_DIR]) fs.mkdirSync(directory, { recursive: true });
  const indexPath = path.join(path.dirname(CODEX_SESSIONS_DIR), 'state_9.sqlite');
  const db = new DatabaseSync(indexPath);
  db.exec('CREATE TABLE threads (id TEXT PRIMARY KEY, name TEXT, cwd TEXT, updated_at INTEGER, updated_at_ms INTEGER)');
  const insert = db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?, ?)');
  const fixtures = [
    { id: '01000000-0000-4000-8000-000000000001', cwd: project, indexedCwd: path.toNamespacedPath(project) },
    { id: '01000000-0000-4000-8000-000000000002', cwd: path.toNamespacedPath(project), indexedCwd: project },
    { id: '01000000-0000-4000-8000-000000000003', cwd: codexChat, indexedCwd: path.toNamespacedPath(codexChat) },
  ];
  const files: string[] = [];
  for (const fixture of fixtures) {
    const file = path.join(CODEX_SESSIONS_DIR, `rollout-2026-10-12-${fixture.id}.jsonl`);
    fs.writeFileSync(file, [
      { type: 'session_meta', payload: { id: fixture.id, cwd: fixture.cwd } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'fixture task' }] } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'fixture completed' }] } },
    ].map(row => JSON.stringify(row)).join('\n') + '\n');
    insert.run(fixture.id, null, fixture.indexedCwd, 1_700_000_000, 1_700_000_000_000);
    files.push(file);
  }
  db.close();
  const hashes = files.map(file => createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
  const metadata = codexThreadMetadata(path.dirname(CODEX_SESSIONS_DIR));
  for (const fixture of fixtures) assert.equal(metadata.get(fixture.id)?.cwd, normalizeSessionCwd(fixture.indexedCwd));
  if (process.platform === 'win32') {
    assert.equal(codexProjectForCwd('\\\\?\\UNC\\server\\share\\project').slug, '--server-share-project');
  }

  const catalog = scanCodexCatalogProjects(CODEX_SESSIONS_DIR, 'codex');
  assert.equal(catalog.complete, true);
  for (const fixture of fixtures) {
    const row = catalog.projects.find(projectRow => projectRow.sessions.some(session => session.sessionId === fixture.id));
    assert.ok(row);
    assert.equal(row.slug, codexProjectForCwd(fixture.cwd).slug);
    assert.equal(row.slug.startsWith('----'), false);
    const params = { params: Promise.resolve({ slug: row.slug, sessionId: fixture.id }) };
    const base = `http://127.0.0.1/api/session/${row.slug}/${fixture.id}`;
    for (let reopen = 0; reopen < 2; reopen++) {
      const page = await pageGet(new Request(`${base}/page?provider=codex`), params);
      assert.equal(page.status, 200, await page.clone().text());
      const body = await page.json();
      assert.equal(body.sessionId, fixture.id);
      assert.equal(body.items.length, 2);
    }
    const exported = await exportGet(new Request(`${base}/export?provider=codex`), params);
    assert.equal(exported.status, 200, await exported.clone().text());
    assert.match(await exported.text(), /fixture completed/);
    const wrongParams = { params: Promise.resolve({ slug: codexProjectForCwd(otherProject).slug, sessionId: fixture.id }) };
    const wrongPage = await pageGet(new Request(`${base}/page?provider=codex`), wrongParams);
    const wrongExport = await exportGet(new Request(`${base}/export?provider=codex`), wrongParams);
    assert.equal(wrongPage.status, 404, 'an unrelated project must still be rejected');
    assert.equal(wrongExport.status, 404);
  }

  // A previously persisted catalog must be rebuilt before any stale slug can
  // become a renderer URL, including fallback to a previous generation.
  const store = new SessionCatalogStore(process.env.CORTEX_PROJECT_DIR!);
  const homeIdentity = sessionCatalogHomeIdentity('codex');
  const coverage = { complete: true, scannedRows: 1, source: 'provider-metadata' } as const;
  const oldRow = { provider: 'codex' as const, homeIdentity, slug: '----C--Projects-example', projectLabel: 'example', sessionId: fixtures[0].id, title: 'old cached session', updatedAt: 1 };
  const previous = store.write({ provider: 'codex', homeIdentity, rows: [oldRow], coverage });
  const old = store.write({ provider: 'codex', homeIdentity, rows: [oldRow], coverage });
  const scope = createHash('sha256').update(`codex\0${homeIdentity}`).digest('hex');
  for (const snapshot of [previous, old]) {
    const manifestPath = path.join(process.env.CORTEX_PROJECT_DIR!, '.cortex-run', 'session-index', `codex-${scope}`, snapshot.generation, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    delete manifest.codexPathPolicyVersion;
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  }
  assert.equal(readSessionCatalog('codex'), null, 'a pre-fix snapshot cannot seed a session URL');
  const refreshed = await refreshSessionCatalog('codex');
  assert.equal(refreshed.rows.length, fixtures.length);
  assert.equal(refreshed.rows.some(row => row.slug.startsWith('----')), false);
  assert.equal(store.read('codex', homeIdentity)?.generation, refreshed.generation);
  for (const provider of ['meta', 'local'] as const) {
    const identity = `fixture-${provider}`;
    const row = { ...oldRow, provider, homeIdentity: identity };
    const snapshot = store.write({ provider, homeIdentity: identity, rows: [row], coverage });
    const scope = createHash('sha256').update(`${provider}\0${identity}`).digest('hex');
    const file = path.join(process.env.CORTEX_PROJECT_DIR!, '.cortex-run', 'session-index', `${provider}-${scope}`, snapshot.generation, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (provider === 'meta') delete manifest.codexPathPolicyVersion;
    else manifest.codexPathPolicyVersion = 999;
    fs.writeFileSync(file, JSON.stringify(manifest));
    assert.equal(store.read(provider, identity), null);
  }
  const claudeIdentity = 'fixture-claude';
  const claude = store.write({ provider: 'claude', homeIdentity: claudeIdentity, rows: [{ ...oldRow, provider: 'claude', homeIdentity: claudeIdentity }], coverage });
  assert.equal(store.read('claude', claudeIdentity)?.generation, claude.generation, 'other providers retain their existing cache policy');
  assert.deepEqual(files.map(file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')), hashes, 'provider transcripts remain byte-identical');
  console.log('Codex session paths: SQLite/JSONL normalization, grouped chats, reopen/export, wrong-project rejection and old-cache rebuild passed.');
} finally {
  await closeWorker?.();
  os.homedir = originalHome;
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
  const relative = path.relative(os.tmpdir(), root);
  assert.ok(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
  fs.rmSync(root, { recursive: true, force: true });
}
}

void verify().catch(error => { console.error(error); process.exitCode = 1; });
