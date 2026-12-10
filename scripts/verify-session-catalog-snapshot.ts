import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionCatalogStore } from '../lib/session-catalog/store';
import { SESSION_CATALOG_SHARD_ROWS, type SessionCatalogRow } from '../lib/session-catalog/types';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-catalog-snapshot-'));
const provider = 'codex' as const;
const homeIdentity = 'sch1_fixture_home';

function rows(count: number, prefix: string): SessionCatalogRow[] {
  return Array.from({ length: count }, (_, index) => ({
    provider,
    homeIdentity,
    slug: `project-${Math.floor(index / 25)}`,
    projectLabel: `Project ${Math.floor(index / 25)}`,
    sessionId: `${prefix}-${String(index).padStart(6, '0')}`,
    title: `Session ${prefix} ${index}`,
    updatedAt: count - index,
  }));
}

function generationDir(generation: string): string {
  const roots = fs.readdirSync(path.join(root, '.cortex-run', 'session-index'));
  assert.equal(roots.length, 1);
  return path.join(root, '.cortex-run', 'session-index', roots[0], generation);
}

try {
  const store = new SessionCatalogStore(root);
  const first = store.write({
    provider,
    homeIdentity,
    rows: rows(600, 'first'),
    coverage: { complete: true, scannedRows: 600, source: 'provider-metadata' },
    now: 1,
  });
  assert.equal(store.read(provider, homeIdentity)?.rows.length, 600);
  assert.equal(fs.readdirSync(generationDir(first.generation)).filter((file) => file.startsWith('shard-')).length, 2);

  assert.throws(() => store.write({
    provider,
    homeIdentity,
    rows: rows(700, 'interrupted'),
    coverage: { complete: true, scannedRows: 700, source: 'provider-metadata' },
    now: 2,
    beforePublish: () => { throw new Error('simulated interrupted publish'); },
  }), /simulated interrupted publish/);
  assert.equal(store.read(provider, homeIdentity)?.generation, first.generation, 'an unpublished generation must not replace the prior snapshot');

  const secondRows = rows(10_001, 'second');
  const second = store.write({
    provider,
    homeIdentity,
    rows: secondRows,
    coverage: { complete: true, scannedRows: secondRows.length, source: 'provider-metadata' },
    now: 3,
  });
  const loadedSecond = store.read(provider, homeIdentity);
  assert.equal(loadedSecond?.rows.length, 10_001);
  assert.equal(loadedSecond?.rows[10_000]?.sessionId, 'second-010000');
  assert.equal(
    fs.readdirSync(generationDir(second.generation)).filter((file) => file.startsWith('shard-')).length,
    Math.ceil(10_001 / SESSION_CATALOG_SHARD_ROWS),
  );
  const shardFiles = fs.readdirSync(generationDir(second.generation)).filter((file) => file.startsWith('shard-'));
  for (const shard of shardFiles) {
    const parsed = JSON.parse(fs.readFileSync(path.join(generationDir(second.generation), shard), 'utf8')) as unknown[];
    assert(parsed.length <= SESSION_CATALOG_SHARD_ROWS);
  }

  fs.writeFileSync(path.join(generationDir(second.generation), 'shard-00000.json'), 'corrupt\n');
  const recovered = store.read(provider, homeIdentity);
  assert.equal(recovered?.generation, first.generation, 'a corrupt current generation must fall back to the previous complete generation');
  assert.equal(recovered?.rows.length, 600);
  assert.equal(store.read(provider, 'sch1_wrong_home'), null, 'catalog snapshots must stay home-scoped');

  const third = store.write({
    provider,
    homeIdentity,
    rows: rows(750, 'third'),
    coverage: { complete: true, scannedRows: 750, source: 'provider-metadata' },
    now: 4,
  });
  assert.equal(store.read(provider, homeIdentity)?.generation, third.generation);
  const generationRoot = path.dirname(generationDir(third.generation));
  const retained = fs.readdirSync(generationRoot).filter((entry) => entry.startsWith('g-'));
  assert.deepEqual(new Set(retained), new Set([third.generation, first.generation]), 'only current and previous valid generations remain');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(generationRoot).mode & 0o077, 0, 'catalog scope must be owner-only');
    assert.equal(fs.statSync(path.join(generationDir(third.generation), 'manifest.json')).mode & 0o077, 0, 'catalog manifests must be owner-only');
  }
  console.log('Session catalog snapshot verification passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
