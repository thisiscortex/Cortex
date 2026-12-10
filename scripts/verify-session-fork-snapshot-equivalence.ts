import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatMessage } from '../lib/types';
import type { SessionForkOmissionSummary } from '../lib/session-fork/types';
import { createSessionForkBoundary } from '../lib/session-fork/boundary';
import { projectSessionForkMessages, sessionForkOmissionSummary } from '../lib/session-fork/history';
import { writeSessionForkSnapshot, readSessionForkSnapshot } from '../lib/session-fork/snapshot';

/**
 * The snapshot writer used to project, serialize and hash the completed prefix
 * twice, and the omission summary walked the transcript seven times. This
 * verifier keeps the previous computations as oracles and proves the published
 * manifest and archive are unchanged, byte for byte.
 */
function previousOmissionSummary(messages: readonly ChatMessage[]): SessionForkOmissionSummary {
  return Object.freeze({
    version: 1,
    policy: 'visible_text_only',
    imageAssets: messages.reduce((total, message) => total + (message.images?.length || 0), 0),
    toolUses: messages.reduce((total, message) => total + (message.toolUses?.length || 0), 0),
    reasoningMessages: messages.filter((message) => typeof message.thinking === 'string' && message.thinking.length > 0).length,
    usageMessages: messages.filter((message) => message.usage !== undefined).length,
    schedules: messages.filter((message) => message.schedule !== undefined).length,
    changeSummaries: messages.filter((message) => message.changeSummary !== undefined).length,
    presentationMetadataMessages: messages.filter((message) => (
      message.model !== undefined
      || message.phase !== undefined
      || message.timestamp !== undefined
      || message.clientMessageId !== undefined
      || message.steering !== undefined
      || message.voice !== undefined
      || message.voiceOrder !== undefined
    )).length,
  }) as SessionForkOmissionSummary;
}

function previousArchive(messages: readonly ChatMessage[]): Buffer {
  return Buffer.from(JSON.stringify(projectSessionForkMessages(messages)), 'utf8');
}

const message = (over: Partial<ChatMessage>): ChatMessage => ({ role: 'user', text: 'hello', ...over } as ChatMessage);

const corpora: { readonly name: string; readonly messages: readonly ChatMessage[] }[] = [
  { name: 'single user row', messages: [message({})] },
  {
    name: 'mixed omitted fields',
    messages: [
      message({ role: 'user', text: 'first', timestamp: 1 as unknown as ChatMessage['timestamp'] }),
      message({ role: 'assistant', text: 'second', thinking: 'reasoning', model: 'gpt' }),
      message({ role: 'assistant', text: 'third', toolUses: [{ name: 't', input: { a: 1 } }] as ChatMessage['toolUses'] }),
      message({ role: 'user', text: 'fourth', images: [{ url: 'data:image/png;base64,AA' }] as ChatMessage['images'] }),
      message({ role: 'assistant', text: 'fifth', usage: { input: 1 } as unknown as ChatMessage['usage'] }),
    ],
  },
  {
    name: 'unicode and memory markers',
    messages: [
      message({ role: 'user', text: 'français accentué \u{1f600} et emoji' }),
      message({ role: 'assistant', text: 'trailing --- CORTEX_RUNTIME_MEMORY_END --- marker' }),
      message({ role: 'user', text: '日本語テキスト' }),
    ],
  },
];

