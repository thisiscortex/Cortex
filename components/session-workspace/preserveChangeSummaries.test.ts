import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ChatMessage, MessageChangeSummary } from '@/lib/types';
import { preserveTurnChangeSummaries } from './preserveChangeSummaries';
import { hydrateTurnChanges } from '../git-review/hydrateTurnChanges';
import type { TurnBaseline } from '../git-review/types';

const summary = (baselineId = 'baseline-one'): MessageChangeSummary => ({
  baselineId,
  scope: 'turn',
  turnId: 'turn-one',
  createdAt: '2026-10-27T00:00:00.000Z',
  repoRoot: '/repo',
  branch: 'main',
  head: 'abc123',
  summary: { files: 1, additions: 2, deletions: 1 },
  files: [{ path: 'src/example.ts', status: 'M', additions: 2, deletions: 1 }],
});

const baseline = (
  baselineId: string,
  promptExcerpt: string,
  createdAt: string,
  files = 1,
  state: 'done' | 'stopped' | 'error' = 'done',
): TurnBaseline => ({
  baselineId,
  promptExcerpt,
  createdAt,
  finalizedAt: createdAt,
  repoRoot: '/repo',
  branch: 'main',
  head: 'abc123',
  state,
  turnId: `turn-${baselineId}`,
  summary: { files, additions: files, deletions: 0 },
  files: files ? [{ path: `${baselineId}.ts`, status: 'M', additions: files, deletions: 0 }] : [],
});

describe('hydrateTurnChanges', () => {
  test('keeps changed cards on their owning turns and skips a zero-change turn', () => {
    const messages: ChatMessage[] = [
      { role: 'user', text: 'change A', timestamp: '2026-10-27T10:00:01.000Z' },
      { role: 'assistant', text: 'A done', timestamp: '2026-10-27T10:00:02.000Z' },
      { role: 'user', text: 'inspect only', timestamp: '2026-10-27T10:01:01.000Z' },
      { role: 'assistant', text: 'nothing changed', timestamp: '2026-10-27T10:01:02.000Z' },
      { role: 'user', text: 'change C', timestamp: '2026-10-27T10:02:01.000Z' },
      { role: 'assistant', text: 'C done', timestamp: '2026-10-27T10:02:02.000Z' },
    ];
    const hydrated = hydrateTurnChanges(messages, [
      baseline('a', 'change A', '2026-10-27T10:00:00.000Z'),
      baseline('b', 'inspect only', '2026-10-27T10:01:00.000Z', 0),
      baseline('c', 'change C', '2026-10-27T10:02:00.000Z', 1, 'stopped'),
    ]);
    assert.equal(hydrated[1].changeSummary?.baselineId, 'a');
    assert.equal(hydrated[3].changeSummary, undefined);
    assert.equal(hydrated[5].changeSummary?.baselineId, 'c');
    assert.equal(hydrated[5].changeSummary?.state, 'stopped');
    assert.equal(messages[1].changeSummary, undefined, 'hydration mutated canonical transcript rows');
  });

  test('uses timestamp windows to disambiguate repeated prompts', () => {
    const messages: ChatMessage[] = [
      { role: 'user', text: 'same prompt', timestamp: '2026-10-27T10:00:01.000Z' },
      { role: 'assistant', text: 'first', timestamp: '2026-10-27T10:00:02.000Z' },
      { role: 'user', text: 'same prompt', timestamp: '2026-10-27T10:05:01.000Z' },
      { role: 'assistant', text: 'second', timestamp: '2026-10-27T10:05:02.000Z' },
    ];
    const hydrated = hydrateTurnChanges(messages, [
      baseline('first', 'same prompt', '2026-10-27T10:00:00.000Z'),
      baseline('second', 'same prompt', '2026-10-27T10:05:00.000Z'),
    ]);
    assert.equal(hydrated[1].changeSummary?.baselineId, 'first');
    assert.equal(hydrated[3].changeSummary?.baselineId, 'second');
  });

  test('keeps a live summary and never duplicates its durable baseline', () => {
    const live = summary('live');
    const messages: ChatMessage[] = [
      { role: 'user', text: 'change it', timestamp: '2026-10-27T10:00:01.000Z' },
      { role: 'assistant', text: 'done', timestamp: '2026-10-27T10:00:02.000Z', changeSummary: live },
    ];
    const hydrated = hydrateTurnChanges(messages, [
      { ...baseline('live', 'change it', '2026-10-27T10:00:00.000Z'), turnId: 'turn-one' },
    ]);
    assert.equal(hydrated[1].changeSummary, live);
    assert.equal(hydrated.filter((message) => message.changeSummary?.baselineId === 'live').length, 1);
  });

  test('omits an ambiguous anchor instead of attaching it to the wrong turn', () => {
    const messages: ChatMessage[] = [
      { role: 'user', text: 'same prompt' },
      { role: 'assistant', text: 'first' },
      { role: 'user', text: 'same prompt' },
      { role: 'assistant', text: 'second' },
    ];
    const hydrated = hydrateTurnChanges(messages, [baseline('ambiguous', 'same prompt', 'invalid')]);
    assert.equal(hydrated.some((message) => message.changeSummary), false);
  });
});

