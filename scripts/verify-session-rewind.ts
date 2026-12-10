import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ENGINE_KINDS, type Engine } from '../lib/engines/types';
import { readCliSession } from '../lib/sessions';
import { createSessionForkMessageCutoff } from '../lib/session-fork/message-cutoff';
import { SESSION_REWIND_IN_PLACE } from '../lib/session-rewind/capabilities';
import { cutClaudeTranscriptBeforeUser } from '../lib/session-rewind/claude-transcript';
import { selectCodexRewindTurn } from '../lib/session-rewind/codex-turns';
import { rewindSession, SessionRewindError } from '../lib/session-rewind/service';
import { tryAcquireSessionTurn } from '../lib/session-turn-gate';
import { createCodexRolloutReader } from '../lib/engines/codex';
import type { ChatMessage } from '../lib/types';

assert.deepEqual(Object.keys(SESSION_REWIND_IN_PLACE).sort(), [...ENGINE_KINDS].sort());
assert.deepEqual(ENGINE_KINDS.filter((kind) => SESSION_REWIND_IN_PLACE[kind]), ['claude', 'codex', 'meta']);

const sessionId = '65846e39-f639-4e89-81f0-1567621adda1';
const rec = (value: Record<string, unknown>) => JSON.stringify({ sessionId, ...value });
const user = (uuid: string, parentUuid: string | null, text: string, minute: number) =>
  rec({ type: 'user', uuid, parentUuid, timestamp: `2026-10-20T03:0${minute}:00.000Z`, message: { role: 'user', content: text } });
const assistant = (uuid: string, parentUuid: string, text: string, minute: number) =>
  rec({ type: 'assistant', uuid, parentUuid, timestamp: `2026-10-20T03:0${minute}:30.000Z`, message: { role: 'assistant', model: 'claude-haiku', stop_reason: 'end_turn', content: [{ type: 'text', text }] } });
const queue = (op: string) => rec({ type: 'queue-operation', operation: op });
const lines = [
  queue('enqueue'), queue('dequeue'), user('u1', null, 'Reply with exactly: ONE', 1),
  rec({ type: 'attachment', uuid: 'a1', parentUuid: 'u1' }), assistant('m1', 'a1', 'ONE', 1), rec({ type: 'last-prompt' }),
  queue('enqueue'), queue('dequeue'), user('u2', 'm1', 'Reply with exactly: TWO', 2), assistant('m2', 'u2', 'TWO', 2),
  rec({ type: 'custom-title', customTitle: 'Renamed' }),
  queue('enqueue'), queue('dequeue'), user('u3', 'm2', 'Reply with exactly: THREE', 3), assistant('m3', 'u3', 'THREE', 3),
];

// Pure cut: drops the selected prompt's queue records, keeps rename metadata.
const cut = cutClaudeTranscriptBeforeUser(lines, 'u2');
assert.ok(cut.ok);
assert.deepEqual(cut.kept, [...lines.slice(0, 6), lines[10]]);
assert.equal(cut.removed.length, lines.length - 7);
assert.deepEqual(cutClaudeTranscriptBeforeUser(lines, 'u1'), { ok: false, reason: 'first_message' });
assert.deepEqual(cutClaudeTranscriptBeforeUser(lines, 'missing'), { ok: false, reason: 'not_found' });
assert.deepEqual(cutClaudeTranscriptBeforeUser([...lines, lines[8]], 'u2'), { ok: false, reason: 'ambiguous' });

// Service end to end against the real Claude transcript reader.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-rewind-'));
const filePath = path.join(root, `${sessionId}.jsonl`);
const backupDir = path.join(root, 'backups');
fs.writeFileSync(filePath, `${lines.join('\n')}\n`, { mode: 0o600 });
const engine = {
  kind: 'claude',
  getSessionFilePath: () => filePath,
  readSession: () => readCliSession(filePath),
} as unknown as Engine;
const messages = () => readCliSession(filePath).messages;
const select = async (text: string) => createSessionForkMessageCutoff(messages().find((message) => message.text === text)!);

const expectError = (run: () => Promise<unknown>, code: string) => assert.rejects(run, (error: unknown) => error instanceof SessionRewindError && error.code === code);
await expectError(() => rewindSession({ provider: 'local', slug: 's', sessionId, selection: {}, engine, backupDir }), 'unsupported');
await expectError(() => rewindSession({ provider: 'claude', slug: 's', sessionId, selection: { version: 1 }, engine, backupDir }), 'invalid');
const first = await select('Reply with exactly: ONE');
await expectError(() => rewindSession({ provider: 'claude', slug: 's', sessionId, selection: first, engine, backupDir }), 'first_message');
await expectError(() => rewindSession({ provider: 'claude', slug: 's', sessionId, selection: { version: 1, messageDigest: 'a'.repeat(64) }, engine, backupDir }), 'conflict');

