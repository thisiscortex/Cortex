import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  readSessionCatalogPage,
  readSessionCatalogProjectHeads,
  readSessionCatalogProjectPage,
  resetSessionCatalogServiceForTest,
  resolveSessionCatalogRows,
  setSessionCatalogProtectionProbeForTest,
  sessionCatalogHomeIdentity,
  SessionCatalogPageError,
} from '../lib/session-catalog/service';
import { SessionCatalogStore } from '../lib/session-catalog/store';
import type { SessionCatalogRow } from '../lib/session-catalog/types';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-catalog-page-'));
const provider = 'codex' as const;
const homeIdentity = sessionCatalogHomeIdentity(provider);

try {
  const rows: SessionCatalogRow[] = Array.from({ length: 10_000 }, (_, index) => ({
    provider,
    homeIdentity,
    slug: `project-${Math.floor(index / 20)}`,
    projectLabel: `Project ${Math.floor(index / 20)}`,
    sessionId: `session-${String(index).padStart(5, '0')}`,
    title: `Session ${index}`,
    updatedAt: 10_000 - index,
  }));
  const persistedRows = [...rows, { ...rows[0], title: 'Stale duplicate row', updatedAt: 0 }];
  new SessionCatalogStore(root).write({
    provider,
    homeIdentity,
    rows: persistedRows,
    coverage: { complete: true, scannedRows: persistedRows.length, source: 'provider-metadata' },
    now: 1,
  });
  resetSessionCatalogServiceForTest();

  const observed: SessionCatalogRow[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page = readSessionCatalogPage({ provider, stateRoot: root, cursor, limit: 100, now: 10 });
    pages += 1;
    observed.push(...page.rows);
    cursor = page.nextCursor;
    assert.equal(page.totalRows, 10_000);
    assert.equal(page.coverage.complete, true);
  } while (cursor);
  assert.equal(pages, 100);
  assert.equal(observed.length, 10_000);
  assert.equal(new Set(observed.map((row) => row.sessionId)).size, 10_000, 'full catalog traversal must not duplicate rows');
  assert.deepEqual(observed.map((row) => row.sessionId), rows.map((row) => row.sessionId), 'full catalog traversal must preserve stable sort order');
  assert.equal(observed[0]?.title, rows[0]?.title, 'legacy duplicate snapshots must retain the newest canonical row');

  const first = readSessionCatalogPage({ provider, stateRoot: root, limit: 50, now: 20 });
  assert(first.nextCursor);
  assert.throws(
    () => readSessionCatalogPage({ provider, stateRoot: root, cursor: `${first.nextCursor}tampered`, now: 21 }),
    (error: unknown) => error instanceof SessionCatalogPageError && error.code === 'invalid_request',
  );
  assert.throws(
    () => readSessionCatalogPage({ provider, stateRoot: root, cursor: first.nextCursor, now: 120_021 }),
    (error: unknown) => error instanceof SessionCatalogPageError && error.code === 'cursor_expired',
  );
  assert.throws(
    () => readSessionCatalogPage({ provider: 'claude', stateRoot: root, cursor: first.nextCursor, now: 22 }),
    (error: unknown) => error instanceof SessionCatalogPageError && error.code === 'invalid_request',
  );

  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-catalog-project-page-'));
  try {
    const projectRows = [
      ...Array.from({ length: 12 }, (_, index): SessionCatalogRow => ({
        provider,
        homeIdentity,
        slug: 'alpha',
        projectLabel: 'Alpha',
        sessionId: `alpha-${String(index).padStart(2, '0')}`,
        title: `Alpha ${index}`,
        updatedAt: index < 2 ? 100 : 100 - index,
      })),
      ...Array.from({ length: 7 }, (_, index): SessionCatalogRow => ({
        provider,
        homeIdentity,
        slug: 'beta',
        projectLabel: 'Beta',
        sessionId: `beta-${String(index).padStart(2, '0')}`,
        title: `Beta ${index}`,
        updatedAt: 80 - index,
      })),
      ...Array.from({ length: 5 }, (_, index): SessionCatalogRow => ({
        provider,
        homeIdentity,
        slug: 'gamma',
        projectLabel: 'Gamma',
        sessionId: `gamma-${String(index).padStart(2, '0')}`,
        title: `Gamma ${index}`,
        updatedAt: 60 - index,
      })),
    ].sort((left, right) => left.sessionId.localeCompare(right.sessionId));
    new SessionCatalogStore(projectRoot).write({
      provider,
      homeIdentity,
      rows: projectRows,
      coverage: { complete: false, scannedRows: projectRows.length, source: 'provider-metadata' },
      now: 2,
    });
    fs.writeFileSync(path.join(projectRoot, 'project-pins.json'), JSON.stringify({
      schemaVersion: 1,
      pins: [
        { provider, slug: 'beta', pinnedAt: 10 },
        { provider, slug: 'gamma', pinnedAt: 20 },
      ],
    }));
    resetSessionCatalogServiceForTest();

    const heads = readSessionCatalogProjectHeads({ provider, stateRoot: projectRoot, now: 100 });
    assert.equal(heads.projectionVersion, 1);
    assert.equal(heads.coverage.complete, false);
    assert.deepEqual(heads.projects.map((project) => project.slug), ['gamma', 'beta', 'alpha']);
    assert.deepEqual(heads.projects.map((project) => project.pinRank), [0, 1, null]);
    assert(heads.projects.every((project) => project.projectWritable), 'non-Antigravity projects are writable');
    const alpha = heads.projects.find((project) => project.slug === 'alpha')!;
    assert.equal(alpha.sessions.length, 5);
    assert.equal(alpha.indexedSessionCount, 12);
    assert.deepEqual(alpha.sessions.slice(0, 2).map((row) => row.sessionId), ['alpha-00', 'alpha-01'], 'equal timestamps use session id order');
    assert(alpha.nextCursor);

    const alphaSecond = readSessionCatalogProjectPage({
      provider,
      slug: 'alpha',
      cursor: alpha.nextCursor,
      stateRoot: projectRoot,
      now: 101,
    });
    assert.equal(alphaSecond.sessions.length, 5);
    assert(alphaSecond.nextCursor);
    const alphaLast = readSessionCatalogProjectPage({
      provider,
      slug: 'alpha',
      cursor: alphaSecond.nextCursor,
      stateRoot: projectRoot,
      now: 102,
    });
    assert.equal(alphaLast.sessions.length, 2);
    assert.equal(alphaLast.nextCursor, null);
    const alphaIds = [...alpha.sessions, ...alphaSecond.sessions, ...alphaLast.sessions].map((row) => row.sessionId);
    assert.equal(alphaIds.length, 12);
    assert.equal(new Set(alphaIds).size, 12, 'project traversal must not duplicate rows');

    assert.throws(
      () => readSessionCatalogProjectPage({ provider, slug: 'beta', cursor: alpha.nextCursor!, stateRoot: projectRoot, now: 103 }),
      (error: unknown) => error instanceof SessionCatalogPageError && error.code === 'invalid_request',
    );
    assert.throws(
      () => readSessionCatalogProjectPage({ provider: 'claude', slug: 'alpha', cursor: alpha.nextCursor!, stateRoot: projectRoot, now: 103 }),
      (error: unknown) => error instanceof SessionCatalogPageError && error.code === 'invalid_request',
    );
    assert.throws(
      () => readSessionCatalogProjectPage({ provider, slug: 'alpha', cursor: `${alpha.nextCursor}tampered`, stateRoot: projectRoot, now: 103 }),
      (error: unknown) => error instanceof SessionCatalogPageError && error.code === 'invalid_request',
    );

    const resolved = resolveSessionCatalogRows({
      provider,
      stateRoot: projectRoot,
      refs: [
        { slug: 'alpha', sessionId: 'alpha-10' },
        { sessionId: 'beta-06' },
        { slug: 'alpha', sessionId: 'alpha-10' },
        { slug: 'alpha', sessionId: 'missing' },
      ],
    });
    assert.deepEqual(resolved.rows.map((row) => row.sessionId), ['alpha-10', 'beta-06']);
    assert.throws(
      () => resolveSessionCatalogRows({ provider, stateRoot: projectRoot, refs: Array.from({ length: 201 }, () => ({ sessionId: 'alpha-00' })) }),
      (error: unknown) => error instanceof SessionCatalogPageError && error.code === 'invalid_request',
    );
    assert.throws(
      () => resolveSessionCatalogRows({ provider, stateRoot: projectRoot, refs: [{ sessionId: 'bad\nidentity' }] }),
      (error: unknown) => error instanceof SessionCatalogPageError && error.code === 'invalid_request',
    );
    const expiryHead = readSessionCatalogProjectHeads({ provider, stateRoot: projectRoot, now: 300 })
      .projects.find((project) => project.slug === 'alpha')!;
    assert.throws(
      () => readSessionCatalogProjectPage({ provider, slug: 'alpha', cursor: expiryHead.nextCursor!, stateRoot: projectRoot, now: 120_301 }),
      (error: unknown) => error instanceof SessionCatalogPageError && error.code === 'cursor_expired',
    );

    resetSessionCatalogServiceForTest();
    const privacyHead = readSessionCatalogProjectHeads({ provider, stateRoot: projectRoot, now: 400 })
      .projects.find((project) => project.slug === 'alpha')!;
    const privacyFlat = readSessionCatalogPage({ provider, stateRoot: projectRoot, limit: 5, now: 400 });
    setSessionCatalogProtectionProbeForTest((_provider, sessionId) => sessionId === 'alpha-06');
    assert.throws(
      () => readSessionCatalogProjectPage({ provider, slug: 'alpha', cursor: privacyHead.nextCursor!, stateRoot: projectRoot, now: 401 }),
      (error: unknown) => error instanceof SessionCatalogPageError && error.code === 'cursor_expired',
      'a project cursor must not return metadata protected after the head was issued',
    );
    assert.throws(
      () => readSessionCatalogPage({ provider, stateRoot: projectRoot, cursor: privacyFlat.nextCursor!, now: 401 }),
      (error: unknown) => error instanceof SessionCatalogPageError && error.code === 'cursor_expired',
      'a flat cursor must not return metadata protected after the first page was issued',
    );
  } finally {
    resetSessionCatalogServiceForTest();
    fs.rmSync(projectRoot, { recursive: true, force: true });
  }

  const resolverRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-catalog-resolver-cap-'));
  try {
    new SessionCatalogStore(resolverRoot).write({
      provider,
      homeIdentity,
      rows: Array.from({ length: 201 }, (_, index): SessionCatalogRow => ({
        provider,
        homeIdentity,
        slug: `resolver-${index}`,
        projectLabel: `Resolver ${index}`,
        sessionId: 'shared-session-id',
        title: `Resolver ${index}`,
        updatedAt: index,
      })),
      coverage: { complete: true, scannedRows: 201, source: 'provider-metadata' },
    });
    resetSessionCatalogServiceForTest();
    assert.throws(
      () => resolveSessionCatalogRows({ provider, stateRoot: resolverRoot, refs: [{ sessionId: 'shared-session-id' }] }),
      (error: unknown) => error instanceof SessionCatalogPageError && error.code === 'invalid_request',
      'one ambiguous reference cannot expand past the 200-row resolver cap',
    );
  } finally {
    resetSessionCatalogServiceForTest();
    fs.rmSync(resolverRoot, { recursive: true, force: true });
  }

  const antigravityRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-catalog-project-writable-'));
  try {
    const antigravityHome = sessionCatalogHomeIdentity('antigravity');
    new SessionCatalogStore(antigravityRoot).write({
      provider: 'antigravity',
      homeIdentity: antigravityHome,
      rows: [
        { provider: 'antigravity', homeIdentity: antigravityHome, slug: 'imported', projectLabel: 'Imported', sessionId: 'import:desktop', title: 'Imported', updatedAt: 2 },
        { provider: 'antigravity', homeIdentity: antigravityHome, slug: 'writable', projectLabel: 'Writable', sessionId: 'cli-session', title: 'Writable', updatedAt: 1 },
      ],
      coverage: { complete: true, scannedRows: 2, source: 'provider-metadata' },
    });
    resetSessionCatalogServiceForTest();
    const writableHeads = readSessionCatalogProjectHeads({ provider: 'antigravity', stateRoot: antigravityRoot });
    assert.equal(writableHeads.projects.find((project) => project.slug === 'imported')?.projectWritable, false);
    assert.equal(writableHeads.projects.find((project) => project.slug === 'writable')?.projectWritable, true);
  } finally {
    resetSessionCatalogServiceForTest();
    fs.rmSync(antigravityRoot, { recursive: true, force: true });
  }
  console.log('Session catalog page verification passed.');
} finally {
  resetSessionCatalogServiceForTest();
  fs.rmSync(root, { recursive: true, force: true });
}
