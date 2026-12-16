import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ENGINE_KINDS, type Engine, type EngineKind } from '../lib/engines/types';
import type { ChatMessage } from '../lib/types';
import { readSessionForkSnapshot } from '../lib/session-fork/snapshot';
import { prepareSessionForkRequest, SessionForkServiceError } from '../lib/session-fork/service';
import { createSessionForkMessageCutoff } from '../lib/session-fork/message-cutoff';
import { resolveSessionForkMessageCount } from '../lib/session-fork/resolve-message-cutoff';
import { readSessionForkLineage } from '../lib/session-fork/inherited';
import { withSessionForkDisplayMetadata } from '../lib/session-fork/display-metadata';
import { readSessionForkContextPage } from '../lib/session-fork/context';
import { createSessionForkBoundary } from '../lib/session-fork/boundary';
import { writeSessionForkSnapshot } from '../lib/session-fork/snapshot';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-fork-service-'));
const forksRoot = path.join(root, 'forks');
const cwd = path.join(root, 'project');
const transcript = path.join(root, 'source.jsonl');
fs.mkdirSync(cwd, { recursive: true });
fs.writeFileSync(transcript, '{"fixture":true}\n');
const parentDigest = () => createHash('sha256').update(fs.readFileSync(transcript)).digest('hex');
const initialParentDigest = parentDigest();
const messages = Array.from({ length: 240 }, (_, index) => (
  index % 2 === 0
    ? { role: 'user' as const, text: `user-${index}` }
    : { role: 'assistant' as const, text: `assistant-${index}`, phase: 'final_answer' }
));

function engine(
  kind: EngineKind,
  activeTurn = false,
  sourceFile = transcript,
  conversationMessages: ChatMessage[] = messages,
): Engine {
  return {
    kind,
    listProjects: () => [],
    readSession: () => ({ title: 'source', messages: conversationMessages, activeTurn }),
    runTurn: async () => ({ sessionId: 'unused', slug: 'unused', reply: '' }),
    getProjectDirectory: () => cwd,
    getSessionFilePath: () => sourceFile,
  };
}

