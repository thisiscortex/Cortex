import assert from 'node:assert/strict';
import { groupSidebarProjects, parseSidebarFolderStore, projectPinSlug, readSessionDrag, sessionProjectSlug } from '@/components/session-workspace/sidebarFolders';
import { orderProjectsWithPinnedFirst } from '@/components/session-workspace/LocalPanel';
import type { ProjectPagingState } from '@/components/session-workspace/hooks/useSessionCatalog';
import { deleteSidebarProject } from '@/components/session-workspace/deleteGroupedSessions';
import { dragAutoScrollVelocity } from '@/components/session-workspace/hooks/useSidebarDragAutoScroll';

const projects = [
  { slug: '-a', label: 'A', sessions: [{ sessionId: 's1', title: 'One', mtime: 1 }, { sessionId: 's2', title: 'Two', mtime: 2 }] },
  { slug: '-b', label: 'B', sessions: [{ sessionId: 's3', title: 'Three', mtime: 3 }] },
];
const original = JSON.stringify(projects);
assert.equal(groupSidebarProjects(projects, { folders: [], placements: [] }), projects, 'unorganized catalogs retain their identity');
const state = { folders: [{ id: 'sidebar-folder:empty', cwd: '/work/new', label: 'New' }], placements: [{ slug: '-a', sessionId: 's1', folderId: '-b' }] };
const grouped = groupSidebarProjects(projects, state);
assert.equal(grouped[0].sessions.length, 0, 'empty folders remain droppable');
assert.deepEqual(grouped.find(p => p.slug === '-a')!.sessions.map(s => s.sessionId), ['s2']);
const target = grouped.find(p => p.slug === '-b')!;
assert.deepEqual(target.sessions.map(s => s.sessionId), ['s3', 's1']);
assert.equal(sessionProjectSlug(target, 's1'), '-a');
assert.equal(sessionProjectSlug(target, target.sessions[1]), '-a');
assert.equal(JSON.stringify(projects), original, 'grouping must never rewrite provider project rows');
const created = groupSidebarProjects([{ slug: '-new', label: 'New', sessions: [{ sessionId: 'new-thread', title: 'New thread', mtime: 1 }] }], {
  folders: [{ id: 'sidebar-folder:new', cwd: '/work/new', label: 'New', nativeSlug: '-new' }],
  placements: [{ slug: '-new', sessionId: 'new-thread', folderId: 'sidebar-folder:new' }],
});
assert.equal(created.length, 1, 'first-send adoption must not duplicate a newly created folder header');
assert.equal(created[0].sidebarFolder?.id, 'sidebar-folder:new');
assert.equal(sessionProjectSlug(created[0], 'new-thread'), '-new');

// Reusing a directory that already has a native project must not render two headers.
const reused = groupSidebarProjects([{ slug: '-old', label: 'old', sessions: [{ sessionId: 'a', title: 'A', mtime: 1 }, { sessionId: 'b', title: 'B', mtime: 2 }, { sessionId: 'c', title: 'C', mtime: 3 }] }], {
  folders: [{ id: 'sidebar-folder:old', cwd: '/work/old', label: 'old', nativeSlug: '-old' }],
  placements: [{ slug: '-old', sessionId: 'c', folderId: 'sidebar-folder:old' }],
});
assert.equal(reused.length, 1, 'a reused directory must show a single header');
assert.deepEqual(reused[0].sessions.map(session => session.sessionId).sort(), ['a', 'b', 'c'], 'the surviving header keeps every row of the directory');

