import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Verifies long-term memory's on-disk behaviour: scope routing, the conflict
 * log, recall bookkeeping, and the guarantee that superseding a belief never
 * removes it from the file.
 *
 * lib/paths.ts resolves STATE_DIR once at import time, so this script points it
 * at a scratch directory BEFORE importing anything that reaches it — hence the
 * dynamic imports below.
 *
 * Run: bun scripts/verify-memory-store.ts
 */

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-memory-verify-'));
process.env.CORTEX_PROJECT_DIR = stateDir;

const { applyCandidates, loadScope, loadVisibleRecords, markRecalled, readConflicts, updateRecord } =
  await import('../lib/memory/store');
const { recallMemory } = await import('../lib/memory/recall');
const { isRecallable } = await import('../lib/memory/score');
const { MEMORY_CONFLICT_LOG_FILE } = await import('../lib/paths');
const type = await import('../lib/memory/types');
type MemoryCandidate = import('../lib/memory/types').MemoryCandidate;
type MemorySource = import('../lib/memory/types').MemorySource;
void type;

const PROJECT = '-Users-me-project';
const OTHER_PROJECT = '-Users-me-other';
const T0 = Date.UTC(2026, 0, 1);

const source: MemorySource = {
  providerKind: 'claude',
  slug: PROJECT,
  sessionId: 'session-1',
  timestamp: T0,
};

function candidate(overrides: Partial<MemoryCandidate> = {}): MemoryCandidate {
  return {
    scope: 'project',
    subject: 'tooling.package-manager',
    kind: 'decision',
    claim: 'Use bun instead of npm in this repo.',
    importance: 0.9,
    confidence: 0.9,
    volatility: 0,
    ...overrides,
  };
}

try {
  // ── Writes land in the right scope file ──────────────────────────────────
  {
    const result = await applyCandidates(
      [candidate(), candidate({ scope: 'global', subject: 'user.language', kind: 'preference', claim: 'Prefers replies in Vietnamese.' })],
      source,
      PROJECT,
      { now: T0 },
    );
    assert.equal(result.written, 2);
    assert.equal(result.conflicts.length, 0);

    assert.equal(loadScope('project', PROJECT).records.length, 1, 'the project claim goes to the project file');
    assert.equal(loadScope('global').records.length, 1, 'the global claim goes to the global file');
    assert.ok(fs.existsSync(path.join(stateDir, 'memory', 'projects', `${PROJECT}.json`)));
  }

  // ── A session sees its own project plus global, never another project ────
  {
    await applyCandidates(
      [candidate({ subject: 'deploy.target', claim: 'This one deploys to Fly.io.' })],
      { ...source, slug: OTHER_PROJECT },
      OTHER_PROJECT,
      { now: T0 },
    );

    const visible = loadVisibleRecords(PROJECT);
    assert.equal(visible.length, 2, 'project + global only');
    assert.equal(visible.some((r) => r.claim.includes('Fly.io')), false, 'another project must not leak in');

    const other = loadVisibleRecords(OTHER_PROJECT);
    assert.ok(other.some((r) => r.claim.includes('Fly.io')));
    assert.ok(other.some((r) => r.claim.includes('Vietnamese')), 'global memory follows every project');
  }

  // ── Superseding keeps the old row and logs the conflict ──────────────────
  {
    const before = loadScope('project', PROJECT).records.length;
    const result = await applyCandidates(
      [candidate({ claim: 'Go back to npm; bun broke the postinstall.' })],
      { ...source, sessionId: 'session-2' },
      PROJECT,
      { now: T0 + 24 * 60 * 60 * 1000 },
    );
    assert.equal(result.conflicts.length, 1);

    const records = loadScope('project', PROJECT).records;
    assert.equal(records.length, before + 1, 'nothing was deleted');
    const superseded = records.find((r) => r.claim.includes('bun instead of npm'))!;
    const winner = records.find((r) => r.claim.includes('Go back to npm'))!;
    assert.equal(superseded.status, 'superseded');
    assert.equal(superseded.supersededBy, winner.id);
    assert.equal(winner.status, 'active');

    assert.ok(fs.existsSync(MEMORY_CONFLICT_LOG_FILE), 'the conflict log must be written');
    const conflicts = readConflicts();
    assert.equal(conflicts[0].previousId, superseded.id);
    assert.equal(conflicts[0].nextId, winner.id);
  }

  // ── Recall injects the winner, not its history, and records the hit ──────
  {
    const result = recallMemory({ projectSlug: PROJECT, query: 'how to install dependencies', now: T0 + 2 * 24 * 60 * 60 * 1000 });
    assert.ok(result.records.length > 0, 'a relevant belief must be recalled');
    assert.equal(result.records.some((r) => r.status === 'superseded'), false, 'superseded beliefs are never injected');
    assert.match(result.block, /^<cortex_memory>/);
    assert.match(result.block, /<\/cortex_memory>$/);

    const ids = result.records.map((r) => r.id);
    await markRecalled(ids, PROJECT, T0 + 2 * 24 * 60 * 60 * 1000);
    const touched = loadVisibleRecords(PROJECT).filter((r) => ids.includes(r.id));
    assert.ok(touched.every((r) => r.recallCount === 1), 'recall must be counted');
    assert.ok(touched.every((r) => r.lastRecalledAt === T0 + 2 * 24 * 60 * 60 * 1000), 'and must reset the decay clock');
  }

  // ── A stale belief is still recalled, but marked UNVERIFIED ──────────────
  {
    await applyCandidates(
      [candidate({ subject: 'dev.server-port', kind: 'fact', claim: 'The dev server runs on port 3100.', volatility: 1 })],
      source,
      PROJECT,
      { now: T0 },
    );
    // 90 days: past the 60-day recheck window, but not yet past the point
    // where the decay curve would retire it outright.
    const far = T0 + 90 * 24 * 60 * 60 * 1000;
    const result = recallMemory({ projectSlug: PROJECT, query: 'dev server port', now: far });
    const stale = result.records.find((r) => r.claim.includes('port 3100'));
    assert.ok(stale, 'a stale belief must still be surfaced rather than dropped');
    assert.ok(isRecallable(stale!, { now: far }));
    assert.match(result.block, /UNVERIFIED since \d{4}-\d{2}-\d{2}/, 'and must carry a visible warning');
  }

  // ── Retiring hides a belief without removing the record ─────────────────
  {
    const target = loadScope('project', PROJECT).records.find((r) => r.claim.includes('port 3100'))!;
    const updated = await updateRecord(target.id, { status: 'retired' }, PROJECT);
    assert.equal(updated?.status, 'retired');

    const still = loadScope('project', PROJECT).records.find((r) => r.id === target.id);
    assert.ok(still, 'retiring must not delete the row');
    assert.equal(
      recallMemory({ projectSlug: PROJECT, query: 'dev server port', now: T0 }).records.some((r) => r.id === target.id),
      false,
      'a retired belief must stop being injected',
    );
  }

  // ── A corrupt store degrades to empty instead of throwing ────────────────
  {
    fs.writeFileSync(path.join(stateDir, 'memory', 'projects', `${PROJECT}.json`), '{ not json');
    assert.deepEqual(loadScope('project', PROJECT).records, []);
    assert.doesNotThrow(() => recallMemory({ projectSlug: PROJECT, query: 'anything' }));
  }

  console.log('verify-memory-store: OK');
} finally {
  fs.rmSync(stateDir, { recursive: true, force: true });
}
