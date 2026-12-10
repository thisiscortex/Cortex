import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  formatReply,
  formatStagedReplies,
  parseReplyPrefix,
  replyDisplayText,
  normalizeReplyQuote,
} from '../lib/selection-reply-format';

for (const quote of [
  'one',
  'first\nsecond',
  'first\n\nthird',
  '🙂'.repeat(900),
  'a'.repeat(1498) + '🙂tail',
  '> nested\n<!-- reply -->',
]) {
  const wire = formatReply(quote, 'explain this');
  assert.deepEqual(parseReplyPrefix(wire), {
    replies: [{ quote: normalizeReplyQuote(quote), comment: 'explain this' }],
    rest: '',
  });
  assert.ok(parseReplyPrefix(wire).replies[0].quote.length <= 1500);
  assert.ok(!/[\uD800-\uDBFF]$/.test(parseReplyPrefix(wire).replies[0].quote.replace(/…$/, '')));
  assert.equal(replyDisplayText(wire).startsWith('<!-- reply'), false);
}
const escaped = formatReply('quoted', 'hello\n<!-- reply -->\n<!-- reply 2 -->\nworld');
assert.match(escaped, /&lt;!-- reply -->/);
assert.match(escaped, /&lt;!-- reply 2 -->/);
assert.equal(parseReplyPrefix(escaped).replies.length, 1);
for (const count of [1, 2, 3, 99]) {
  const list = Array.from({ length: count }, (_, i) => ({
    quote: `quote ${i}\n\nline`,
    comment: `comment ${i}`,
  }));
  assert.deepEqual(parseReplyPrefix(formatStagedReplies(list, 'rest of prompt')), {
    replies: list,
    rest: 'rest of prompt',
  });
}
assert.throws(() =>
  formatStagedReplies(
    Array.from({ length: 100 }, () => ({ quote: 'x', comment: 'y' })),
    '',
  ),
);
for (const malformed of [
  'plain text',
  '<!-- reply -->\nno quote',
  '<!-- reply 2 -->\n> x\n\ny',
  '<!-- reply 0 -->\n> x\n\ny',
])
  assert.deepEqual(parseReplyPrefix(malformed), { replies: [], rest: malformed });

// Reload disposable native transcript records through production readers. No provider calls or user files.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-selection-reply-'));
const previousKimi = process.env.KIMI_SHARE_DIR;
process.env.KIMI_SHARE_DIR = path.join(scratch, 'kimi');
try {
  const { readCliSession } = await import('../lib/sessions');
  const { createCodexRolloutReader } = await import('../lib/engines/codex');
  const { readKimiSession } = await import('../lib/kimi-store');
  const { visibleSessionTitle } = await import('../lib/browser-memory');
  const { selectedReplyQuote } = await import('../components/chat/selection-reply/replyFormat');
  const wire = formatReply('first\n\nsecond 🙂', 'explain this');
  const id = '01a1578e-79c7-7503-b56f-0000000000aa';
  const claude = path.join(scratch, 'claude.jsonl');
  fs.writeFileSync(
    claude,
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      sessionId: id,
      message: { role: 'user', content: wire },
    }) + '\n',
  );
  assert.equal(readCliSession(claude).messages[0].text, wire);
  assert.equal(readCliSession(claude).title, 'explain this');
  assert.equal(readCliSession(claude).messages[0].text, wire, 'Claude reload');
  const codex = path.join(scratch, 'codex');
  fs.mkdirSync(codex);
  fs.writeFileSync(
    path.join(codex, `rollout-2026-10-20T11-25-18-${id}.jsonl`),
    [
      { type: 'session_meta', payload: { id, cwd: scratch } },
      {
        type: 'response_item',
        payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: wire }] },
      },
    ]
      .map((row) => JSON.stringify(row))
      .join('\n') + '\n',
  );
  const reader = createCodexRolloutReader(codex, 'codex', {
    effectiveHistoryDir: path.join(scratch, 'effective'),
  });
  assert.equal(reader.readSession('fixture', id).messages[0].text, wire);
  assert.equal(reader.readSession('fixture', id).title, 'explain this');
  assert.equal(reader.readSession('fixture', id).messages[0].text, wire, 'Codex reload');
  const workspace = createHash('md5').update(scratch).digest('hex');
  const kimiDir = path.join(process.env.KIMI_SHARE_DIR!, 'sessions', workspace, id);
  fs.mkdirSync(kimiDir, { recursive: true });
  fs.writeFileSync(
    path.join(process.env.KIMI_SHARE_DIR!, 'kimi.json'),
    JSON.stringify({ work_dirs: [{ path: scratch }] }),
  );
  fs.writeFileSync(
    path.join(kimiDir, 'context.jsonl'),
    JSON.stringify({ role: 'user', content: wire }) + '\n',
  );
  assert.equal(readKimiSession('fixture', id).messages[0].text, wire);
  assert.equal(readKimiSession('fixture', id).title, 'explain this');
  assert.equal(readKimiSession('fixture', id).messages[0].text, wire, 'Kimi reload');
  assert.equal(visibleSessionTitle(wire), 'explain this');
  assert.ok(!visibleSessionTitle(wire.replace(/\s+/g, ' ')).includes('<!-- reply'));
  assert.equal(
    selectedReplyQuote(
      '--- CORTEX_RUNTIME_MEMORY_START ---\nprivate\n--- CORTEX_RUNTIME_MEMORY_END ---\nhello',
    ),
    'hello',
  );
} finally {
  if (previousKimi === undefined) delete process.env.KIMI_SHARE_DIR;
  else process.env.KIMI_SHARE_DIR = previousKimi;
  fs.rmSync(scratch, { recursive: true, force: true });
}
console.log(
  'Selection reply: wire format, escaping, caps, numbered batches and Claude/Codex/Kimi transcript reloads passed.',
);

const multilineComment = formatReply('quote', 'first paragraph\n\n\nlast paragraph');
const multilineParsed = parseReplyPrefix(multilineComment);
assert.equal(formatStagedReplies(multilineParsed.replies, multilineParsed.rest), multilineComment, 'comment spacing survives a wire round trip');
