import assert from 'node:assert/strict';
import { findSessionMatches } from '../lib/session-match-search';
import {
  findRevealIndex,
  makeRevealNeedle,
  makeRevealNeedleAwayFromQuery,
  revealTargetMatches,
} from '../lib/message-reveal';
import type { ChatMessage } from '../lib/types';

const msg = (role: ChatMessage['role'], text: string): ChatMessage => ({ role, text });

// A match is found again after markdown, escapes and whitespace differ.
{
  const long = `Intro. ${'filler '.repeat(60)}| Install watch face from Store | ✅ | **Import** file \`.hwt\` | ${'tail '.repeat(40)}`;
  const messages = [msg('user', 'hello'), msg('assistant', long), msg('user', 'later')];
  const { matches } = findSessionMatches(messages, 'watch face');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].index, 1);
  const rendered = [{ role: 'assistant' as const, text: long.replace(/\*\*/g, '').replace(/\|/g, ' ') }];
  assert.equal(findRevealIndex(rendered, matches[0].reveal), 0);
}

// Duplicate texts are told apart by how many come after them, which a paged
// transcript (a loaded suffix) preserves.
{
  const full = [msg('user', 'alive ?'), msg('assistant', 'yes'), msg('user', 'alive ?'), msg('assistant', 'yes'), msg('user', 'alive ?')];
  const { matches } = findSessionMatches(full, 'alive');
  assert.deepEqual(matches.map((m) => m.reveal.fromEnd), [2, 1, 0]);
  const suffix = full.slice(2);
  assert.equal(findRevealIndex(suffix, matches[1].reveal), 0); // second "alive ?" → first of the suffix
  assert.equal(findRevealIndex(suffix, matches[2].reveal), 2);
  assert.equal(findRevealIndex(suffix, matches[0].reveal), -1); // not loaded yet
}

// Short excerpts keep their whole text; long ones drop the ragged edges.
assert.equal(makeRevealNeedle('…alive ?'), 'alive');
// A glued hit ('HuaSideload') must not end up in the needle.
assert.ok(!makeRevealNeedleAwayFromQuery('…the HuaSideload project. In addition, even on Android, Huawei also requires an account', 'Sideload').includes('huasideload'));
assert.ok(makeRevealNeedle(`…${'abcdefghij '.repeat(20)}…`).length <= 64);
assert.equal(findRevealIndex([msg('user', 'x')], { needle: '', fromEnd: 0 }), -1);

// A request only reaches the conversation it names.
assert.ok(revealTargetMatches({ kind: 'web', source: 'chatgpt', id: 'c1' }, { kind: 'web', source: 'chatgpt', id: 'c1' }));
assert.ok(!revealTargetMatches({ kind: 'web', source: 'chatgpt', id: 'c1' }, { kind: 'web', source: 'claude', id: 'c1' }));
assert.ok(revealTargetMatches({ kind: 'local', provider: 'codex', sessionId: 's9' }, { kind: 'local', conversationKey: 'codex:local:-Users-me-proj:s9' }));
assert.ok(!revealTargetMatches({ kind: 'local', provider: 'codex', sessionId: 's9' }, { kind: 'local', conversationKey: 'claude:local:-Users-me-proj:s9' }));
assert.ok(!revealTargetMatches({ kind: 'local', provider: 'codex', sessionId: 's9' }, { kind: 'web', source: 'chatgpt', id: 's9' }));

console.log('message reveal verified');
