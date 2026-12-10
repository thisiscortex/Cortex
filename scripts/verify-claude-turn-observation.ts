import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { observeClaudeTurn } from '../lib/session-transcripts/claude-observation';
import { readCliSession } from '../lib/sessions';

const user = (content: unknown, extra: Record<string, unknown> = {}) => ({ type: 'user', message: { role: 'user', content }, ...extra });
const answer = { type: 'assistant', message: { model: 'claude-fixture', stop_reason: 'end_turn', content: [{ type: 'text', text: 'done' }] } };
const replay = (rows: unknown[]) => rows.reduce<boolean>((active, row) => observeClaudeTurn(active, row), false);

// The rows a finished `/compact` appends, as CLI 2.1.295 writes them.
const manualCompact = (args = '') => [
  { type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'manual', preTokens: 1000 } },
  user('This session is being continued from a previous conversation.', { isCompactSummary: true }),
  user('<local-command-caveat>The command below was run locally.</local-command-caveat>', { isMeta: true }),
  user(`<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args>${args}</command-args>`),
  user('<local-command-stdout>\u001b[2mCompacted \u001b[22m</local-command-stdout>'),
  { type: 'attachment', attachment: { type: 'skill_listing' } },
];

assert.equal(replay([user('hello'), answer, ...manualCompact()]), false, 'a finished manual compact leaves the session idle');
assert.equal(replay([user('hello'), answer, { type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'manual' } }, user('<command-message>compact</command-message>\n<command-name>/compact</command-name>')]), false, 'older CLIs write the message tag first');
assert.equal(replay([user('hello'), answer, ...manualCompact('keep the plan')]), false, 'with a focus too');
assert.equal(replay([user('hello'), ...manualCompact()]), false, 'a manual compact also settles an unfinished earlier turn');
assert.equal(replay([user('hello'), answer, ...manualCompact(), user('next prompt')]), true, 'a real prompt after it opens a turn');
assert.equal(replay([user('hello'), answer, ...manualCompact(), user('next prompt'), answer]), false);

// Another client's running turn must keep blocking sends.
const autoCompact = [
  { type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto', preTokens: 1000 } },
  user('This session is being continued from a previous conversation.', { isCompactSummary: true }),
];
assert.equal(replay([user('hello'), ...autoCompact]), true, 'an automatic compaction mid-turn keeps the turn open');
assert.equal(replay([user('hello'), answer, ...autoCompact]), false, 'and opens nothing when no turn was running');
assert.equal(replay([user('hello')]), true, 'an ordinary prompt opens a turn');
assert.equal(replay([user('<command-name>/review</command-name>')]), true, 'a command the model answers opens a turn');
assert.equal(replay([user('hello'), user('<local-command-stdout>output</local-command-stdout>')]), true, 'local command output does not end a running turn');
assert.equal(replay([user('please run /compact for me')]), true, 'a prompt that mentions the command is a prompt');
assert.equal(replay([user('[Request interrupted by user]')]), false);

// The same through the reader the send route uses, on a fresh transcript.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-claude-turn-observation-'));
try {
  const write = (name: string, rows: unknown[]) => {
    const file = path.join(root, `${name}.jsonl`);
    const stamped = rows.map((row, index) => ({ uuid: `${name}-${index}`, timestamp: new Date(Date.now() - 1000 + index).toISOString(), ...(row as object) }));
    fs.writeFileSync(file, `${stamped.map((row) => JSON.stringify(row)).join('\n')}\n`);
    return file;
  };
  assert.equal(readCliSession(write('compacted', [user('hello'), answer, ...manualCompact()])).activeTurn, false, 'a compacted session can receive a send');
  const compacted = readCliSession(write('shown', [user('hello'), answer, ...manualCompact(), user('next'), answer]));
  assert.deepEqual(compacted.messages.map((message) => `${message.role}:${message.text}`), ['user:hello', 'assistant:done', 'user:next', 'assistant:done'], 'a compaction shows no summary or output row');
  const failedCompact = readCliSession(write('failed-compact', [user('hello'), answer, user('<command-name>/compact</command-name>'), user('<local-command-stderr>Error: not enough messages</local-command-stderr>')]));
  assert.equal(failedCompact.messages.at(-1)?.text, 'Error: not enough messages', 'a failed compaction is shown');
  assert.equal(failedCompact.messages.at(-1)?.role, 'assistant');
  const localCommand = readCliSession(write('local-command', [user('hello'), answer, user('<command-name>/cost</command-name>'), user('<local-command-stdout>\u001b[2mTotal: $1\u001b[22m</local-command-stdout>')]));
  assert.deepEqual(localCommand.messages.slice(-2).map((message) => `${message.role}:${message.text}`), ['user:/cost', 'assistant:Total: $1'], 'other command output reads as plain output');
  const interrupted = readCliSession(write('interrupted', [user('hello'), answer, user('[Request interrupted by user]'), user('[Request interrupted by user for tool use]'), user('next')]));
  assert.deepEqual(interrupted.messages.filter((message) => message.role === 'user').map((message) => message.text), ['hello', 'next'], 'an interrupt marker is not shown as a message');
  assert.equal(readCliSession(write('running', [user('hello'), answer, user('still running elsewhere')])).activeTurn, true, 'a running external turn still blocks');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log('Claude turn observation verification passed.');