const second = await select('Reply with exactly: TWO');
// A running Cortex turn holds the session lease; a rewind must not interleave with it.
const running = tryAcquireSessionTurn('claude', sessionId, 'typed:fixture')!;
await expectError(() => rewindSession({ provider: 'claude', slug: 's', sessionId, selection: second, engine, backupDir }), 'busy');
running.release();
const result = await rewindSession({ provider: 'claude', slug: 's', sessionId, selection: second, engine, backupDir });
assert.deepEqual(result, { mode: 'rewound', removedMessageCount: 4 });
assert.deepEqual(messages().map((message) => message.text), ['Reply with exactly: ONE', 'ONE']);
assert.equal(readCliSession(filePath).title, 'Renamed');
assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
const backups = fs.readdirSync(backupDir);
assert.equal(backups.length, 1);
assert.equal(fs.statSync(path.join(backupDir, backups[0])).mode & 0o777, 0o600);
assert.ok(fs.readFileSync(path.join(backupDir, backups[0]), 'utf8').includes('Reply with exactly: THREE'));
assert.deepEqual(fs.readdirSync(root).filter((name) => name.endsWith('.tmp')), []);
// The same selection no longer exists: a stale renderer must fail closed.
await expectError(() => rewindSession({ provider: 'claude', slug: 's', sessionId, selection: second, engine, backupDir }), 'conflict');
assert.ok(tryAcquireSessionTurn('claude', sessionId, 'typed:after')?.release() === undefined, 'a finished rewind releases its lease');
// Now ONE is the session's only message: the rewind restarts as a new draft and
// changes nothing here, so a cancelled draft leaves this session intact.
const only = await select('Reply with exactly: ONE');
const transcriptBefore = fs.readFileSync(filePath, 'utf8');
assert.deepEqual(await rewindSession({ provider: 'claude', slug: 's', sessionId, selection: only, engine, backupDir }), { mode: 'restart' });
assert.equal(fs.readFileSync(filePath, 'utf8'), transcriptBefore, 'a restart must not touch the transcript');

// Codex/Meta: map the selected message to the provider turn it opened.
const msg = (role: 'user' | 'assistant', text: string): ChatMessage => ({ role, text });
const convo = [
  msg('user', 'Reply with exactly: A'), msg('assistant', 'A'),
  msg('user', 'again'), msg('assistant', 'x'),
  msg('user', 'Steer\nnow'), msg('user', 'again'), msg('assistant', 'y'),
];
const turns = [
  { id: 't1', userMessages: ['Reply with exactly: A'] },
  { id: 't2', userMessages: ['again'] },
  { id: 't3', userMessages: ['Steer now', 'again'] },
];
assert.deepEqual(selectCodexRewindTurn(convo, 2, turns), { ok: true, turnId: 't2' });
assert.deepEqual(selectCodexRewindTurn(convo, 4, turns), { ok: true, turnId: 't3' }, 'whitespace differences between views do not matter');
assert.deepEqual(selectCodexRewindTurn(convo, 5, turns), { ok: false, reason: 'not_turn_start' }, 'a steering message cannot be cut alone');
assert.deepEqual(selectCodexRewindTurn(convo, 0, turns), { ok: false, reason: 'first_message' });
assert.deepEqual(selectCodexRewindTurn(convo, 2, turns.slice(0, 2)), { ok: false, reason: 'ambiguous' }, 'differing occurrence counts fail closed');
assert.deepEqual(selectCodexRewindTurn(convo, 2, [turns[0]]), { ok: false, reason: 'not_found' });

// Service path for Codex against the real rollout reader, with the app-server revert injected.
const codexId = '01a1578e-79c7-7503-b56f-0000000000aa';
const sessionsDir = path.join(root, 'codex', 'sessions');
fs.mkdirSync(sessionsDir, { recursive: true });
const codexRow = (type: string, payload: Record<string, unknown>) => JSON.stringify({ type, payload });
const codexTurn = (prompt: string, reply: string) => [
  codexRow('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: prompt }] }),
  codexRow('response_item', { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: reply }] }),
];
const codexFile = path.join(sessionsDir, `rollout-2026-10-20T11-25-18-${codexId}.jsonl`);
fs.writeFileSync(codexFile, `${[codexRow('session_meta', { id: codexId, cwd: root }), ...codexTurn('ONE?', 'ONE'), ...codexTurn('TWO?', 'TWO'), ...codexTurn('THREE?', 'THREE')].join('\n')}\n`);
const codexReader = createCodexRolloutReader(sessionsDir, 'codex', { effectiveHistoryDir: path.join(root, 'effective') });
const codexEngine = { kind: 'codex', getSessionFilePath: codexReader.getSessionFilePath, readSession: codexReader.readSession } as unknown as Engine;
const codexSelect = async (text: string) => createSessionForkMessageCutoff(codexReader.readSession('s', codexId).messages.find((message) => message.text === text)!);
const providerTurns = [{ id: 'turn-1', userMessages: ['ONE?'] }, { id: 'turn-2', userMessages: ['TWO?'] }, { id: 'turn-3', userMessages: ['THREE?'] }];
const reverted: string[] = [];
const revertThread = async (threadId: string, selectTurn: (value: typeof providerTurns) => string) => {
  assert.equal(threadId, codexId);
  reverted.push(selectTurn(providerTurns));
};
const codexResult = await rewindSession({ provider: 'codex', slug: 's', sessionId: codexId, selection: await codexSelect('TWO?'), engine: codexEngine, revertThread });
assert.deepEqual(reverted, ['turn-2']);
assert.deepEqual(codexResult, { mode: 'rewound', removedMessageCount: 4 });
assert.deepEqual(fs.readdirSync(sessionsDir), [path.basename(codexFile)], 'Codex history is never edited by Cortex');
const third = await codexSelect('THREE?');
await expectError(() => rewindSession({ provider: 'meta', slug: 's', sessionId: codexId, selection: third, engine: codexEngine,
  revertThread: async (_id, selectTurn) => { selectTurn([{ id: 'turn-1', userMessages: ['ONE?'] }]); } }), 'conflict');

fs.rmSync(root, { recursive: true, force: true });
console.log('Session rewind verification passed.');