describe('preserveTurnChangeSummaries', () => {
  test('reattaches a live summary after canonical transcript replacement', () => {
    const previous: ChatMessage[] = [
      { role: 'user', text: 'change it', timestamp: 'local-user' },
      { role: 'assistant', text: '', thinking: 'work', timestamp: 'local-thinking' },
      { role: 'assistant', text: 'done', timestamp: 'local-assistant', changeSummary: summary() },
    ];
    const incoming: ChatMessage[] = [
      { role: 'user', text: 'change it', timestamp: 'provider-user' },
      { role: 'assistant', text: '', toolUses: [{ name: 'edit', input: {} }], timestamp: 'provider-tool' },
      { role: 'assistant', text: 'done', timestamp: 'provider-assistant' },
    ];
    const next = preserveTurnChangeSummaries(incoming, previous);
    assert.equal(next[2].changeSummary?.baselineId, 'baseline-one');
    assert.equal(incoming[2].changeSummary, undefined);
  });

  test('never moves an old summary onto a newer user turn', () => {
    const previous: ChatMessage[] = [
      { role: 'user', text: 'first' },
      { role: 'assistant', text: 'first done', changeSummary: summary() },
      { role: 'user', text: 'second' },
      { role: 'assistant', text: 'second done' },
    ];
    const incoming = previous.map((message) => ({ ...message, changeSummary: undefined }));
    const next = preserveTurnChangeSummaries(incoming, previous);
    assert.equal(next[3].changeSummary, undefined);
  });

  test('preserves an older summary through exact transcript item identity', () => {
    const previous: ChatMessage[] = [
      { role: 'assistant', text: 'old', transcriptItemId: 'assistant:old', changeSummary: summary() },
      { role: 'user', text: 'new' },
      { role: 'assistant', text: 'new done' },
    ];
    const incoming: ChatMessage[] = [
      { role: 'assistant', text: 'normalized old', transcriptItemId: 'assistant:old' },
      { role: 'user', text: 'new' },
      { role: 'assistant', text: 'new done' },
    ];
    const next = preserveTurnChangeSummaries(incoming, previous);
    assert.equal(next[0].changeSummary?.baselineId, 'baseline-one');
    assert.equal(next[2].changeSummary, undefined);
  });

  test('does not use latest-turn fallback without a server turn id', () => {
    const legacy = { ...summary(), turnId: undefined };
    const previous: ChatMessage[] = [
      { role: 'user', text: 'change it' },
      { role: 'assistant', text: 'live', changeSummary: legacy },
    ];
    const incoming: ChatMessage[] = [
      { role: 'user', text: 'change it' },
      { role: 'assistant', text: 'canonical' },
    ];
    assert.equal(preserveTurnChangeSummaries(incoming, previous)[1].changeSummary, undefined);
  });
});
