import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EntityNode, GraphEdge, IndexedDoc } from '../../lib/knowledge-graph/types';

const index = process.argv.indexOf('--docs');
const docCount = index >= 0 ? Number(process.argv[index + 1]) : 1_600;
if (!Number.isSafeInteger(docCount) || docCount < 2) throw new Error('Invalid --docs.');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-chat-lock-graph-bench-'));
process.env.CORTEX_PROJECT_DIR = root;

try {
  const { removeSessionContributions } = await import('../../lib/knowledge-graph');
  const { writeGraphToVault } = await import('../../lib/knowledge-graph/vault');
  const sharedId = 'technology:shared';
  const docs: Record<string, IndexedDoc> = {};
  const nodes: Record<string, EntityNode> = {
    [sharedId]: { id: sharedId, type: 'technology', name: 'Shared', aliases: [], mentions: docCount, docIds: [] },
  };
  const edges: GraphEdge[] = [];
  const counts = new Map<string, Map<string, number>>();
  for (let row = 0; row < docCount; row += 1) {
    const docId = `conversation:codex:bench/session-${row}`;
    const entityId = `feature:fixture-${row}`;
    docs[docId] = { id: docId, kind: 'conversation', title: `Fixture ${row}`, snippet: `fixture ${row}` };
    nodes[sharedId].docIds.push(docId);
    nodes[entityId] = { id: entityId, type: 'feature', name: `Fixture ${row}`, aliases: [], mentions: 1, docIds: [docId] };
    edges.push({ from: entityId, to: sharedId, rel: 'co-occurs', weight: 1 });
    counts.set(docId, new Map([[sharedId, 1], [entityId, 1]]));
  }
  writeGraphToVault({
    version: 1, builtAt: Date.now(), docs, nodes, edges,
    stats: { docs: docCount, docsByKind: { conversation: docCount }, entities: docCount + 1, entitiesByType: { technology: 1, feature: docCount }, edges: docCount },
  }, undefined, counts);
  const started = performance.now();
  const result = await removeSessionContributions([{ providerKind: 'codex', slug: 'bench', sessionId: 'session-0' }]);
  const durationMs = performance.now() - started;
  assert.deepEqual(result, { removed: true, removedDocs: 1 });
  console.log(JSON.stringify({ schemaVersion: 1, docCount, noteCount: docCount * 2 + 1, durationMs }));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
