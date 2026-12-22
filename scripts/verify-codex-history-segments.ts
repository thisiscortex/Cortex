import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as zlib from 'node:zlib';
import { clearCodexRolloutHeaderFacts, createCodexRolloutReader } from '../lib/engines/codex';
import { rolloutFileIdentity, supersedesRolloutHead } from '../lib/engines/codex-history-chain';
import { scanCodexCatalogProjects } from '../lib/session-catalog/adapters';

/**
 * Codex paginated history segments, with record shapes copied from
 * codex-cli 0.162.1 `thread/revert` output: a segment opens with a
 * session_meta carrying `history_mode: "paginated"` and `history_base`, its
 * ordinals continue the base's, and the base may itself be a segment.
 */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-codex-segments-'));
const sessionsDir = path.join(root, '.codex', 'sessions');
const effectiveDir = path.join(root, 'effective');
const dayDir = path.join(sessionsDir, '2026', '10', '20');
fs.mkdirSync(dayDir, { recursive: true });
const cwd = path.join(root, 'project');

const id = (n: number) => `01a1578e-79c7-7503-b56f-${n.toString(16).padStart(12, '0')}`;
const seg = (n: number) => `01a1578f-${n.toString(16).padStart(4, '0')}-7833-a30b-5c5f31a6a2b9`;

function meta(threadId: string, ordinal: number, base?: { thread_id: string; end_ordinal_exclusive: number; end_byte_offset: number } | null) {
  return JSON.stringify({
    timestamp: '2026-10-20T04:25:18.000Z',
    ordinal,
    type: 'session_meta',
    payload: {
      session_id: threadId, id: threadId, cwd, originator: 'codex_exec', cli_version: '0.162.1', source: 'exec',
      thread_source: 'user', base_instructions: 'x'.repeat(2048), history_mode: 'paginated',
      ...(base ? { history_base: base } : {}),
    },
  });
}
function subagentMeta(parentId: string, childId: string) {
  return JSON.stringify({
    timestamp: '2026-10-20T12:00:00.000Z', ordinal: 0, type: 'session_meta',
    payload: {
      id: childId, session_id: parentId, cwd, originator: 'cortex', thread_source: 'subagent', parent_thread_id: parentId,
      source: { subagent: { thread_spawn: { parent_thread_id: parentId, depth: 1, agent_path: '/root/probe' } } },
    },
  });
}
function forkMeta(parentId: string, forkId: string) {
  return JSON.stringify({
    timestamp: '2026-10-20T12:02:00.000Z', ordinal: 0, type: 'session_meta',
    payload: {
      id: forkId, session_id: forkId, cwd, originator: 'cortex', thread_source: 'user',
      source: 'exec', forked_from_id: parentId,
    },
  });
}
function turn(text: string, reply: string, ordinal: number): string[] {
  const turnId = `turn-${text.replace(/\W+/g, '-').toLowerCase()}`;
  const rows = [
    { type: 'event_msg', payload: { type: 'thread_settings_applied', thread_settings: { model: 'gpt-fixture' } } },
    { type: 'event_msg', payload: { type: 'task_started', turn_id: turnId } },
    { type: 'turn_context', payload: { turn_id: turnId, cwd, model: 'gpt-fixture' } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: reply }] } },
    { type: 'event_msg', payload: { type: 'task_complete', turn_id: turnId, last_agent_message: reply } },
  ];
  return rows.map((row, index) => JSON.stringify({ timestamp: '2026-10-20T04:25:20.000Z', ordinal: ordinal + index, ...row }));
}
const TURN_RECORDS = 6;
function write(name: string, lines: string[]): string {
  const file = path.join(dayDir, name);
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  return file;
}
function offsetAfter(lines: string[], count: number): number {
  return Buffer.byteLength(`${lines.slice(0, count).join('\n')}\n`);
}
const userTexts = (messages: readonly { role: string; text: string }[]) => messages.filter((m) => m.role === 'user').map((m) => m.text);