let checks = 0;
for (const corpus of corpora) {
  assert.deepEqual(sessionForkOmissionSummary(corpus.messages), previousOmissionSummary(corpus.messages),
    `omission summary changed for: ${corpus.name}`);
  checks += 1;

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-fork-equiv-'));
  try {
    const boundary = createSessionForkBoundary({
      source: { provider: 'codex', providerHomeKey: 'equiv', sessionId: 'equiv-session', slug: 'equiv-slug' },
      sourceRevision: 'rev-1',
      messages: corpus.messages,
      completedMessageCount: corpus.messages.length,
      activeTurn: false,
    });
    const now = new Date('2026-01-01T00:00:00.000Z');
    const manifest = writeSessionForkSnapshot({
      forkId: 'forkequiv0001', boundary, messages: corpus.messages, cwd: '/tmp/equiv', root, now,
    });

    const expectedArchive = previousArchive(corpus.messages);
    const publishedArchive = fs.readFileSync(path.join(root, 'forkequiv0001', 'messages.json'));
    assert.ok(publishedArchive.equals(expectedArchive), `published archive bytes changed for: ${corpus.name}`);
    assert.equal(manifest.messagesDigest, createHash('sha256').update(expectedArchive).digest('hex'),
      `archive digest changed for: ${corpus.name}`);
    assert.equal(manifest.messageCount, projectSessionForkMessages(corpus.messages).length,
      `message count changed for: ${corpus.name}`);
    assert.equal(manifest.messagesDigest, boundary.prefixDigest,
      'the archive digest and the boundary prefix digest are the same value by construction');

    // The published snapshot must still read back and re-verify.
    const readBack = readSessionForkSnapshot({ forkId: 'forkequiv0001', root });
    assert.equal(readBack.manifest.messagesDigest, manifest.messagesDigest);
    assert.equal(readBack.messages.length, manifest.messageCount);
    checks += 5;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// Fork at a message publishes a prefix, not the whole session. The boundary is
// minted over `completedMessageCount` rows while the snapshot receives the
// slice, so cover partial cutoffs explicitly.
{
  const messages = Array.from({ length: 24 }, (_, index) => message({
    role: index % 2 === 0 ? 'user' : 'assistant',
    text: `row ${index}`,
    ...(index % 3 === 0 ? { thinking: `reasoning ${index}` } : {}),
    ...(index % 4 === 0 ? { model: 'gpt' } : {}),
  }));
  for (const completedMessageCount of [1, 2, 7, 12, 23, messages.length]) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-fork-equiv-cut-'));
    try {
      const prefix = messages.slice(0, completedMessageCount);
      const boundary = createSessionForkBoundary({
        source: { provider: 'codex', providerHomeKey: 'equiv', sessionId: 'equiv-session', slug: 'equiv-slug' },
        sourceRevision: 'rev-1',
        messages,
        completedMessageCount,
        activeTurn: false,
      });
      const manifest = writeSessionForkSnapshot({
        forkId: `forkequivcut${String(completedMessageCount).padStart(3, '0')}`,
        boundary,
        messages: prefix,
        root,
        now: new Date('2026-01-01T00:00:00.000Z'),
      });
      const expectedArchive = previousArchive(prefix);
      const publishedArchive = fs.readFileSync(path.join(root, manifest.forkId, 'messages.json'));
      assert.ok(publishedArchive.equals(expectedArchive),
        `published archive bytes changed for cutoff ${completedMessageCount}`);
      assert.equal(manifest.messagesDigest, createHash('sha256').update(expectedArchive).digest('hex'),
        `archive digest changed for cutoff ${completedMessageCount}`);
      assert.equal(manifest.messageCount, completedMessageCount,
        `archived message count is the cutoff prefix length, not the session length`);
      assert.equal(manifest.messagesDigest, boundary.prefixDigest,
        `a cutoff boundary digest must also equal its archive digest`);
      assert.deepEqual(manifest.omissions, previousOmissionSummary(prefix),
        `omission summary changed for cutoff ${completedMessageCount}`);
      // The rows after the cutoff must not appear in the published archive.
      const published = JSON.parse(publishedArchive.toString('utf8')) as { readonly text: string }[];
      assert.equal(published.length, completedMessageCount);
      assert.ok(!published.some((row) => row.text === `row ${completedMessageCount}`),
        'a row after the cutoff must not reach the archive');
      assert.equal(readSessionForkSnapshot({ forkId: manifest.forkId, root }).messages.length, completedMessageCount);
      checks += 7;
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
}

// A boundary that no longer matches its messages must still be rejected.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-fork-equiv-stale-'));
  try {
    const messages = [message({ text: 'original' })];
    const boundary = createSessionForkBoundary({
      source: { provider: 'codex', providerHomeKey: 'equiv', sessionId: 'equiv-session', slug: 'equiv-slug' },
      sourceRevision: 'rev-1', messages, completedMessageCount: 1, activeTurn: false,
    });
    assert.throws(
      () => writeSessionForkSnapshot({ forkId: 'forkequiv0002', boundary, messages: [message({ text: 'changed' })], root }),
      (error: unknown) => (error as { code?: string }).code === 'stale_boundary',
      'a changed prefix must still fail the boundary check',
    );
    checks += 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

console.log(`Session fork snapshot equivalence verified across ${checks} checks.`);
