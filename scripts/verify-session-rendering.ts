import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clearLiveTurnTail,
  liveTurnTailSnapshot,
  moveLiveTurnTail,
  publishLiveTurnTail,
  subscribeLiveTurnTail,
} from '../lib/live-turn-tail';
import type { ChatMessage } from '../lib/types';
import { createReveal } from '../lib/chat-reveal';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function nextMicrotask(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

async function verifyTailStoreIsolation(): Promise<void> {
  const activeKey = 'codex:local:project:active-turn';
  const otherKey = 'codex:local:project:unrelated-turn';
  let activeCommits = 0;
  let unrelatedCommits = 0;
  const unsubscribeActive = subscribeLiveTurnTail(activeKey, () => { activeCommits += 1; });
  const unsubscribeOther = subscribeLiveTurnTail(otherKey, () => { unrelatedCommits += 1; });

  try {
    for (let index = 1; index <= 1_000; index += 1) {
      publishLiveTurnTail(activeKey, [{
        role: 'assistant',
        text: `delta-${index}`,
        timestamp: '2026-09-15T00:00:00.000Z',
      }]);
    }

    assert.equal(activeCommits, 0, 'adjacent deltas must coalesce before the next frame');
    await nextMicrotask();
    assert.equal(activeCommits, 1, 'the active tail must receive one coalesced frame update');
    assert.equal(unrelatedCommits, 0, 'a different conversation must receive no active-tail updates');
    assert.deepEqual(liveTurnTailSnapshot(activeKey).messages, [{
      role: 'assistant',
      text: 'delta-1000',
      timestamp: '2026-09-15T00:00:00.000Z',
    }]);

    clearLiveTurnTail(activeKey);
    assert.equal(activeCommits, 2, 'terminal clear must notify the active tail once');
    assert.equal(liveTurnTailSnapshot(activeKey).messages.length, 0, 'terminal clear must remove the visible tail');

    publishLiveTurnTail(activeKey, [{ role: 'assistant', text: 'late delta' }]);
    clearLiveTurnTail(activeKey);
    await nextMicrotask();
    assert.equal(liveTurnTailSnapshot(activeKey).messages.length, 0, 'terminal clear must cancel a queued stale frame');
  } finally {
    unsubscribeActive();
    unsubscribeOther();
    clearLiveTurnTail(activeKey);
    clearLiveTurnTail(otherKey);
  }
}

async function verifyImmediateReveal(): Promise<void> {
  const visible: string[] = [];
  const reveal = createReveal((text) => { visible.push(text); }, { shouldAnimate: () => false });
  reveal.push('hidden delta');
  await reveal.finish();
  assert.deepEqual(visible, ['hidden delta'], 'hidden/reduced-motion reveal must publish the complete delta without an interval tick');
}

function verifyTailOwnershipMigration(): void {
  const draftKey = 'codex:local:project:draft-tail';
  const canonicalKey = 'codex:local:project:canonical-tail';
  let draftCommits = 0;
  let canonicalCommits = 0;
  const unsubscribeDraft = subscribeLiveTurnTail(draftKey, () => { draftCommits += 1; });
  const unsubscribeCanonical = subscribeLiveTurnTail(canonicalKey, () => { canonicalCommits += 1; });
  try {
    publishLiveTurnTail(draftKey, [{ role: 'assistant', text: 'draft tail' }]);
    moveLiveTurnTail(draftKey, canonicalKey);
    assert.equal(liveTurnTailSnapshot(draftKey).messages.length, 0, 'adoption must clear the draft tail');
    assert.deepEqual(liveTurnTailSnapshot(canonicalKey).messages, [{ role: 'assistant', text: 'draft tail' }]);
    assert.equal(draftCommits, 1, 'migration notifies the old tail so it can disappear');
    assert.equal(canonicalCommits, 1, 'migration notifies the canonical tail once');
  } finally {
    unsubscribeDraft();
    unsubscribeCanonical();
    clearLiveTurnTail(draftKey);
    clearLiveTurnTail(canonicalKey);
  }
}

function verifyRendererWritesOnlyAtTerminal(): void {
  const source = fs.readFileSync(path.join(ROOT, 'components/SessionsApp.tsx'), 'utf8');
  const renderer = fs.readFileSync(path.join(ROOT, 'components/session-workspace/hooks/useLocalTurnRenderer.ts'), 'utf8');
  assert.match(source, /const createLocalTurnRenderer = useLocalTurnRenderer\(/);

  assert.match(renderer, /publishLiveTurnTail\(startKey, built\)/);
  assert.match(renderer, /clearLiveTurnTail\(startKey\)/);
  assert.equal(
    renderer.match(/\bsetChat\(/g)?.length,
    1,
    'the renderer may write canonical chat state only from its terminal commit',
  );

  const shell = fs.readFileSync(path.join(ROOT, 'components/chat/ChatShell.tsx'), 'utf8');
  assert.match(shell, /<ActiveTurnTail[\s\S]*conversationKey=\{conversationKey \?\? null\}/);

  assert.match(source, /const workerPagedUrl = workerSessionPageUrl\(base\.url\)/);
  assert.match(source, /const workerProjection = workerPageLegacyProjection\(data\)/);
  assert.match(source, /const shouldPoll = !workerPagedUrl && \(externalPoll \|\| !!pagedUrl \|\| base\.reload === true\)/);
  assert.match(source, /<WorkerTranscriptChatBridge[\s\S]*onSnapshot=\{applyWorkerTranscriptSnapshot\}/);
  assert.match(source, /const workerUrl = page\.workerCursor \? workerSessionPageCursorUrl\(page\.baseUrl, page\.workerCursor\) : null/);
  assert.match(source, /workerLoadEarlierRef\.current = \{ owner, load: value\.loadEarlier \}/);
}

await verifyTailStoreIsolation();
await verifyImmediateReveal();
verifyTailOwnershipMigration();
verifyRendererWritesOnlyAtTerminal();
console.log('Session rendering verification passed.');