try {
  // Filename identity and head ordering.
  const baseName = `rollout-2026-10-20T11-25-18-${id(1)}.jsonl`;
  assert.deepEqual(rolloutFileIdentity(baseName), { threadId: id(1), segmentId: null, historyId: id(1) });
  assert.deepEqual(rolloutFileIdentity(`rollout-2026-10-20T11-26-08-${id(1)}_${seg(1)}.jsonl.zst`), { threadId: id(1), segmentId: seg(1), historyId: seg(1) });
  assert.equal(supersedesRolloutHead(rolloutFileIdentity(`rollout-x-${id(1)}_${seg(2)}.jsonl`)!, rolloutFileIdentity(`rollout-x-${id(1)}_${seg(1)}.jsonl`)!), true);
  assert.equal(supersedesRolloutHead(rolloutFileIdentity(baseName)!, rolloutFileIdentity(`rollout-x-${id(1)}_${seg(1)}.jsonl`)!), false);

  // 1. Thread A: ALPHA BRAVO CHARLIE, revert before BRAVO, then DELTA ECHO,
  //    revert before ECHO again: a chained segment whose base is a segment id.
  const a0 = [meta(id(1), 0), ...turn('Reply with exactly: ALPHA', 'ALPHA', 1), ...turn('Reply with exactly: BRAVO', 'BRAVO', 7), ...turn('Reply with exactly: CHARLIE', 'CHARLIE', 13)];
  const aBaseOffset = offsetAfter(a0, 1 + TURN_RECORDS);
  write(baseName, a0);
  const a1 = [meta(id(1), 7, { thread_id: id(1), end_ordinal_exclusive: 7, end_byte_offset: aBaseOffset }), ...turn('Reply with exactly: DELTA', 'DELTA', 8), ...turn('Reply with exactly: ECHO', 'ECHO', 14)];
  write(`rollout-2026-10-20T11-26-08-${id(1)}_${seg(1)}.jsonl`, a1);
  const a2 = [meta(id(1), 14, { thread_id: seg(1), end_ordinal_exclusive: 14, end_byte_offset: offsetAfter(a1, 1 + TURN_RECORDS) })];
  const aHead = write(`rollout-2026-10-20T11-26-28-${id(1)}_${seg(2)}.jsonl`, a2);

  // 2. Thread B: compressed base, compressed first segment, plain head.
  const b0 = [meta(id(2), 0), ...turn('Compressed one', 'C1', 1), ...turn('Compressed two', 'C2', 7)];
  const bBase = write(`rollout-2026-10-20T09-00-00-${id(2)}.jsonl`, b0);
  const b1 = [meta(id(2), 7, { thread_id: id(2), end_ordinal_exclusive: 7, end_byte_offset: offsetAfter(b0, 1 + TURN_RECORDS) }), ...turn('Compressed three', 'C3', 8)];
  const bSeg = write(`rollout-2026-10-20T09-10-00-${id(2)}_${seg(3)}.jsonl`, b1);
  const b2 = [meta(id(2), 14, { thread_id: seg(3), end_ordinal_exclusive: 14, end_byte_offset: offsetAfter(b1, 1 + TURN_RECORDS) }), ...turn('Plain four', 'P4', 14)];
  write(`rollout-2026-10-20T09-20-00-${id(2)}_${seg(4)}.jsonl`, b2);
  for (const file of [bBase, bSeg]) {
    const native = (zlib as typeof zlib & { zstdCompressSync?: (input: Buffer) => Buffer }).zstdCompressSync;
    if (typeof native === 'function') {
      fs.writeFileSync(`${file}.zst`, native(fs.readFileSync(file)));
      fs.rmSync(file);
    } else {
      execFileSync('zstd', ['-q', '--rm', file]);
    }
  }

  // 3. Thread C: a base-less paginated segment is a whole fresh history.
  write(`rollout-2026-10-20T08-00-00-${id(3)}.jsonl`, [meta(id(3), 0), ...turn('Abandoned first try', 'X', 1)]);
  write(`rollout-2026-10-20T08-01-00-${id(3)}_${seg(5)}.jsonl`, [meta(id(3), 0), ...turn('Fresh restart', 'Y', 1)]);

  // 4. Thread D: an offset inside a record fails closed to the segment alone.
  const d0 = [meta(id(4), 0), ...turn('Damaged base', 'D1', 1)];
  write(`rollout-2026-10-20T07-00-00-${id(4)}.jsonl`, d0);
  write(`rollout-2026-10-20T07-01-00-${id(4)}_${seg(6)}.jsonl`, [meta(id(4), 7, { thread_id: id(4), end_ordinal_exclusive: 7, end_byte_offset: offsetAfter(d0, 3) - 5 }), ...turn('After damage', 'D2', 8)]);

  // 5. Thread E: a cycle between two segments fails closed.
  write(`rollout-2026-10-20T06-00-00-${id(5)}_${seg(7)}.jsonl`, [meta(id(5), 1, { thread_id: seg(8), end_ordinal_exclusive: 1, end_byte_offset: 10 }), ...turn('Cycle seven', 'E7', 2)]);
  write(`rollout-2026-10-20T06-01-00-${id(5)}_${seg(8)}.jsonl`, [meta(id(5), 1, { thread_id: seg(7), end_ordinal_exclusive: 1, end_byte_offset: 10 }), ...turn('Cycle eight', 'E8', 2)]);

  // 6. Mismatched ordinals fail closed.
  const f0 = [meta(id(6), 0), ...turn('Ordinal base', 'F1', 1)];
  write(`rollout-2026-10-20T05-00-00-${id(6)}.jsonl`, f0);
  write(`rollout-2026-10-20T05-01-00-${id(6)}_${seg(9)}.jsonl`, [meta(id(6), 9, { thread_id: id(6), end_ordinal_exclusive: 9, end_byte_offset: offsetAfter(f0, 1 + TURN_RECORDS) }), ...turn('Ordinal head', 'F2', 9)]);

  // Child-agent rollouts live beside root sessions and carry the parent's
  // session_id. They must not become root catalog rows, and deleting the root
  // must remove its child-owned history too.
  const childId = id(7);
  const childFile = write(`rollout-2026-10-20T12-00-00-${childId}.jsonl`, [
    subagentMeta(id(1), childId),
    ...turn('Child-only task', 'CHILD', 1),
  ]);
  const grandchildId = id(8);
  const grandchildFile = write(`rollout-2026-10-20T12-01-00-${grandchildId}.jsonl`, [
    subagentMeta(childId, grandchildId),
    ...turn('Grandchild-only task', 'GRANDCHILD', 1),
  ]);
  const forkId = id(9);
  const forkFile = write(`rollout-2026-10-20T12-02-00-${forkId}.jsonl`, [
    forkMeta(id(1), forkId),
    ...turn('Ordinary user fork', 'FORK', 1),
  ]);

  const warnings: unknown[] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => { warnings.push(args); };
  const reader = createCodexRolloutReader(sessionsDir, 'codex', { effectiveHistoryDir: effectiveDir });
  const read = (n: number) => reader.readSession('ignored', id(n));

  assert.deepEqual(userTexts(read(1).messages), ['Reply with exactly: ALPHA', 'Reply with exactly: DELTA']);
  assert.deepEqual(read(1).messages.map((m) => m.text), ['Reply with exactly: ALPHA', 'ALPHA', 'Reply with exactly: DELTA', 'DELTA']);
  assert.equal(reader.getSessionFilePath('ignored', id(1)), aHead, 'the provider file is the newest segment');
  assert.equal(reader.findRollout(id(1))?.filePath, aHead);
  assert.deepEqual(userTexts(read(2).messages), ['Compressed one', 'Compressed three', 'Plain four']);
  assert.deepEqual(userTexts(read(3).messages), ['Fresh restart']);
  assert.deepEqual(userTexts(read(4).messages), ['After damage']);
  assert.equal(userTexts(read(5).messages).length, 1);
  assert.deepEqual(userTexts(read(6).messages), ['Ordinal head']);
  console.warn = warn;
  const reasons = warnings.map((args) => (args as [string, { reason: string }])[1].reason).sort();
  assert.deepEqual(reasons, ['chain_cycle', 'offset_not_boundary', 'ordinal_mismatch']);

  // Listing: one row per thread, never a segment id, titled by the root prompt.
  const rows = reader.listProjects().flatMap((project) => project.sessions);
  assert.deepEqual(rows.map((row) => row.sessionId).sort(), [1, 2, 3, 4, 5, 6, 9].map(id).sort());
  assert.equal(rows.find((row) => row.sessionId === id(1))?.title, 'Reply with exactly: ALPHA');
  const catalog = scanCodexCatalogProjects(sessionsDir, 'codex').projects.flatMap((project) => project.sessions);
  assert.equal(catalog.filter((row) => row.sessionId === id(1)).length, 1);
  assert.ok(!catalog.some((row) => row.sessionId.startsWith('01a1578f')), 'a compressed segment is not its own row');
  assert.equal(catalog.find((row) => row.sessionId === id(1))?.title, 'Reply with exactly: ALPHA');
  assert.equal(catalog.find((row) => row.sessionId === id(1))?.mtime, fs.statSync(aHead).mtimeMs);
  assert.equal(catalog.some((row) => row.sessionId === childId), false, 'a child-agent rollout is not a root catalog row');
  assert.equal(catalog.some((row) => row.sessionId === grandchildId), false, 'a nested child-agent rollout is not a root catalog row');
  assert.equal(catalog.some((row) => row.sessionId === forkId), true, 'an ordinary user fork remains a root catalog row');

  // Page source: the effective file, below a Cortex-owned read root.
  const slug = reader.findRollout(id(1))!.slug;
  const page = reader.getSessionPageSource(slug, id(1))!;
  assert.equal(page.readRoot, effectiveDir);
  assert.equal(path.dirname(page.filePath), effectiveDir);
  assert.equal(page.title, 'Reply with exactly: ALPHA');
  assert.equal(page.cwd, cwd);
  const effectiveText = fs.readFileSync(page.filePath, 'utf8');
  assert.ok(effectiveText.startsWith(a2[0]), 'the head session_meta opens the effective file');
  assert.equal(effectiveText.split('\n').filter((line) => line.includes('"type":"session_meta"')).length, 1);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(page.filePath).mode & 0o777, 0o600);
  }
  assert.equal(Math.round(fs.statSync(page.filePath).mtimeMs / 1000), Math.round(fs.statSync(aHead).mtimeMs / 1000));
  // A separate renderer/server process must adopt the persisted effective-file
  // authority instead of rebuilding identical bytes with a new inode/ctime.
  const beforeIndependentReader = fs.statSync(page.filePath);
  const codexModuleUrl = new URL('../lib/engines/codex.ts', import.meta.url).href;
  execFileSync(process.execPath, ['-e', `
    const { createCodexRolloutReader } = await import(${JSON.stringify(codexModuleUrl)});
    const reader = createCodexRolloutReader(${JSON.stringify(sessionsDir)}, 'codex', { effectiveHistoryDir: ${JSON.stringify(effectiveDir)} });
    if (!reader.getSessionPageSource(${JSON.stringify(slug)}, ${JSON.stringify(id(1))})) process.exit(2);
  `], { cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), stdio: 'pipe' });
  const afterIndependentReader = fs.statSync(page.filePath);
  assert.equal(afterIndependentReader.ino, beforeIndependentReader.ino, 'an independent reader must not replace an unchanged effective file');
  assert.equal(afterIndependentReader.ctimeMs, beforeIndependentReader.ctimeMs, 'an independent reader must preserve the effective-file revision');
  assert.equal(reader.getSessionPageSource(slug, id(3))?.readRoot, undefined, 'a base-less segment is read in place');
  // Export writes the whole history, not only the newest segment; a plain head exports itself.
  assert.equal(reader.getSessionExportFilePath(slug, id(1)), page.filePath);
  assert.equal(reader.getSessionFilePath(slug, id(1)), aHead, 'the live file stays the head');
  assert.equal(reader.getSessionExportFilePath(slug, id(3)), reader.getSessionFilePath(slug, id(3)));

  // Growth appends to the same effective file and reaches every reader.
  const inode = fs.statSync(page.filePath).ino;
  fs.appendFileSync(aHead, `${turn('Reply with exactly: FOXTROT', 'FOXTROT', 15).join('\n')}\n`);
  assert.deepEqual(userTexts(read(1).messages), ['Reply with exactly: ALPHA', 'Reply with exactly: DELTA', 'Reply with exactly: FOXTROT']);
  assert.equal(fs.statSync(page.filePath).ino, inode, 'a growing head is appended, not rebuilt');

  // An abandoned turn read through a page is repaired in the head, not the effective file.
  fs.appendFileSync(aHead, `${JSON.stringify({ ordinal: 21, type: 'event_msg', payload: { type: 'task_started', turn_id: 'turn-open' } })}\n`);
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  fs.utimesSync(aHead, old, old);
  const stale = reader.getSessionPageSource(slug, id(1))!;
  const lifecycle = reader.reconcilePageLifecycle({
    sessionId: id(1), filePath: fs.realpathSync(stale.filePath), fileRevision: stale.fileRevision, mtimeMs: stale.mtimeMs,
    persistedActiveTurn: true, openTurnIds: ['turn-open'],
  });
  assert.deepEqual(lifecycle, { status: 'unavailable', persistedActiveTurn: true, retrySource: true });
  assert.ok(fs.readFileSync(aHead, 'utf8').trimEnd().endsWith('"reason":"cortex_recovered_abandoned_turn:rollout_silent"}}'));
  assert.equal(read(1).activeTurn, false);

  // A new revert (newer segment) replaces the head once the listing refreshes.
  reader.invalidate();
  const a3Lines = [meta(id(1), 7, { thread_id: id(1), end_ordinal_exclusive: 7, end_byte_offset: aBaseOffset })];
  const a3 = write(`rollout-2026-10-20T11-30-00-${id(1)}_${seg(10)}.jsonl`, a3Lines);
  reader.invalidate();
  assert.equal(reader.getSessionFilePath('ignored', id(1)), a3);
  assert.deepEqual(userTexts(read(1).messages), ['Reply with exactly: ALPHA']);

  // Delete never reads headers of rollouts that predate the session: a child
  // agent cannot start earlier than its parent, and each old compressed archive
  // would cost two synchronous zstd runs (this froze the server on large histories).
  const olderFile = write(`rollout-2026-09-01T00-00-00-${id(99)}.jsonl`, [meta(id(99), 0)]);
  clearCodexRolloutHeaderFacts();
  const headersRead: string[] = [];
  globalThis.__cortexCodexHeaderReadProbe = (filePath) => { headersRead.push(filePath); };
  try {
    reader.deleteSession('ignored', id(1));
  } finally {
    globalThis.__cortexCodexHeaderReadProbe = undefined;
  }
  assert.equal(headersRead.includes(olderFile), false, 'a rollout older than the deleted session is not inspected');
  assert.equal(headersRead.includes(childFile), true, 'a later rollout is still inspected for ancestry');
  assert.equal(fs.existsSync(olderFile), true, 'an older unrelated session is left alone');
  // Delete removes the rollout, every segment, and the effective file.
  assert.deepEqual(fs.readdirSync(dayDir).filter((name) => name.includes(id(1))), []);
  assert.equal(fs.existsSync(childFile), false, 'deleting the root also deletes its child-agent rollout');
  assert.equal(fs.existsSync(grandchildFile), false, 'deleting the root recursively deletes nested child-agent rollouts');
  assert.equal(fs.existsSync(forkFile), true, 'deleting the root preserves an ordinary user fork');
  assert.ok(!fs.existsSync(path.join(effectiveDir, `rollout-effective-${id(1)}.jsonl`)));
  assert.ok(!fs.existsSync(path.join(effectiveDir, `rollout-effective-${id(1)}.jsonl.state.json`)));
  assert.ok(!fs.existsSync(path.join(effectiveDir, `rollout-effective-${id(1)}.jsonl.lock`)));
  assert.deepEqual(fs.readdirSync(effectiveDir).filter((name) => name.endsWith('.tmp')), []);
  console.log('Codex history segment verification passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
