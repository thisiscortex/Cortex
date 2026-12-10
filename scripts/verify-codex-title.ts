import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCodexRolloutReader } from '../lib/engines/codex';
import { codexThreadMetadata, codexThreadNames, codexThreadNamesVerified } from '../lib/engines/codex-thread-names';
import { codexThreadNameRepairSql, fillBlankCodexThreadNames } from '../lib/engines/codex-thread-name-repair';
import { buildSessionTitlePrompt, normalizeGeneratedTitle, parseGeneratedTitleReply } from '../lib/session-title-generation';
import { parseClaudeTitleOutput } from '../lib/engines/claude-session-title';
import { appendClaudeSessionAiTitle, appendClaudeSessionTitle, readClaudeSessionTitleEntry } from '../lib/sessions';
import { sessionTitleStatus, trackSessionTitleJob } from '../lib/session-title-pending';

/**
 * Codex rollouts carry no title field, so a session's name comes from three
 * sources in order: the name Codex's own index generated, a title derived from
 * the first real user message, and finally the session id. The derived title is
 * the fragile one — a rollout opens with six-figure-byte preamble entries, and
 * the message a person actually typed can be another ~120KB of pasted image, so
 * anything that reads a fixed byte window cuts that entry in half and shows an
 * id instead.
 */

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-codex-title-'));
const sessionsDir = path.join(home, 'sessions');
let caseName = '';
let sessionCounter = 0;

