import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-kg-remove-'));
process.env.CORTEX_PROJECT_DIR = stateDir;

const { diffContributionPairs, entityId } = await import('../lib/knowledge-graph/builder');
const { removeSessionContributions } = await import('../lib/knowledge-graph');
const { withGraphLock } = await import('../lib/knowledge-graph/lock');
const { parseVault, readDocContributionStatus, writeGraphToVault } = await import('../lib/knowledge-graph/vault');

try {
const shared = entityId('technology', 'Shared');
const targetOnly = entityId('concept', 'Target only');
const unrelatedOnly = entityId('technology', 'Unrelated only');
const targetDoc = 'conversation:codex:project/demo/session-1';
const targetTurn = 'conversation-turn:codex:project/demo/session-1#2';
const unrelatedDoc = 'conversation:codex:project/demo/session-2';

function seed() {
  writeGraphToVault({
    version: 1,
    builtAt: 1,
    docs: {
      [targetDoc]: { id: targetDoc, kind: 'conversation', title: 'Target', snippet: 'private target' },
      [targetTurn]: { id: targetTurn, kind: 'conversation', title: 'Target turn', snippet: 'private turn' },
      [unrelatedDoc]: { id: unrelatedDoc, kind: 'conversation', title: 'Unrelated', snippet: 'public other' },
    },
    nodes: {
      [shared]: { id: shared, type: 'technology', name: 'Shared', aliases: [], mentions: 5, docIds: [targetDoc, targetTurn, unrelatedDoc] },
      [targetOnly]: { id: targetOnly, type: 'concept', name: 'Target only', aliases: [], mentions: 4, docIds: [targetDoc, targetTurn] },
      [unrelatedOnly]: { id: unrelatedOnly, type: 'technology', name: 'Unrelated only', aliases: [], mentions: 2, docIds: [unrelatedDoc] },
    },
    edges: [
      { from: shared, to: targetOnly, rel: 'co-occurs', weight: 2 },
      { from: shared, to: unrelatedOnly, rel: 'co-occurs', weight: 1 },
    ],
    stats: { docs: 3, docsByKind: { conversation: 3 }, entities: 3, entitiesByType: { technology: 2, concept: 1 }, edges: 2 },
  }, undefined, new Map([
    [targetDoc, new Map([[shared, 2], [targetOnly, 3]])],
    [targetTurn, new Map([[shared, 1], [targetOnly, 1]])],
    [unrelatedDoc, new Map([[shared, 2], [unrelatedOnly, 2]])],
  ]));
}

function markdownFiles(): string[] {
  const root = path.join(stateDir, 'obsidian', 'Knowledge Graph');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const filePath = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(filePath);
      else if (entry.name.endsWith('.md')) files.push(filePath);
    }
  };
  walk(root);
  return files.sort();
}

function snapshot(): Map<string, string> {
  return new Map(markdownFiles().map((filePath) => [filePath, fs.readFileSync(filePath, 'utf8')]));
}

function fileWithId(id: string): string {
  const filePath = markdownFiles().find((candidate) => fs.readFileSync(candidate, 'utf8').includes(`\nid: ${id}\n`));
  assert.ok(filePath, `missing note ${id}`);
  return filePath;
}

const target = [{ providerKind: 'codex' as const, slug: 'project/demo', sessionId: 'session-1' }];

assert.deepEqual(diffContributionPairs([shared, targetOnly], [shared, targetOnly]), []);
assert.deepEqual(diffContributionPairs([shared, targetOnly], [shared]), [{ ids: [shared, targetOnly].sort(), delta: -1 }]);

seed();
assert.equal(readDocContributionStatus(targetDoc, 'conversation'), 'attributed');
const sharedEntity = fileWithId(shared);
fs.appendFileSync(sharedEntity, '\n## Notes\nkeep unrelated user text\n');
const cachedBefore = parseVault();
assert.ok(cachedBefore.docs[targetDoc]);
const unrelatedSource = fileWithId(unrelatedDoc);
const unrelatedEntity = fileWithId(unrelatedOnly);
const unrelatedSourceBytes = fs.readFileSync(unrelatedSource);
const unrelatedEntityBytes = fs.readFileSync(unrelatedEntity);

let releaseLock!: () => void;
const gate = new Promise<void>((resolve) => { releaseLock = resolve; });
const held = withGraphLock(async () => gate);
let settled = false;
const queuedRemoval = removeSessionContributions(target).finally(() => { settled = true; });
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(settled, false, 'removal must queue behind graph lock');
releaseLock();
await held;
assert.deepEqual(await queuedRemoval, { removed: true, removedDocs: 2 });