const missing = groupSidebarProjects(projects, { folders: [], placements: [{ slug: '-a', sessionId: 's1', folderId: 'gone' }] });
assert.equal(missing[0].sessions.length, 2, 'unknown targets fall back to the source');
// A native target vanishes with its last own session; a remembered one keeps its moved rows.
const movedRow = { sessionId: 'moved', title: 'Moved', mtime: 1 };
const rememberedTarget = { slug: '-source', sessionId: 'moved', folderId: '-gone', folderLabel: 'Gone', folderCwd: '/work/gone' };
const emptied = groupSidebarProjects([{ slug: '-source', label: 'Source', sessions: [movedRow] }], { folders: [], placements: [rememberedTarget] });
assert.deepEqual(emptied.find(p => p.slug === '-gone')?.sessions.map(s => s.sessionId), ['moved'], 'an emptied native target keeps its moved rows');
assert.equal(emptied.find(p => p.slug === '-gone')?.label, 'Gone');
assert.equal(emptied.find(p => p.slug === '-gone')?.sidebarFolder?.cwd, '/work/gone', 'the retained header can still start a session in its directory');
assert.equal(sessionProjectSlug(emptied.find(p => p.slug === '-gone')!, 'moved'), '-source', 'a retained row keeps its canonical source');
assert.equal(emptied.find(p => p.slug === '-source')?.sessions.length, 0);
assert.equal(groupSidebarProjects([{ slug: '-source', label: 'Source', sessions: [] }], { folders: [], placements: [rememberedTarget] }).some(p => p.slug === '-gone'), false, 'no header without a visible moved row');
const revived = groupSidebarProjects([{ slug: '-source', label: 'Source', sessions: [movedRow] }, { slug: '-gone', label: 'Back', sessions: [{ sessionId: 'new', title: 'New', mtime: 2 }] }], { folders: [], placements: [rememberedTarget] });
assert.deepEqual(revived.find(p => p.slug === '-gone')?.sessions.map(s => s.sessionId), ['new', 'moved'], 'a returning native project takes its moved rows back');
assert.equal(revived.find(p => p.slug === '-gone')?.label, 'Back', 'the live project name wins');
const sameDirectory = groupSidebarProjects([{ slug: '-source', label: 'Source', sessions: [movedRow] }], { folders: [{ id: 'sidebar-folder:gone', cwd: '/work/gone', label: 'Gone' }], placements: [rememberedTarget] });
assert.equal(sameDirectory.some(p => p.slug === '-gone'), false, 'one directory shows one header');
assert.deepEqual(sameDirectory.find(p => p.slug === 'sidebar-folder:gone')?.sessions.map(s => s.sessionId), ['moved']);
const adopted = groupSidebarProjects([{ slug: '-source', label: 'Source', sessions: [movedRow] }, { slug: '-gone', label: 'Gone', sessions: [] }], { folders: [{ id: 'sidebar-folder:gone', cwd: '/work/gone', label: 'Gone', nativeSlug: '-gone' }], placements: [{ slug: '-source', sessionId: 'moved', folderId: '-gone' }] });
assert.deepEqual(adopted.find(p => p.slug === 'sidebar-folder:gone')?.sessions.map(s => s.sessionId), ['moved'], 'a folder that adopted the target owns rows moved there earlier');
assert.equal(parseSidebarFolderStore(JSON.stringify({ version: 1, providers: { codex: { folders: [], placements: [{ ...rememberedTarget, folderCwd: 'a\nb' }] } } })).providers.codex!.placements.length, 0, 'invalid remembered targets are rejected');
// During a first turn the pending row sits in the native project before adoption records it.
const pendingFirstTurn = groupSidebarProjects([{ slug: '-work-pending', label: 'pending', sessions: [{ sessionId: 'first', title: 'First', mtime: 1 }] }], { folders: [{ id: 'sidebar-folder:pending', cwd: '/work/pending', label: 'pending' }], placements: [] });
assert.equal(pendingFirstTurn.length, 1, 'a folder must not show beside its own unadopted native project');
assert.equal(pendingFirstTurn[0].slug, 'sidebar-folder:pending');
assert.equal(sessionProjectSlug(pendingFirstTurn[0], 'first'), '-work-pending', 'the row keeps its canonical project');
const duplicate = groupSidebarProjects([{ ...projects[0], sessions: [projects[0].sessions[0]] }, { ...projects[1], sessions: [{ ...projects[0].sessions[0] }] }], state);
assert.equal(duplicate.find(p => p.slug === '-a')!.sessions.length, 1, 'duplicate native identities stay in their original groups');
assert.equal(duplicate.find(p => p.slug === '-b')!.sessions.length, 1);
assert.deepEqual(parseSidebarFolderStore('{bad'), { version: 1, providers: {} });
assert.deepEqual(parseSidebarFolderStore('{"version":99}'), { version: 1, providers: {} });
const store = parseSidebarFolderStore(JSON.stringify({ version: 1, providers: { codex: state, claude: { folders: [], placements: [] }, unknown: state } }));
assert.equal(store.providers.codex!.placements.length, 1);
assert.equal(store.providers.claude!.placements.length, 0, 'provider grouping is isolated');
assert.equal(readSessionDrag('{"provider":"unknown","slug":"a","sessionId":"s"}'), null);
assert.equal(readSessionDrag('{"provider":"codex","slug":"a\\n","sessionId":"s"}'), null);
assert.equal(readSessionDrag('Files'), null);
assert.deepEqual(readSessionDrag('{"provider":"codex","slug":"-a","sessionId":"s1"}'), { provider: 'codex', slug: '-a', sessionId: 's1' });