const line = (entry: Record<string, unknown>) => `${JSON.stringify(entry)}\n`;
const meta = (cwd: string) => line({ type: 'session_meta', payload: { cwd, id: 'meta' } });
const userMessage = (text: string) =>
  line({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
/** A world_state-sized entry, the kind that pushes real messages deep into a rollout. */
const filler = (bytes: number) => line({ type: 'world_state', payload: { blob: 'x'.repeat(bytes) } });

function rollout(body: string): string {
  const id = `01a0${(++sessionCounter).toString(16).padStart(4, '0')}-0000-7000-8000-000000000000`;
  const file = path.join(sessionsDir, `rollout-2026-09-09T00-00-00-${id}.jsonl`);
  fs.writeFileSync(file, body);
  return id;
}

function titleOf(name: string, body: string): string | null {
  caseName = name;
  const id = rollout(body);
  const reader = createCodexRolloutReader(sessionsDir);
  return reader.findRollout(id)?.title ?? null;
}

function check(name: string, body: string, expected: string | null): void {
  assert.equal(titleOf(name, body), expected);
}

try {
  fs.mkdirSync(sessionsDir, { recursive: true });
  const cwd = os.homedir();

  check('plain-user-message', meta(cwd) + userMessage('fix the login bug'), 'fix the login bug');
  check('first-line-only', meta(cwd) + userMessage('resolve conflict\nthen push'), 'resolve conflict');

  // The attachment preamble is boilerplate; the request follows its heading.
  const preamble = (request: string, heading = '## My request:') =>
    `\n# Files mentioned by the user:\n\n## codex-clipboard-abc.png: /tmp/codex-clipboard-abc.png\n\n${heading}\n${request}`;
  check(
    'attachment-preamble-stripped',
    meta(cwd) + userMessage(preamble('a long title scrolls automatically')),
    'a long title scrolls automatically',
  );
  // The existing 60-character cap still applies to the recovered request.
  check(
    'preamble-request-still-capped',
    meta(cwd) + userMessage(preamble('when hovering a session with a long title the title scrolls automatically')),
    'when hovering a session with a long title the title scrolls ...',
  );
  check(
    'preamble-heading-variant',
    meta(cwd) + userMessage(preamble('add a button here', '## My request for Codex:')),
    'add a button here',
  );
  // A "# Files mentioned" heading that is merely part of prose is not a preamble.
  check(
    'heading-without-request-block',
    meta(cwd) + userMessage('# Files mentioned by the user:\nno request heading follows'),
    '# Files mentioned by the user:',
  );

  // The regression: the real message starts past one read and is itself larger
  // than one, so it only survives if entries are assembled across reads.
  check(
    'message-spanning-multiple-reads',
    meta(cwd) + filler(140_000) + filler(140_000) + userMessage(`deep request${' '.repeat(400_000)}`),
    'deep request',
  );

  // A multi-byte character landing on a read boundary must not be corrupted.
  caseName = 'multibyte-across-read-boundary';
  for (let pad = 262_100; pad < 262_150; pad++) {
    const title = titleOf(caseName, meta(cwd) + filler(pad) + userMessage('français accentué'));
    assert.equal(title, 'français accentué', `padding ${pad} corrupted the decoded title`);
  }

  // No usable user message: the reader reports nothing and the caller falls back.
  check('no-user-message', meta(cwd) + filler(100), null);

  // Tier 1: Codex's own generated name outranks the derived title.
  caseName = 'thread-name-outranks-derived-title';
  const namedId = rollout(meta(cwd) + userMessage('raw first line nobody wants'));
  const db = path.join(home, 'state_9.sqlite');
  try {
    execFileSync('sqlite3', [
      db,
      'create table threads (id TEXT PRIMARY KEY, name TEXT);',
      `insert into threads (id, name) values ('${namedId}', 'Generated short name');`,
    ], { timeout: 10_000 });
  } catch {
    console.log('verify:codex-title — sqlite3 CLI unavailable, skipping the thread-name tier');
  }
  if (fs.existsSync(db)) {
    const reader = createCodexRolloutReader(sessionsDir);
    reader.invalidate();
    const named = reader.listProjects().flatMap((p) => p.sessions).find((s) => s.sessionId === namedId);
    assert.equal(named?.title, 'Generated short name');

    assert.equal(codexThreadNames(home).get(namedId), 'Generated short name');
    execFileSync('sqlite3', [db, "update threads set name = 'Renamed short name' where id = '" + namedId + "';"], { timeout: 10_000 });
    assert.equal(codexThreadNames(home).get(namedId), 'Renamed short name', 'a changed thread index invalidates the title cache immediately');
    reader.invalidate();
    const renamed = reader.listProjects().flatMap((p) => p.sessions).find((s) => s.sessionId === namedId);
    assert.equal(renamed?.title, 'Renamed short name');

    // A corrupted/locked index is not equivalent to a verified empty index.
    // Keep the last good name for display, bypass conditional summary caching,
    // and recover after the provider index becomes readable again.
    fs.writeFileSync(db, 'not a sqlite database');
    assert.equal(codexThreadNamesVerified(home), false);
    assert.equal(codexThreadNames(home).get(namedId), 'Renamed short name');
    fs.rmSync(db, { force: true });
    execFileSync('sqlite3', [
      db,
      'create table threads (id TEXT PRIMARY KEY, name TEXT);',
      `insert into threads (id, name) values ('${namedId}', 'Recovered short name');`,
    ], { timeout: 10_000 });
    assert.equal(codexThreadNamesVerified(home), true);
    assert.equal(codexThreadNames(home).get(namedId), 'Recovered short name');

    execFileSync('sqlite3', [db, "update threads set name = '   ' where id = '" + namedId + "';"], { timeout: 10_000 });
    assert.equal(codexThreadNames(home).get(namedId), undefined, 'empty/whitespace provider names must be absent');
    reader.invalidate();
    const cleared = reader.listProjects().flatMap((p) => p.sessions).find((s) => s.sessionId === namedId);
    assert.equal(cleared?.title, 'raw first line nobody wants', 'an empty provider name falls back to the derived title');

    // A thread held by a long-lived app-server can keep `threads.name` empty
    // after `thread/name/set`; the rename log in session_index.jsonl wins.
    const indexFile = path.join(home, 'session_index.jsonl');
    fs.writeFileSync(indexFile, JSON.stringify({ id: namedId, thread_name: 'Agent rename', updated_at: '2026-11-15T17:11:54Z' }) + '\n');
    assert.equal(codexThreadNames(home).get(namedId), 'Agent rename', 'a logged rename shows although threads.name is empty');
    fs.appendFileSync(indexFile, JSON.stringify({ id: namedId, thread_name: 'Second rename', updated_at: '2026-11-15T17:12:00Z' }) + '\n{"id":"torn');
    assert.equal(codexThreadNames(home).get(namedId), 'Second rename', 'the last logged rename wins and a torn line is skipped');
    execFileSync('sqlite3', [db, "update threads set name = 'Stale sqlite name' where id = '" + namedId + "';"], { timeout: 10_000 });
    assert.equal(codexThreadNames(home).get(namedId), 'Second rename', 'the rename log outranks a stale threads.name');
    reader.invalidate();
    const logged = reader.listProjects().flatMap((p) => p.sessions).find((s) => s.sessionId === namedId);
    assert.equal(logged?.title, 'Second rename');
    fs.rmSync(indexFile, { force: true });

    // A session Codex never named keeps its derived title rather than blanking.
    const derived = reader.listProjects().flatMap((p) => p.sessions)
      .find((s) => s.title === 'fix the login bug');
    assert.ok(derived, 'a rollout with no row in the index must keep its derived title');
  }

  // A Codex home with no index at all must not break listing.
  caseName = 'missing-index-is-not-fatal';
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-codex-bare-'));
  try {
    const bareSessions = path.join(bare, 'sessions');
    fs.mkdirSync(bareSessions, { recursive: true });
    fs.writeFileSync(
      path.join(bareSessions, 'rollout-2026-09-09T00-00-00-01a0ffff-0000-7000-8000-000000000000.jsonl'),
      meta(cwd) + userMessage('still works'),
    );
    const sessions = createCodexRolloutReader(bareSessions).listProjects().flatMap((p) => p.sessions);
    assert.equal(sessions[0]?.title, 'still works');
  } finally {
    fs.rmSync(bare, { recursive: true, force: true });
  }

  caseName = 'generated title parsing';
  assert.equal(parseGeneratedTitleReply('{"title":"Check bot status","description":"bot"}'), 'Check bot status');
  assert.equal(parseGeneratedTitleReply('{"title":"  \\"Fix login bug.\\"  "}'), 'Fix login bug', 'quotes and trailing punctuation are dropped');
  assert.equal(parseGeneratedTitleReply('{"title":"a\\nb"}'), 'a b', 'a title is one line');
  assert.equal(parseGeneratedTitleReply('{"title":"   "}'), null);
  assert.equal(parseGeneratedTitleReply('not json'), null);
  assert.equal(parseGeneratedTitleReply('{"description":"x"}'), null);
  assert.equal(Array.from(normalizeGeneratedTitle('é'.repeat(80)) ?? '').length, 60, 'titles are capped at 60 characters');
  assert.ok(buildSessionTitlePrompt('alive ?').endsWith('User prompt:\nalive ?'), 'the user text closes the prompt');

  caseName = 'claude title output parsing';
  assert.equal(parseClaudeTitleOutput(JSON.stringify({ is_error: false, structured_output: { title: 'Liveness check.', description: 'x' } })), 'Liveness check');
  assert.equal(parseClaudeTitleOutput(JSON.stringify({ is_error: true, structured_output: { title: 'Ignored' } })), null, 'an error result names nothing');
  assert.equal(parseClaudeTitleOutput(JSON.stringify({ result: 'Liveness check' })), null, 'only the structured field counts');
  assert.equal(parseClaudeTitleOutput('not json'), null);

  caseName = 'claude generated title entry';
  const claudeProjects = path.join(home, 'claude-projects');
  const claudeId = '0e1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
  fs.mkdirSync(path.join(claudeProjects, '-proj'), { recursive: true });
  fs.writeFileSync(path.join(claudeProjects, '-proj', `${claudeId}.jsonl`), line({ type: 'user', message: { role: 'user', content: 'alive ?' } }));
  assert.equal(readClaudeSessionTitleEntry('-proj', claudeId, claudeProjects), null, 'the first message is not an explicit title');
  appendClaudeSessionAiTitle('-proj', claudeId, 'Liveness check', claudeProjects);
  assert.equal(readClaudeSessionTitleEntry('-proj', claudeId, claudeProjects), 'Liveness check');
  appendClaudeSessionTitle('-proj', claudeId, 'My name', claudeProjects);
  assert.equal(readClaudeSessionTitleEntry('-proj', claudeId, claudeProjects), 'My name', 'a user rename outranks the generated title');
  assert.equal(readClaudeSessionTitleEntry('-proj', 'missing', claudeProjects), null);

  caseName = 'title job pending registry';
  let finishJob!: (title: string | null) => void;
  trackSessionTitleJob('codex', 'job-a', new Promise<string | null>((resolve) => { finishJob = resolve; }));
  trackSessionTitleJob('codex', 'job-b', Promise.reject(new Error('generation failed')));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(sessionTitleStatus('codex', ['job-a', 'job-x']), { pending: ['job-a'], titles: {} });
  assert.deepEqual(sessionTitleStatus('claude', ['job-a']), { pending: [], titles: {} }, 'jobs are scoped by provider');
  finishJob('Check bot status');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    sessionTitleStatus('codex', ['job-a', 'job-b']),
    { pending: [], titles: { 'job-a': 'Check bot status' } },
    'a settled job reports its title; a failed one only stops being pending',
  );

  // A blank threads.name is filled from the rename log, in Codex's own format.
  caseName = 'blank-thread-name-repair';
  {
    const repairHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-codex-repair-'));
    try {
      const repairDb = path.join(repairHome, 'state_5.sqlite');
      execFileSync('sqlite3', [repairDb,
        'create table threads (id TEXT PRIMARY KEY, name TEXT, cwd TEXT, updated_at INTEGER, updated_at_ms INTEGER);',
        "insert into threads (id, name) values ('blank-1', NULL), ('blank-2', '  '), ('named-1', 'Kept name');",
      ], { timeout: 10_000 });
      const names = (sql: string) => execFileSync('sqlite3', [repairDb, sql], { encoding: 'utf8' }).trim();
      assert.equal(fillBlankCodexThreadNames(repairDb, [
        { id: 'blank-1', name: "Agent's rename" },
        { id: 'blank-2', name: 'Second' },
        { id: 'named-1', name: 'Must not replace' },
        { id: 'missing-1', name: 'Must not insert' },
        { id: "bad'; drop table threads; --", name: 'Rejected id' },
      ]), 2, 'only the two blank rows are filled');
      assert.equal(names("select name from threads where id='blank-1'"), "Agent's rename", 'quotes are escaped, not executed');
      assert.equal(names("select name from threads where id='blank-2'"), 'Second');
      assert.equal(names("select name from threads where id='named-1'"), 'Kept name', 'an existing name is never replaced');
      assert.equal(names("select count(*) from threads"), '3', 'no row is inserted or dropped');
      assert.equal(codexThreadNameRepairSql([{ id: 'x', name: '   ' }]), '', 'a blank name writes nothing');
      assert.equal(fillBlankCodexThreadNames(path.join(repairHome, 'absent', 'state_5.sqlite'), [{ id: 'blank-1', name: 'n' }]), null, 'an unwritable database reports failure');

      // Reading the catalog metadata schedules the fill for a blank row the log names.
      execFileSync('sqlite3', [repairDb, "insert into threads (id, name) values ('blank-3', NULL);"]);
      fs.writeFileSync(path.join(repairHome, 'session_index.jsonl'), JSON.stringify({ id: 'blank-3', thread_name: 'From the log', updated_at: '2026-11-15T17:11:54Z' }) + '\n');
      assert.equal(codexThreadMetadata(repairHome).get('blank-3')?.name, 'From the log', 'the log name shows before the repair lands');
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.equal(names("select name from threads where id='blank-3'"), 'From the log', 'the blank row is filled after the read');
    } finally {
      fs.rmSync(repairHome, { recursive: true, force: true });
    }
  }

  // The same statement against a copy of a real Codex state database schema.
  const realDb = path.join(os.homedir(), '.codex', 'state_5.sqlite');
  if (fs.existsSync(realDb)) {
    const copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-codex-real-'));
    try {
      const copy = path.join(copyDir, 'state_5.sqlite');
      execFileSync('sqlite3', [realDb, `.backup '${copy}'`], { timeout: 30_000 });
      const id = execFileSync('sqlite3', [copy, 'select id from threads limit 1'], { encoding: 'utf8' }).trim();
      if (id) {
        execFileSync('sqlite3', [copy, `update threads set name = NULL where id = '${id}'`]);
        assert.equal(fillBlankCodexThreadNames(copy, [{ id, name: 'Real schema fill' }]), 1);
        assert.equal(execFileSync('sqlite3', [copy, `select name from threads where id = '${id}'`], { encoding: 'utf8' }).trim(), 'Real schema fill');
      }
    } finally {
      fs.rmSync(copyDir, { recursive: true, force: true });
    }
  }

  console.log('verify:codex-title — all Codex title cases pass');
} catch (error) {
  console.error(`verify:codex-title — failed on case "${caseName}"`);
  throw error;
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