const after = parseVault();
assert.equal(after.docs[targetDoc], undefined);
assert.equal(after.docs[targetTurn], undefined);
assert.ok(after.docs[unrelatedDoc]);
assert.equal(after.nodes[targetOnly], undefined);
assert.equal(after.nodes[shared].mentions, 2);
assert.deepEqual(after.nodes[shared].docIds, [unrelatedDoc]);
assert.match(fs.readFileSync(sharedEntity, 'utf8'), /## Notes\nkeep unrelated user text\n/);
assert.deepEqual(fs.readFileSync(unrelatedSource), unrelatedSourceBytes);
assert.deepEqual(fs.readFileSync(unrelatedEntity), unrelatedEntityBytes);
assert.equal(after.edges.some((edge) => edge.from === shared && edge.to === unrelatedOnly), true);
assert.equal(after.edges.some((edge) => edge.from === shared && edge.to === targetOnly), false);

seed();
const corruptSource = fileWithId(targetDoc);
fs.writeFileSync(corruptSource, fs.readFileSync(corruptSource, 'utf8').replace(`- ${shared} = 2`, '- malformed-ledger'));
assert.equal(readDocContributionStatus(targetDoc, 'conversation'), 'unattributed');
const beforeFailure = snapshot();
assert.deepEqual(await removeSessionContributions(target), {
  removed: false,
  removedDocs: 0,
  reason: 'ownership-unproven',
});
assert.deepEqual(snapshot(), beforeFailure, 'unproven ownership must not mutate vault');

seed();
const staleSource = fileWithId(targetDoc);
const sharedBasename = path.basename(fileWithId(shared), '.md');
fs.writeFileSync(staleSource, fs.readFileSync(staleSource, 'utf8')
  .replace(`- [[${sharedBasename}]]\n`, '')
  .replace(`- ${shared} = 2\n`, ''));
const beforeStaleBacklink = snapshot();
assert.deepEqual(await removeSessionContributions(target), {
  removed: false,
  removedDocs: 0,
  reason: 'ownership-unproven',
});
assert.deepEqual(snapshot(), beforeStaleBacklink, 'stale target backlinks must force a no-mutation fallback');

seed();
const inflatedEntity = fileWithId(shared);
fs.writeFileSync(inflatedEntity, fs.readFileSync(inflatedEntity, 'utf8').replace('mentions: 5', 'mentions: 6'));
const beforeInflatedMentions = snapshot();
assert.deepEqual(await removeSessionContributions(target), {
  removed: false,
  removedDocs: 0,
  reason: 'ownership-unproven',
});
assert.deepEqual(snapshot(), beforeInflatedMentions, 'unattributed legacy mention counts must force a no-mutation fallback');

seed();
const sharedPairEntity = fileWithId(shared);
const targetOnlyEntity = fileWithId(targetOnly);
const targetOnlyBasename = path.basename(targetOnlyEntity, '.md');
fs.writeFileSync(sharedPairEntity, fs.readFileSync(sharedPairEntity, 'utf8').replace(`- [[${targetOnlyBasename}]] (2)`, `- [[${targetOnlyBasename}]] (3)`));
fs.writeFileSync(targetOnlyEntity, fs.readFileSync(targetOnlyEntity, 'utf8').replace(`- [[${sharedBasename}]] (2)`, `- [[${sharedBasename}]] (3)`));
const beforeInflatedPairs = snapshot();
assert.deepEqual(await removeSessionContributions(target), {
  removed: false,
  removedDocs: 0,
  reason: 'ownership-unproven',
});
assert.deepEqual(snapshot(), beforeInflatedPairs, 'unattributed legacy pair weights must force a no-mutation fallback');

seed();
const orphanEntity = path.join(stateDir, 'obsidian', 'Knowledge Graph', 'Entities', 'feature', 'orphan-secret.md');
fs.mkdirSync(path.dirname(orphanEntity), { recursive: true });
fs.writeFileSync(orphanEntity, '---\nkg: entity\nid: feature:orphan-secret\ntype: feature\nname: Orphan secret\nmentions: 1\n---\n\nprivate orphan summary\n');
const beforeOrphan = snapshot();
assert.deepEqual(await removeSessionContributions(target), {
  removed: false,
  removedDocs: 0,
  reason: 'ownership-unproven',
});
assert.deepEqual(snapshot(), beforeOrphan, 'orphan entity plaintext must force a no-mutation fallback');

seed();
const malformedEntity = path.join(stateDir, 'obsidian', 'Knowledge Graph', 'Entities', 'feature', 'malformed.md');
fs.mkdirSync(path.dirname(malformedEntity), { recursive: true });
fs.writeFileSync(malformedEntity, 'unattributed entity note\n');
const beforeMalformedEntity = snapshot();
assert.deepEqual(await removeSessionContributions(target), {
  removed: false,
  removedDocs: 0,
  reason: 'ownership-unproven',
});
assert.deepEqual(snapshot(), beforeMalformedEntity, 'malformed entity notes must force a no-mutation fallback');

seed();
const malformed = path.join(stateDir, 'obsidian', 'Knowledge Graph', 'Sources', 'conversation', 'malformed.md');
fs.writeFileSync(malformed, 'unattributed source note\n');
const beforeMalformed = snapshot();
assert.deepEqual(await removeSessionContributions(target), {
  removed: false,
  removedDocs: 0,
  reason: 'ownership-unproven',
});
assert.deepEqual(snapshot(), beforeMalformed, 'unattributed source notes must force a no-mutation fallback');

console.log('knowledge graph targeted session removal verification passed');
} finally {
  fs.rmSync(stateDir, { recursive: true, force: true });
}
