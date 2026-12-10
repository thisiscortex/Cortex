import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Engine } from '../lib/engines/types';
import type { Project } from '../lib/types';
import { deleteProjectSessions, ProjectSessionsError } from '../lib/project-sessions';
import { mergeSessionCatalogProjectInventory } from '../lib/session-catalog/service';
import type { SessionCatalogRow } from '../lib/session-catalog/types';

function project(sessionIds: string[]): Project {
  return {
    slug: 'resources-standalone',
    label: 'RESOURCES/STANDALONE',
    sessions: sessionIds.map((sessionId) => ({ sessionId, title: sessionId, mtime: 0 })),
  } as Project;
}

function engineWith(
  deleteSession?: Engine['deleteSession'],
  getSessionFilePath?: Engine['getSessionFilePath'],
): Engine {
  return {
    kind: 'claude',
    listProjects: () => [],
    readSession: () => ({} as any),
    runTurn: async () => ({} as any),
    deleteSession,
    getSessionFilePath,
  } as Engine;
}

// The route deletes the fresh catalog + engine union, never just a capped UI/engine page.
{
  const provider = 'codex' as const;
  const homeIdentity = 'fixture-home';
  const catalogRows: SessionCatalogRow[] = Array.from({ length: 12 }, (_, index) => ({
    provider,
    homeIdentity,
    slug: 'resources-standalone',
    projectLabel: 'RESOURCES/STANDALONE',
    sessionId: `session-${index}`,
    title: `Catalog ${index}`,
    updatedAt: index,
  }));
  const merged = mergeSessionCatalogProjectInventory('resources-standalone', project(catalogRows.slice(0, 5).map((row) => row.sessionId)), catalogRows);
  assert.equal(merged?.sessions.length, 12);
  assert.equal(new Set(merged?.sessions.map((session) => session.sessionId)).size, 12);
}

/** A transcript store on disk: one directory holding one .jsonl per session. */
function transcriptStore(sessionIds: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-folder-delete-'));
  for (const sessionId of sessionIds) fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), '{}\n');
  const engine = engineWith(
    (_slug, sessionId) => { fs.unlinkSync(path.join(dir, `${sessionId}.jsonl`)); },
    (_slug, sessionId) => path.join(dir, `${sessionId}.jsonl`),
  );
  return { dir, engine };
}

// Every conversation in the folder is deleted, one at a time — no filesystem work.
{
  const removed: string[] = [];
  const result = deleteProjectSessions(
    engineWith((slug, sessionId) => { removed.push(`${slug}:${sessionId}`); }),
    project(['a', 'b', 'c']),
  );
  assert.deepEqual(removed, ['resources-standalone:a', 'resources-standalone:b', 'resources-standalone:c']);
  assert.deepEqual(result.deleted, ['a', 'b', 'c']);
  assert.deepEqual(result.failed, []);
}

// One unreadable conversation does not abort the rest of the folder.
{
  const result = deleteProjectSessions(
    engineWith((_slug, sessionId) => { if (sessionId === 'b') throw new Error('locked'); }),
    project(['a', 'b', 'c']),
  );
  assert.deepEqual(result.deleted, ['a', 'c']);
  assert.deepEqual(result.failed, [{ sessionId: 'b', error: 'locked' }]);
}

// A folder where nothing could be deleted surfaces as a server error.
{
  assert.throws(
    () => deleteProjectSessions(engineWith(() => { throw new Error('locked'); }), project(['a'])),
    (error: unknown) => error instanceof ProjectSessionsError && error.status === 500,
  );
}

// An empty folder is a no-op success, not an error.
{
  const result = deleteProjectSessions(engineWith(() => {}), project([]));
  assert.deepEqual(result, { deleted: [], failed: [] });
}

// Providers without session deletion are rejected up front.
{
  assert.throws(
    () => deleteProjectSessions(engineWith(undefined), project(['a'])),
    (error: unknown) => error instanceof ProjectSessionsError && error.status === 400,
  );
}

// The emptied transcript directory is cleaned up once every session is gone.
{
  const { dir, engine } = transcriptStore(['a', 'b']);
  deleteProjectSessions(engine, project(['a', 'b']));
  assert.equal(fs.existsSync(dir), false);
}

// A store that still holds anything else survives — cleanup never forces.
{
  const { dir, engine } = transcriptStore(['a']);
  fs.writeFileSync(path.join(dir, 'keep-me.txt'), 'not a transcript');
  deleteProjectSessions(engine, project(['a']));
  assert.equal(fs.existsSync(path.join(dir, 'keep-me.txt')), true);
  fs.rmSync(dir, { recursive: true, force: true });
}

// A partially failed folder keeps its directory, and cleanup never throws.
{
  const { dir, engine } = transcriptStore(['a', 'b']);
  const result = deleteProjectSessions(engine, project(['a', 'missing', 'b']));
  assert.deepEqual(result.deleted, ['a', 'b']);
  assert.equal(result.failed.length, 1);
  assert.equal(fs.existsSync(dir), true);
  fs.rmSync(dir, { recursive: true, force: true });
}

// A read-only parent makes `rmdir` fail while the transcripts inside still
// delete — deleting a file needs write on its own directory, removing that
// directory needs write on the parent. Cleanup must swallow the EACCES.
// Root ignores these bits, and Windows does not model them this way.
if (process.platform !== 'win32' && process.getuid?.() !== 0) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-folder-delete-ro-'));
  const dir = path.join(parent, 'store');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'a.jsonl'), '{}\n');
  const engine = engineWith(
    (_slug, sessionId) => { fs.unlinkSync(path.join(dir, `${sessionId}.jsonl`)); },
    (_slug, sessionId) => path.join(dir, `${sessionId}.jsonl`),
  );
  fs.chmodSync(parent, 0o555);
  try {
    const result = deleteProjectSessions(engine, project(['a']));
    assert.deepEqual(result.deleted, ['a']);
    assert.deepEqual(result.failed, []);
    assert.equal(fs.existsSync(path.join(dir, 'a.jsonl')), false, 'conversation is deleted');
    assert.equal(fs.existsSync(dir), true, 'undeletable directory is left in place');
  } finally {
    fs.chmodSync(parent, 0o755);
    fs.rmSync(parent, { recursive: true, force: true });
  }
}

console.log('verify:folder-delete ok');
