import assert from 'node:assert/strict';
import type { Project } from '../lib/types';
import { orderProjectsWithPinnedFirst } from '../components/session-workspace/LocalPanel';
import type { ProjectPagingState } from '../components/session-workspace/hooks/useSessionCatalog';
import {
  catalogListsPendingRow,
  isUnidentifiedPendingSession,
  mergePendingSessionRows,
  pendingGeneratedTitle,
  sessionTitlePending,
  type PendingSessionRow,
  type SidebarSession,
} from '../components/session-workspace/pendingSessionRows';

const row = (patch: Partial<PendingSessionRow>): PendingSessionRow => ({
  draftKey: 'draft:claude:local:1',
  provider: 'claude',
  title: 'Compass history',
  startedAt: 1_000,
  slug: null,
  cwd: null,
  sessionId: null,
  settledAt: null,
  titlePending: false,
  generatedTitle: null,
  ...patch,
});
const catalog: Project[] = [
  { slug: '-old', label: 'old', sessions: [{ sessionId: 'a', title: 'A', mtime: 900 }] },
  { slug: '-work', label: 'work', sessions: [{ sessionId: 'b', title: 'B', mtime: 800 }] },
];

// Just sent: no project yet, so the row is listed above every group.
let merged = mergePendingSessionRows(catalog, [row({})], 'claude');
assert.equal(merged.projects, catalog, 'an unlocated row leaves the catalog untouched');
assert.equal(merged.unlocated.length, 1);
assert.equal(isUnidentifiedPendingSession(merged.unlocated[0]), true);

// Located in an existing project: first row of that project, project moved first.
merged = mergePendingSessionRows(catalog, [row({ slug: '-work', cwd: '/w/work' })], 'claude');
assert.deepEqual(merged.projects!.map((project) => project.slug), ['-work', '-old']);
assert.equal(merged.projects![0].sessions.length, 2);
assert.equal(isUnidentifiedPendingSession(merged.projects![0].sessions[0]), true);
assert.equal(merged.unlocated.length, 0);

// A brand-new project is created with a catalog-like label.
merged = mergePendingSessionRows(catalog, [row({ slug: '-Users-me-new-app', cwd: '/Users/me/new-app' })], 'claude');
assert.equal(merged.projects![0].label, 'new/app');

// Identified: the row carries the durable id and stays owned by its draft.
merged = mergePendingSessionRows(catalog, [row({ slug: '-work', sessionId: 'c' })], 'claude');
const identified = merged.projects![0].sessions[0] as { sessionId: string; pendingDraftKey?: string };
assert.equal(identified.sessionId, 'c');
assert.equal(identified.pendingDraftKey, 'draft:claude:local:1');

// Once the catalog lists it, the row is annotated rather than duplicated and
// retains first-turn priority even if its catalog mtime is older.
const listed: Project[] = [
  { slug: '-old', label: 'old', sessions: [{ sessionId: 'a', title: 'A', mtime: 1_200 }] },
  { slug: '-work', label: 'work', sessions: [{ sessionId: 'b', title: 'B', mtime: 1_100 }, { sessionId: 'c', title: 'C', mtime: 700 }] },
];
const pending = row({ slug: '-work', sessionId: 'c' });
merged = mergePendingSessionRows(listed, [pending], 'claude');
assert.deepEqual(merged.projects!.map((project) => project.slug), ['-work', '-old']);
assert.equal(merged.projects![0].sessions.length, 2, 'no duplicate row');
assert.equal(merged.projects![0].sessions[0].sessionId, 'c');
assert.equal((merged.projects![0].sessions[0] as { pendingDraftKey?: string }).pendingDraftKey, pending.draftKey);
assert.equal(catalogListsPendingRow(listed, pending), true);
assert.equal(catalogListsPendingRow(catalog, pending), false);