try {
  const matrix = new Set<string>();
  let ordinal = 0;
  for (const sourceProvider of ENGINE_KINDS) {
    for (const targetProvider of ENGINE_KINDS) {
      ordinal += 1;
      const prepared = prepareSessionForkRequest({
        sourceProvider,
        sourceSlug: `source-${sourceProvider}`,
        sourceSessionId: `session-${sourceProvider}`,
        targetProvider,
        clientRequestId: `fixture-request-${String(ordinal).padStart(3, '0')}`,
        forkId: `fork_fixture_${String(ordinal).padStart(3, '0')}`,
        root: forksRoot,
        engine: engine(sourceProvider),
        providerHomeKey: `home-${sourceProvider}`,
        cwd,
      });
      assert.equal(prepared.state, 'ready_draft');
      assert.equal(prepared.targetProvider, targetProvider);
      assert.equal(prepared.messageCount, messages.length);
      assert.equal(readSessionForkSnapshot({ forkId: prepared.forkId, root: forksRoot }).messages.length, messages.length);
      matrix.add(`${sourceProvider}->${targetProvider}`);
    }
  }
  assert.equal(matrix.size, 49, 'portable prepare matrix must cover all seven source × seven target pairs');
  assert.equal(parentDigest(), initialParentDigest, 'portable preparation must not mutate the parent transcript');
  const cutoff = await createSessionForkMessageCutoff(messages[39]);
  for (const targetProvider of ['claude', 'codex'] as const) {
    const selected = prepareSessionForkRequest({
      sourceProvider: 'claude', sourceSlug: 'source-claude', sourceSessionId: 'selected-parent', targetProvider,
      clientRequestId: `fixture-selected-${targetProvider}`, root: forksRoot, engine: engine('claude'), providerHomeKey: 'home-claude', cwd, cutoff,
    });
    const snapshot = readSessionForkSnapshot({ forkId: selected.forkId, root: forksRoot });
    assert.deepEqual(snapshot.messages.map(message => message.text), messages.slice(0, 40).map(message => message.text), 'selected fork must exclude every later turn');
    assert.equal(selected.boundary.recordEndByte, undefined, 'selected logical boundary must not claim the full-file byte end');
  }
  assert.equal(parentDigest(), initialParentDigest, 'selected fork changed the parent');
  const selectedInput = { sourceProvider: 'claude' as const, sourceSlug: 'source-claude', sourceSessionId: 'selected-parent', targetProvider: 'codex' as const, clientRequestId: 'fixture-selected-invalid', root: forksRoot, engine: engine('claude'), providerHomeKey: 'home-claude', cwd };
  assert.throws(() => prepareSessionForkRequest({ ...selectedInput, cutoff: { version: 1, messageDigest: 'bad' } }), (error: unknown) => error instanceof SessionForkServiceError && error.code === 'invalid_request');
  assert.throws(() => prepareSessionForkRequest({ ...selectedInput, cutoff, engine: engine('claude', false, transcript, messages.filter((_, index) => index !== 39)) }), (error: unknown) => error instanceof SessionForkServiceError && error.code === 'conflict');
  assert.throws(() => prepareSessionForkRequest({ ...selectedInput, cutoff, engine: engine('claude', false, transcript, [...messages, messages[39]]) }), (error: unknown) => error instanceof SessionForkServiceError && error.code === 'conflict');
  const grouped: ChatMessage[] = [{ role: 'user', text: 'q' }, { role: 'assistant', text: 'progress' }, { role: 'assistant', text: 'answer' }, { role: 'user', text: 'later q' }];
  assert.equal(resolveSessionForkMessageCount(grouped, await createSessionForkMessageCutoff(grouped[1])), 3, 'the selected completed turn must not be cut mid-assistant work');

  const retry = prepareSessionForkRequest({
    sourceProvider: 'claude',
    sourceSlug: 'source-claude',
    sourceSessionId: 'session-claude',
    targetProvider: 'claude',
    clientRequestId: 'fixture-request-001',
    forkId: 'fork_different_candidate',
    root: forksRoot,
    engine: engine('claude'),
    providerHomeKey: 'home-claude',
    cwd,
  });
  assert.equal(retry.forkId, 'fork_fixture_001', 'same request id/body must reuse its original durable fork id');
  assert.throws(
    () => prepareSessionForkRequest({
      sourceProvider: 'claude', sourceSlug: 'source-claude', sourceSessionId: 'session-claude', targetProvider: 'grok',
      clientRequestId: 'fixture-request-001', forkId: 'fork_conflict_candidate', root: forksRoot, engine: engine('claude'), providerHomeKey: 'home-claude', cwd,
    }),
    /different request/,
  );
  assert.throws(
    () => prepareSessionForkRequest({
      sourceProvider: 'codex', sourceSlug: 'source-codex', sourceSessionId: 'session-codex', targetProvider: 'claude',
      clientRequestId: 'fixture-active-001', forkId: 'fork_active_001', root: forksRoot, engine: engine('codex', true), providerHomeKey: 'home-codex', cwd,
    }),
    (error: unknown) => error instanceof SessionForkServiceError && error.code === 'source_active',
  );

  const missingTranscript = path.join(root, 'missing-source.jsonl');
  assert.throws(
    () => prepareSessionForkRequest({
      sourceProvider: 'claude', sourceSlug: 'source-claude', sourceSessionId: 'missing-source', targetProvider: 'codex',
      clientRequestId: 'fixture-missing-source', forkId: 'fork_missing_source', root: forksRoot,
      engine: engine('claude', false, missingTranscript), providerHomeKey: 'home-claude', cwd,
    }),
    (error: unknown) => error instanceof SessionForkServiceError && error.code === 'source_unavailable',
  );
  assert.equal(fs.existsSync(path.join(forksRoot, 'fork_missing_source')), false);

  const directorySource = path.join(root, 'directory-source');
  fs.mkdirSync(directorySource);
  assert.throws(
    () => prepareSessionForkRequest({
      sourceProvider: 'claude', sourceSlug: 'source-claude', sourceSessionId: 'directory-source', targetProvider: 'codex',
      clientRequestId: 'fixture-directory-source', forkId: 'fork_directory_source', root: forksRoot,
      engine: engine('claude', false, directorySource), providerHomeKey: 'home-claude', cwd,
    }),
    (error: unknown) => error instanceof SessionForkServiceError && error.code === 'source_unavailable',
  );

  const symlinkSource = path.join(root, 'symlink-source.jsonl');
  fs.symlinkSync(transcript, symlinkSource);
  assert.throws(
    () => prepareSessionForkRequest({
      sourceProvider: 'claude', sourceSlug: 'source-claude', sourceSessionId: 'symlink-source', targetProvider: 'codex',
      clientRequestId: 'fixture-symlink-source', forkId: 'fork_symlink_source', root: forksRoot,
      engine: engine('claude', false, symlinkSource), providerHomeKey: 'home-claude', cwd,
    }),
    (error: unknown) => error instanceof SessionForkServiceError && error.code === 'source_unavailable',
  );

  const raceTranscript = path.join(root, 'race-source.jsonl');
  fs.writeFileSync(raceTranscript, '{"before":true}\n');
  const raceEngine = {
    ...engine('claude', false, raceTranscript),
    readSession: () => {
      fs.appendFileSync(raceTranscript, '{"provider_append":true}\n');
      return { title: 'raced source', messages };
    },
  } satisfies Engine;
  assert.throws(
    () => prepareSessionForkRequest({
      sourceProvider: 'claude', sourceSlug: 'source-claude', sourceSessionId: 'raced-source', targetProvider: 'codex',
      clientRequestId: 'fixture-raced-source', forkId: 'fork_raced_source', root: forksRoot,
      engine: raceEngine, providerHomeKey: 'home-claude', cwd,
    }),
    (error: unknown) => error instanceof SessionForkServiceError && error.code === 'source_changed',
  );
  assert.equal(fs.existsSync(path.join(forksRoot, 'fork_raced_source')), false, 'a source race must not publish a fork');
  assert.equal(parentDigest(), initialParentDigest, 'negative source checks must not mutate the canonical parent');

  const childTranscript = path.join(root, 'child.jsonl');
  fs.writeFileSync(childTranscript, '{"child":true}\n');
  const inheritedOnce = [...readSessionForkSnapshot({ forkId: 'fork_fixture_001', root: forksRoot }).messages];
  const childMessages: ChatMessage[] = [
    ...inheritedOnce,
    { role: 'user' as const, text: 'child branch request' },
    { role: 'assistant' as const, text: 'child branch answer' },
  ];
  const secondGeneration = prepareSessionForkRequest({
    sourceProvider: 'claude',
    sourceSlug: 'child-slug',
    sourceSessionId: 'child-session-id',
    targetProvider: 'codex',
    clientRequestId: 'fixture-fork-of-fork-001',
    forkId: 'fork_of_fork_001',
    root: forksRoot,
    engine: engine('claude', false, childTranscript, childMessages),
    providerHomeKey: 'home-claude',
    cwd,
  });
  const secondArchive = readSessionForkSnapshot({ forkId: secondGeneration.forkId, root: forksRoot });
  assert.equal(secondArchive.manifest.boundary.source.sessionId, 'child-session-id');
  assert.equal(secondArchive.messages.length, messages.length + 2, 'fork-of-fork must include the inherited prefix exactly once');
  assert.deepEqual(secondArchive.messages.slice(0, messages.length), inheritedOnce);

  // A real fork's transcript holds only its own turns; its inherited prefix lives in the fork archive.
  fs.writeFileSync(path.join(forksRoot, 'fork_fixture_001', 'target.json'), JSON.stringify({
    version: 1, dispatchId: '00000000-0000-4000-8000-000000000001', requestDigest: 'a'.repeat(64), provider: 'claude', cwd,
    target: { provider: 'claude', sessionId: 'adopted-child', slug: 'child-slug', cwd },
  }));
  const ownMessages: ChatMessage[] = [
    { role: 'user', text: 'own request' },
    { role: 'assistant', text: 'own answer' },
  ];
  const grandchild = prepareSessionForkRequest({
    sourceProvider: 'claude', sourceSlug: 'child-slug', sourceSessionId: 'adopted-child', targetProvider: 'codex',
    clientRequestId: 'fixture-fork-of-fork-002', forkId: 'fork_of_fork_002', root: forksRoot,
    engine: engine('claude', false, childTranscript, ownMessages), providerHomeKey: 'home-claude', cwd,
  });
  const expectedLineage = [...inheritedOnce, ...ownMessages];
  assert.deepEqual(readSessionForkSnapshot({ forkId: grandchild.forkId, root: forksRoot }).messages, expectedLineage,
    'fork-of-fork must store the grandparent history ahead of the parent turns');
  assert.deepEqual(readSessionForkLineage({ forkId: grandchild.forkId, root: forksRoot }).messages, expectedLineage,
    'a flat fork-of-fork archive must not receive its ancestors twice');

  // Archives published before flattening hold only the parent's own turns.
  writeSessionForkSnapshot({
    forkId: 'fork_of_fork_legacy', messages: ownMessages, cwd, root: forksRoot,
    boundary: createSessionForkBoundary({
      source: { provider: 'claude', providerHomeKey: 'home-claude', sessionId: 'adopted-child', slug: 'child-slug' },
      sourceRevision: 'legacy', messages: ownMessages, completedMessageCount: ownMessages.length, activeTurn: false,
    }),
  });
  const repaired = readSessionForkLineage({ forkId: 'fork_of_fork_legacy', root: forksRoot });
  assert.deepEqual(repaired.messages, expectedLineage, 'a legacy fork-of-fork archive must read back with its grandparent history');
  assert.equal(repaired.manifest.messageCount, expectedLineage.length);
  const page = readSessionForkContextPage({ forkId: 'fork_of_fork_legacy', root: forksRoot, direction: 'backward', limit: 3 });
  assert.deepEqual(page.messages, expectedLineage.slice(-3), 'history paging must cover the repaired lineage');
  assert.equal(page.end, expectedLineage.length);

  // Dates and models are kept beside the archive, so inherited rows render like the parent's.
  const datedMessages: ChatMessage[] = [
    { role: 'user', text: 'dated request', timestamp: '2026-01-02T03:04:05.000Z' },
    { role: 'assistant', text: 'dated answer', timestamp: '2026-01-02T03:04:06.000Z', model: 'fixture-model' },
  ];
  const dated = prepareSessionForkRequest({
    sourceProvider: 'claude', sourceSlug: 'dated-slug', sourceSessionId: 'dated-source', targetProvider: 'codex',
    clientRequestId: 'fixture-fork-dated-001', forkId: 'fork_dated_001', root: forksRoot,
    engine: engine('claude', false, childTranscript, datedMessages), providerHomeKey: 'home-claude', cwd,
  });
  const datedArchive = readSessionForkSnapshot({ forkId: dated.forkId, root: forksRoot }).messages;
  assert.deepEqual(datedArchive, [{ role: 'user', text: 'dated request' }, { role: 'assistant', text: 'dated answer' }],
    'display metadata must not leak into the portable archive');
  assert.deepEqual(withSessionForkDisplayMetadata({ forkId: dated.forkId, root: forksRoot, start: 0, messages: datedArchive }), datedMessages);
  assert.deepEqual(withSessionForkDisplayMetadata({ forkId: dated.forkId, root: forksRoot, start: 1, messages: datedArchive.slice(1) }), datedMessages.slice(1),
    'display metadata must follow the page offset');

  fs.writeFileSync(path.join(forksRoot, dated.forkId, 'target.json'), JSON.stringify({
    version: 1, dispatchId: '00000000-0000-4000-8000-000000000002', requestDigest: 'b'.repeat(64), provider: 'claude', cwd,
    target: { provider: 'claude', sessionId: 'dated-child', slug: 'dated-child-slug', cwd },
  }));
  const datedOwn: ChatMessage[] = [{ role: 'user', text: 'later request', timestamp: '2026-01-05T03:04:05.000Z' }];
  const datedGrandchild = prepareSessionForkRequest({
    sourceProvider: 'claude', sourceSlug: 'dated-child-slug', sourceSessionId: 'dated-child', targetProvider: 'codex',
    clientRequestId: 'fixture-fork-dated-002', forkId: 'fork_dated_002', root: forksRoot,
    engine: engine('claude', false, childTranscript, datedOwn), providerHomeKey: 'home-claude', cwd,
  });
  const grandchildArchive = readSessionForkSnapshot({ forkId: datedGrandchild.forkId, root: forksRoot }).messages;
  assert.deepEqual(withSessionForkDisplayMetadata({ forkId: datedGrandchild.forkId, root: forksRoot, start: 0, messages: grandchildArchive }), [...datedMessages, ...datedOwn],
    'a fork-of-fork must keep the grandparent dates');

  // An old archive whose parent can no longer be read still loads, just without dates.
  fs.unlinkSync(path.join(forksRoot, dated.forkId, 'message-display.json'));
  assert.deepEqual(withSessionForkDisplayMetadata({ forkId: dated.forkId, root: forksRoot, start: 0, messages: datedArchive }), datedArchive);
  assert.equal(fs.existsSync(path.join(forksRoot, dated.forkId, 'message-display.json')), false,
    'an unresolved lookup must not be persisted');

  fs.unlinkSync(transcript);
  assert.equal(readSessionForkSnapshot({ forkId: 'fork_fixture_001', root: forksRoot }).messages.length, messages.length, 'published child history must survive parent deletion');
  console.log('Session fork service verification passed (49/49 portable prepare pairs).');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