const previousFetch = globalThis.fetch;
const calls: string[] = [], removed: string[] = [];
globalThis.fetch = async (input, init) => {
  assert.equal(init?.method, 'DELETE');
  calls.push(String(input));
  return String(input).includes('/-b/s3') ? Response.json({ error: 'Busy' }, { status: 409 }) : Response.json({ ok: true });
};
try {
  const result = await deleteSidebarProject(target, 'codex', (slug, id) => removed.push(`${slug}/${id}`));
  assert.equal(result.groupDeleted, false);
  assert.deepEqual(result.failures, ['Busy']);
  assert.deepEqual(removed, ['-a/s1'], 'partial failure still deletes the other visible members');
  assert.deepEqual(calls, ['/api/session/-b/s3?provider=codex', '/api/session/-a/s1?provider=codex']);
  assert(!calls.some(url => url.includes('/projects/') || url.includes('s2')), 'hidden source members and native project-wide delete must never be used');
  globalThis.fetch = async () => Response.json({ deletedSessionIds: ['s1'], remainingSessionIds: ['s2'], failed: [{ error: 'Busy' }] });
  const partial = await deleteSidebarProject(projects[0], 'codex', () => {});
  assert.equal(partial.groupDeleted, false, 'partial native delete must retain its header and unseen remaining sessions');
  assert.deepEqual(partial.deletedSessionIds, ['s1']);
  assert.deepEqual(partial.failures, ['Busy']);
} finally { globalThis.fetch = previousFetch; }
const retiredSource = [{ slug: '-gone', label: 'Gone', sessions: [{ sessionId: 'kept', title: 'Kept', mtime: 1 }] }, { slug: '-keeper', label: 'Keeper', sessions: [] }];
const retiredPlacement = { slug: '-gone', sessionId: 'kept', folderId: '-keeper', sourceRetired: true as const };
const retired = groupSidebarProjects(retiredSource, { folders: [], placements: [retiredPlacement] });
assert.deepEqual(retired.map(project => project.slug), ['-keeper'], 'the empty source of a deleted folder stays hidden');
assert.equal(groupSidebarProjects(retiredSource, { folders: [], placements: [{ ...retiredPlacement, sourceRetired: undefined }] }).some(project => project.slug === '-gone'), true, 'an ordinary empty source stays visible for dragging home');
assert.equal(parseSidebarFolderStore(JSON.stringify({ version: 1, providers: { codex: { folders: [], placements: [retiredPlacement] } } })).providers.codex?.placements[0].sourceRetired, true, 'the marker survives a reload');
assert.equal(groupSidebarProjects([{ ...retiredSource[0] }], { folders: [], placements: [{ ...retiredPlacement, folderId: 'missing' }] })[0].slug, '-gone', 'a row back in its source shows the header again');
const hiddenState = { folders: [], placements: [], hiddenProjects: [{ slug: '-a', seenMtime: 2 }] };
assert.deepEqual(groupSidebarProjects(projects, hiddenState).map(p => p.slug), ['-b'], 'a hidden project leaves the sidebar');
assert.deepEqual(groupSidebarProjects([{ ...projects[0], sessions: [...projects[0].sessions, { sessionId: 's9', title: 'New', mtime: 9 }] }, projects[1]], hiddenState).map(p => p.slug), ['-a', '-b'], 'a newer session brings a hidden project back');
assert.deepEqual(parseSidebarFolderStore(JSON.stringify({ version: 1, providers: { antigravity: { folders: [], placements: [], hiddenProjects: [{ slug: '-a', seenMtime: 2 }, { slug: '', seenMtime: 1 }] } } })).providers.antigravity?.hiddenProjects, [{ slug: '-a', seenMtime: 2 }], 'hidden projects survive a reload and reject bad rows');
const fetchBeforeFolderDelete = globalThis.fetch;
try {
  const folderCalls: Array<{ url: string; body?: string }> = [], folderRemoved: string[] = [];
  const folderRow = { slug: 'sidebar-folder:d', label: 'd', derivedLabel: '/work/d', sidebarGrouped: true, sidebarFolder: { id: 'sidebar-folder:d', cwd: '/work/d', label: 'd' }, sessions: [
    { sessionId: 'own', title: 'Own', mtime: 2, originSlug: '-work-d' }, { sessionId: 'placed', title: 'Placed', mtime: 1, originSlug: '-elsewhere' },
  ] };
  let projectResponse: () => Response = () => Response.json({ deletedSessionIds: ['own', 'hidden'], remainingSessionIds: ['moved-out'], failed: [] });
  globalThis.fetch = async (input, init) => {
    folderCalls.push({ url: String(input), body: init?.body as string | undefined });
    return String(input).includes('/api/projects/') ? projectResponse() : Response.json({ ok: true });
  };
  const native = { slug: '-work-d', keepSessionIds: ['moved-out'] };
  const onDeleted = (slug: string, id: string) => folderRemoved.push(`${slug}/${id}`);
  const whole = await deleteSidebarProject(folderRow, 'codex', onDeleted, native);
  assert.equal(whole.groupDeleted, true, 'a folder is deleted once only its moved-out rows remain');
  assert.deepEqual(JSON.parse(folderCalls[0].body!).keepSessionIds, ['moved-out'], 'moved-out rows must be kept by the server');
  assert.deepEqual(folderCalls.map(call => call.url), ['/api/projects/-work-d?provider=codex', '/api/session/-elsewhere/placed?provider=codex'], 'the native project is deleted whole, placed rows one by one');
  assert.deepEqual(folderRemoved, ['-work-d/own', '-work-d/hidden', '-elsewhere/placed'], 'unloaded native rows are reported as deleted');
  projectResponse = () => Response.json({ deletedSessionIds: ['own'], remainingSessionIds: ['hidden', 'moved-out'], failed: [{ error: 'Busy' }] });
  const partialFolder = await deleteSidebarProject(folderRow, 'codex', onDeleted, native);
  assert.equal(partialFolder.groupDeleted, false, 'a failed delete must keep the folder');
  assert.deepEqual(partialFolder.failures, ['Busy']);
  projectResponse = () => Response.json({ error: 'Stop the active session' }, { status: 409 });
  folderCalls.length = 0;
  await assert.rejects(deleteSidebarProject(folderRow, 'codex', onDeleted, native), /Stop the active session/);
  assert.equal(folderCalls.length, 1, 'a refused project delete must not delete placed rows');
  folderCalls.length = 0;
  const noNative = await deleteSidebarProject({ ...folderRow, sessions: [folderRow.sessions[1]] }, 'codex', onDeleted);
  assert.equal(noNative.groupDeleted, true, 'a folder without a catalog project deletes its visible rows');
  assert(!folderCalls.some(call => call.url.includes('/api/projects/')), 'a folder without a catalog project never calls the project delete');
  // A regular project whose rows were all dragged out is grouped without a folder; it still deletes its native project.
  folderCalls.length = 0; projectResponse = () => Response.json({ deletedSessionIds: ['own'], remainingSessionIds: ['moved-out'], failed: [] });
  const emptied = { slug: '-work-e', label: 'E', sessions: [], sidebarGrouped: true };
  const emptiedResult = await deleteSidebarProject(emptied, 'codex', onDeleted, { slug: '-work-e', keepSessionIds: ['moved-out'] });
  assert.equal(emptiedResult.groupDeleted, true, 'an emptied grouped native project deletes whole');
  assert.deepEqual(folderCalls.map(call => call.url), ['/api/projects/-work-e?provider=codex'], 'it deletes the native project, keeping moved-out rows');
  assert.deepEqual(JSON.parse(folderCalls[0].body!).keepSessionIds, ['moved-out']);
  folderCalls.length = 0;
  await deleteSidebarProject(emptied, 'codex', onDeleted);
  assert.equal(folderCalls.length, 0, 'without a catalog project nothing is called');
} finally { globalThis.fetch = fetchBeforeFolderDelete; }
const pinFolders = groupSidebarProjects([{ slug: '-work-app', label: 'app', sessions: [{ sessionId: 'p1', title: 'P', mtime: 1 }] }, { slug: '-work-other', label: 'other', sessions: [{ sessionId: 'p2', title: 'O', mtime: 2 }] }], {
  folders: [{ id: 'sidebar-folder:app', cwd: '/work/app', label: 'app' }, { id: 'sidebar-folder:adopted', cwd: '/work/moved', label: 'moved', nativeSlug: '-work-renamed' }],
  placements: [],
});
const pinFolder = pinFolders.find(project => project.slug === 'sidebar-folder:app')!;
assert.equal(projectPinSlug(pinFolder), '-work-app', 'a folder pins the project of its directory');
assert.equal(projectPinSlug(pinFolders.find(project => project.slug === 'sidebar-folder:adopted')!), '-work-renamed', 'a recorded native project wins over the directory name');
assert.equal(projectPinSlug(pinFolders.find(project => project.slug === '-work-other')!), '-work-other', 'a native row pins itself');
const pinPages = new Map([['-work-app', { pinned: true, pinRank: 0 }], ['-work-other', { pinned: false, pinRank: null }]]) as unknown as ReadonlyMap<string, ProjectPagingState>;
assert.equal(orderProjectsWithPinnedFirst(pinFolders, true, pinPages)[0].slug, 'sidebar-folder:app', 'a folder whose project is pinned sorts with the pins');
const listBounds = { top: 300, bottom: 900, left: 0, right: 280 };
const scrollSpeed = (x: number, y: number) => dragAutoScrollVelocity({ x, y }, listBounds);
assert.equal(scrollSpeed(100, 600), 0, 'the middle of the list must not scroll');
assert.ok(scrollSpeed(100, 320) < 0 && scrollSpeed(100, 880) > 0, 'the edge bands scroll toward their edge');
assert.ok(scrollSpeed(100, 290) < 0 && scrollSpeed(100, 910) > 0, 'the cursor past either edge keeps scrolling');
assert.ok(scrollSpeed(100, 200) < scrollSpeed(100, 290), 'the speed grows with distance above the list');
assert.equal(scrollSpeed(100, -5000), scrollSpeed(100, 0), 'the speed has a ceiling');
assert.ok(scrollSpeed(340, 200) < 0, 'a small sideways drift keeps scrolling');
assert.equal(scrollSpeed(900, 200), 0, 'a cursor far from the sidebar must not scroll it');
assert.equal(dragAutoScrollVelocity({ x: 0, y: 0 }, { top: 0, bottom: 0, left: 0, right: 0 }), 0, 'a hidden list must not scroll');
console.log('Sidebar folders verified: canonical projection, no provider mutation, fallbacks, duplicate identities, isolation, untrusted drag payloads, drag auto-scroll speed and exact visible-member deletion.');