// Multiple live drafts keep the newest-first order established by begin().
const newest = row({ draftKey: 'newest', slug: '-work', sessionId: 'newest', startedAt: 2_000 });
const older = row({ draftKey: 'older', slug: '-work', sessionId: 'older', startedAt: 1_000 });
const concurrentCatalog: Project[] = [{
  slug: '-work', label: 'work', sessions: [
    { sessionId: 'newest', title: 'Newest', mtime: 600 },
    { sessionId: 'older', title: 'Older', mtime: 500 },
    { sessionId: 'existing', title: 'Existing', mtime: 3_000 },
  ],
}];
merged = mergePendingSessionRows(concurrentCatalog, [newest, older], 'claude');
assert.deepEqual(merged.projects![0].sessions.map((session) => session.sessionId), ['newest', 'older', 'existing']);

// The same ordering holds across projects, but explicit project pins remain
// the outermost rule and therefore stay above active unpinned projects.
const acrossProjects = mergePendingSessionRows(catalog, [
  row({ draftKey: 'new-project', slug: '-work', sessionId: 'b', startedAt: 2_000 }),
  row({ draftKey: 'old-project', slug: '-old', sessionId: 'a', startedAt: 1_000 }),
], 'claude').projects!;
assert.deepEqual(acrossProjects.map((project) => project.slug), ['-work', '-old']);
const page = (pinned: boolean, pinRank: number | null): ProjectPagingState => ({
  indexedSessionCount: 1, nextCursor: null, pinned, pinRank, pinning: false,
  projectWritable: true, desiredDepth: 5, status: 'idle', error: null,
});
assert.deepEqual(
  orderProjectsWithPinnedFirst(acrossProjects, true, new Map([
    ['-work', page(false, null)], ['-old', page(true, 0)],
  ])).map((project) => project.slug),
  ['-old', '-work'],
);

// Rows belong to their provider's tab only; a loading catalog still shows them.
assert.equal(mergePendingSessionRows(catalog, [row({ slug: '-work' })], 'codex').projects, catalog);
assert.equal(mergePendingSessionRows(null, [], 'claude').projects, null);
assert.equal(mergePendingSessionRows(null, [row({ slug: '-work' })], 'claude').projects!.length, 1);

// A title still being generated shows as a skeleton on the pending row and on
// the catalog row it overlays, and on the header of the draft or its session.
const titling = row({ slug: '-work', sessionId: 'b', titlePending: true });
assert.equal(mergePendingSessionRows(catalog, [row({ titlePending: true })], 'claude').unlocated[0].titlePending, true);
merged = mergePendingSessionRows(catalog, [titling], 'claude');
assert.equal(merged.projects![0].sessions[0].sessionId, 'b');
assert.equal((merged.projects![0].sessions[0] as SidebarSession).titlePending, true, 'the listed catalog row keeps the skeleton');
assert.equal((mergePendingSessionRows(catalog, [row({ slug: '-work', sessionId: 'b' })], 'claude').projects![0].sessions[0] as SidebarSession).titlePending, false);
assert.equal(sessionTitlePending([titling], titling.draftKey, null), true);
assert.equal(sessionTitlePending([titling], null, 'b'), true);
assert.equal(sessionTitlePending([titling], 'draft:other', 'a'), false);
assert.equal(sessionTitlePending([{ ...titling, titlePending: false }], titling.draftKey, 'b'), false);

// A generated title shows at once, over the catalog's stale title, and the row
// yields only once the catalog lists the session under that name.
const named = row({ slug: '-work', sessionId: 'b', settledAt: 2_000, generatedTitle: 'Check bot status' });
assert.equal(mergePendingSessionRows(catalog, [named], 'claude').projects![0].sessions[0].title, 'Check bot status');
assert.equal(pendingGeneratedTitle([named], null, 'b'), 'Check bot status');
assert.equal(pendingGeneratedTitle([named], 'draft:other', 'a'), null);
assert.equal(catalogListsPendingRow(catalog, named), false, 'a stale catalog title keeps the overlay');
const caughtUp: Project[] = [{ ...catalog[1], sessions: [{ sessionId: 'b', title: 'Check bot status', mtime: 800 }] }];
assert.equal(catalogListsPendingRow(caughtUp, named), true);

console.log('Pending session row verification passed.');
