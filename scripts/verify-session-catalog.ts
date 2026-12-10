import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCodexRolloutReader } from '../lib/engines/codex';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-catalog-'));

function slugFor(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

function filePath(sessionsDir: string, id: string): string {
  return path.join(sessionsDir, '2026', '09', 'rollout-2026-09-15-' + id + '.jsonl');
}

function writeRollout(sessionsDir: string, id: string, cwd: string) {
  const file = filePath(sessionsDir, id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [
    JSON.stringify({ type: 'turn_context', payload: { cwd, session_id: id, model: 'fixture-model' } }),
    JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'fixture title' }] } }),
    JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'fixture answer' }] } }),
  ].join('\n') + '\n');
  return file;
}

function sessionId(index: number): string {
  return '00000000-0000-4000-8000-' + index.toString(16).padStart(12, '0');
}

try {
  const sessionsA = path.join(root, 'home-a', '.codex', 'sessions');
  const sessionsB = path.join(root, 'home-b', '.codex', 'sessions');
  const cwdA = '/tmp/cortex-catalog/a-b';
  const cwdB = '/tmp/cortex-catalog/a_b';
  const slug = slugFor(cwdA);
  const idA = sessionId(1);
  const idB = sessionId(2);
  writeRollout(sessionsA, idA, cwdA);
  writeRollout(sessionsA, idB, cwdB);

  const readerA = createCodexRolloutReader(sessionsA, 'codex');
  assert.equal(readerA.getCachedSessionSummary(slug, idA), null, 'a summary is unavailable before the first parse');
  readerA.readSession(slug, idA);
  assert.equal(readerA.getCachedSessionSummary(slug, idA)?.messageCount, 2, 'the parsed target supplies an ETag-safe message count');
  const titleDb = path.join(root, 'home-a', '.codex', 'state_9.sqlite');
  execFileSync('sqlite3', [
    titleDb,
    "create table threads (id TEXT PRIMARY KEY, name TEXT); insert into threads (id, name) values ('" + idA + "', 'Fixture title one');",
  ], { timeout: 10_000 });
  assert.equal(readerA.getCachedSessionSummary(slug, idA)?.title, 'Fixture title one');
  execFileSync('sqlite3', [titleDb, "update threads set name = 'Fixture title two' where id = '" + idA + "';"], { timeout: 10_000 });
  assert.equal(readerA.getCachedSessionSummary(slug, idA)?.title, 'Fixture title two', 'a changed title index updates the cached session summary');
  assert.equal(readerA.getSessionDirectory(slug, idA), path.resolve(cwdA));
  assert.equal(readerA.getSessionDirectory(slug, idB), path.resolve(cwdB));
  const pageSource = readerA.getSessionPageSource(slug, idA);
  assert.equal(pageSource?.filePath, filePath(sessionsA, idA));
  assert.equal(pageSource?.sessionsDir, sessionsA);
  assert.equal(pageSource?.cwd, path.resolve(cwdA));
  assert.equal(pageSource?.title, 'Fixture title two');
  assert.equal(pageSource?.mtimeMs, fs.statSync(filePath(sessionsA, idA)).mtimeMs);
  assert.match(pageSource?.fileRevision || '', /^\d+:\d+:\d+:/, 'page reads derive their exact rollout revision without a full transcript read');
  assert.equal(readerA.getSessionPageSource(slug + '-wrong', idA), null, 'a page read must not borrow a rollout from another slug');
  assert.equal(readerA.getProjectDirectory(slug), null, 'two cwd values that encode to one slug remain ambiguous for project actions');
  assert.equal(readerA.getSessionDirectory(slug + '-wrong', idA), null, 'wrong sidebar slug cannot borrow a cwd');

  const outsideId = sessionId(3);
  const outsideCwd = '/tmp/cortex-catalog/outside';
  const outsideFile = writeRollout(sessionsA, outsideId, outsideCwd);
  const older = new Date('2020-01-01T00:00:00.000Z');
  fs.utimesSync(outsideFile, older, older);
  for (let index = 0; index < 501; index += 1) {
    writeRollout(sessionsA, sessionId(index + 100), '/tmp/cortex-catalog/newer-' + index);
  }
  assert.equal(
    readerA.getSessionDirectory(slugFor(outsideCwd), outsideId),
    path.resolve(outsideCwd),
    'a session outside the top 500 metadata list remains directly resolvable',
  );

  const priorStat = fs.statSync(filePath(sessionsA, idA));
  const replacement = path.join(root, 'replacement.jsonl');
  const replacementCwd = '/tmp/cortex-catalog/a_b';
  fs.writeFileSync(replacement, fs.readFileSync(filePath(sessionsA, idA), 'utf8').replace(cwdA, replacementCwd));
  fs.utimesSync(replacement, priorStat.atime, priorStat.mtime);
  fs.renameSync(replacement, filePath(sessionsA, idA));
  assert.equal(
    readerA.getSessionDirectory(slug, idA),
    path.resolve(replacementCwd),
    'an atomic replacement with the same mtime and size must not reuse the old rollout cache',
  );

  const sharedId = sessionId(9);
  const secondCwd = '/tmp/cortex-catalog/second-home';
  writeRollout(sessionsB, sharedId, secondCwd);
  const readerB = createCodexRolloutReader(sessionsB, 'meta');
  assert.equal(readerB.getSessionDirectory(slugFor(secondCwd), sharedId), path.resolve(secondCwd));
  assert.equal(readerA.getSessionDirectory(slugFor(secondCwd), sharedId), null, 'readers with different homes do not share entries');

  fs.unlinkSync(filePath(sessionsA, idB));
  assert.equal(readerA.getSessionDirectory(slug, idB), null, 'deleted rollout has no fallback project directory');
  console.log('Session catalog resolver verification passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
