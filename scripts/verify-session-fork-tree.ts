import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { arrangeForkRows, buildForkInfo, forkAncestorIds, forkTitle } from '@/components/session-fork/forkTree';
import { clearForkLineageCache, loadForkLineageForOpen, peekForkLineage } from '@/components/session-fork/forkLineageOpen';
import type { ForkLineageUi } from '@/components/session-workspace/types';
import { findSessionForkLinks, setSessionForkUserRenamed, type SessionForkLink } from '@/lib/session-fork/target-store';

const link = (childSessionId: string, parentSessionId: string, createdAt: number, parentProvider: SessionForkLink['parentProvider'] = 'claude'): SessionForkLink => ({
  forkId: `fork_${childSessionId}`, childSessionId, parentProvider, parentSlug: '-a', parentSessionId, createdAt,
});
const session = (sessionId: string, title = sessionId.toUpperCase(), extra: { derivedTitle?: string; contactName?: string } = {}) => ({ sessionId, title, mtime: 1, ...extra });
const ids = (rows: readonly { session: { sessionId: string }; depth: number }[]) => rows.map((row) => `${row.depth}:${row.session.sessionId}`);

assert.equal(forkTitle('Docker'), 'Docker (fork)');
assert.equal(forkTitle('Docker (fork)', 2), 'Docker (fork 2)');
assert.equal(forkTitle('Docker (fork 3)'), 'Docker (fork)', 'a fork of a fork carries one suffix');

// Nesting: a family sits at its most recent member, forks oldest first.
const sessions = [session('other'), session('f2', 'second prompt'), session('p', 'Docker'), session('f1', 'first prompt'), session('lone')];
const links = [link('f1', 'p', 10), link('f2', 'p', 20)];
const info = buildForkInfo(links, sessions, 'claude');
assert.deepEqual(ids(arrangeForkRows(sessions, info, new Set())), ['0:other', '0:p', '1:f1', '1:f2', '0:lone']);
assert.equal(info.get('f1')?.title, 'Docker (fork)');
assert.equal(info.get('f2')?.title, 'Docker (fork 2)');
const rows = arrangeForkRows(sessions, info, new Set());
assert.equal(rows[1].hasForks, true);
assert.equal(rows[2].branchContinues, true);
assert.equal(rows[3].branchContinues, false);

// No links keeps the catalog's order and every row flat.
assert.deepEqual(ids(arrangeForkRows(sessions, new Map(), new Set(['p']))), sessions.map((row) => `0:${row.sessionId}`));

// Collapse always hides forks, even the open one; opening a fork reveals its path once.
const collapsedRows = arrangeForkRows(sessions, info, new Set(['p']));
assert.deepEqual(ids(collapsedRows), ['0:other', '0:p', '0:lone']);
assert.equal(collapsedRows[1].forksCollapsed, true);
assert.deepEqual(forkAncestorIds('f2', info), ['p']);
assert.deepEqual(forkAncestorIds('p', info), []);
assert.deepEqual(forkAncestorIds('a', new Map([
  ['a', { parentSessionId: 'b', createdAt: 1, title: null }],
  ['b', { parentSessionId: 'a', createdAt: 2, title: null }],
])), ['b'], 'a corrupt cycle ends the walk');

// A user's rename survives; a reset to the derived title does not count as one.
const renamed = buildForkInfo([link('f', 'p', 1)], [session('p', 'Docker'), session('f', 'My name', { derivedTitle: 'first prompt' })], 'claude');
assert.equal(renamed.get('f')?.title, null);
const renamedReadback = buildForkInfo(
  [{ ...link('f', 'p', 1), userRenamed: true }],
  [session('p', 'Docker'), session('f', 'My name', { derivedTitle: 'My name' })],
  'claude',
);
assert.equal(renamedReadback.get('f')?.title, null, 'explicit rename intent survives native catalog readback that collapses title and derivedTitle');
const reset = buildForkInfo([link('f', 'p', 1)], [session('p', 'Docker'), session('f', 'first prompt', { derivedTitle: 'first prompt' })], 'claude');
assert.equal(reset.get('f')?.title, 'Docker (fork)');
assert.equal(buildForkInfo([link('f', 'p', 1)], [session('p', 'Docker'), session('f', 'x', { contactName: 'Pat' })], 'claude').get('f')?.title, null);

// Fork of a fork nests two levels with one suffix.
const deep = [session('g', 'g prompt'), session('f', 'f prompt'), session('p', 'Docker')];
const deepInfo = buildForkInfo([link('f', 'p', 1), link('g', 'f', 2)], deep, 'claude');
assert.deepEqual(ids(arrangeForkRows(deep, deepInfo, new Set())), ['0:p', '1:f', '2:g']);
assert.equal(deepInfo.get('g')?.title, 'Docker (fork)');

// A parent that is not listed, or another provider's, leaves the fork a root with its own title.
const orphan = [session('f', 'f prompt')];
const orphanInfo = buildForkInfo([link('f', 'gone', 1)], orphan, 'claude');
assert.deepEqual(ids(arrangeForkRows(orphan, orphanInfo, new Set())), ['0:f']);
assert.equal(orphanInfo.get('f')?.title, null);
assert.equal(orphanInfo.has('f'), true, 'an orphan is still marked as a fork');
const crossSessions = [session('p', 'Docker'), session('f', 'f prompt')];
const cross = buildForkInfo([link('f', 'p', 1, 'codex')], crossSessions, 'claude');
assert.equal(cross.get('f')?.parentSessionId, null, 'same id under another provider is not this parent');
assert.deepEqual(ids(arrangeForkRows(crossSessions, cross, new Set())), ['0:p', '0:f']);

// A parent listed in another project titles the fork but cannot nest it.
const elsewhere = buildForkInfo([link('f', 'p', 1)], crossSessions, 'claude');
assert.equal(elsewhere.get('f')?.title, 'Docker (fork)');
assert.deepEqual(ids(arrangeForkRows([session('f', 'f prompt')], elsewhere, new Set())), ['0:f']);

// Corrupt cycles and self-links terminate and lose no row.
const cycle = [session('a'), session('b'), session('c')];
const cycleInfo = buildForkInfo([link('a', 'b', 1), link('b', 'a', 2), link('c', 'c', 3)], cycle, 'claude');
const cycleRows = arrangeForkRows(cycle, cycleInfo, new Set());
assert.deepEqual(cycleRows.map((row) => row.session.sessionId).sort(), ['a', 'b', 'c']);

// Host store: only named children, newest receipt wins, corrupt state is skipped.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fork-tree-'));
try {
  const boundary = (sessionId: string) => ({
    version: 1,
    source: { provider: 'claude', providerHomeKey: 'home', slug: '-a', sessionId },
    sourceRevision: 'rev',
    prefixDigest: 'a'.repeat(64),
    completed: true,
  });
  const writeFork = (forkId: string, child: string, parent: string, mtime: number) => {
    const directory = path.join(root, forkId);
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify({ boundary: boundary(parent) }));
    const cwd = '/tmp/work';
    const receipt = path.join(directory, 'target.json');
    fs.writeFileSync(receipt, JSON.stringify({
      version: 1,
      dispatchId: '11111111-1111-1111-1111-111111111111',
      requestDigest: 'b'.repeat(64),
      provider: 'claude',
      cwd,
      target: { provider: 'claude', sessionId: child, slug: '-a', cwd },
    }));
    fs.utimesSync(receipt, new Date(mtime), new Date(mtime));
  };
  writeFork('fork_older000', 'child', 'old-parent', 1000);
  writeFork('fork_newer000', 'child', 'new-parent', 2000);
  writeFork('fork_hidden00', 'hidden', 'p', 3000);
  fs.mkdirSync(path.join(root, 'fork_corrupt0'));
  fs.writeFileSync(path.join(root, 'fork_corrupt0', 'target.json'), '{');
  fs.writeFileSync(path.join(root, 'not a fork'), '');
  const found = findSessionForkLinks({ provider: 'claude', sessionIds: ['child'], root });
  assert.equal(found.length, 1, 'a session the caller did not name is never returned');
  assert.equal(found[0].parentSessionId, 'new-parent');
  assert.equal(found[0].createdAt, 2000);
  assert.equal(found[0].userRenamed, undefined);
  assert.equal(setSessionForkUserRenamed({ provider: 'claude', sessionId: 'child', userRenamed: true, root }), true);
  assert.equal(findSessionForkLinks({ provider: 'claude', sessionIds: ['child'], root })[0].userRenamed, true);
  assert.equal(setSessionForkUserRenamed({ provider: 'claude', sessionId: 'child', userRenamed: false, root }), true);
  assert.equal(findSessionForkLinks({ provider: 'claude', sessionIds: ['child'], root })[0].userRenamed, undefined);
  assert.equal(setSessionForkUserRenamed({ provider: 'claude', sessionId: 'missing', userRenamed: true, root }), false);
  assert.deepEqual(findSessionForkLinks({ provider: 'codex', sessionIds: ['child'], root }), []);
  assert.deepEqual(findSessionForkLinks({ provider: 'claude', sessionIds: ['child'], root: path.join(root, 'missing') }), []);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

// Opening a fork: the gate waits for the lineage, and a cached prefix needs no archive read.
const lineageResponses = (delayMs: number, calls: string[] = []): typeof fetch => (async (input: RequestInfo | URL) => {
  const url = String(input);
  calls.push(url);
  if (url.includes('by-target')) return Response.json({ forkId: 'fork_open0000' });
  if (url.includes('/history?')) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return Response.json({
      forkId: 'fork_open0000', direction: 'backward', start: 0, end: 1,
      messages: [{ role: 'user', text: 'inherited' }], nextCursor: null,
    });
  }
  return Response.json({
    state: 'adopted',
    messageCount: 1,
    source: { provider: 'claude', slug: '-a', sessionId: 'parent' },
    target: { provider: 'claude', sessionId: 'child', slug: '-a', cwd: '/tmp' },
  });
}) as typeof fetch;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const openFork = (options: { sessionId?: string; delayMs?: number; timeoutMs?: number; signal?: AbortSignal; calls?: string[]; fetcher?: typeof fetch; cached?: ForkLineageUi; transcriptSettled?: boolean }) => {
  const events: string[] = [];
  const transcriptSettled = loadForkLineageForOpen({
    provider: 'claude',
    sessionId: options.sessionId ?? 'child',
    cached: options.cached,
    signal: options.signal ?? new AbortController().signal,
    fetcher: options.fetcher ?? lineageResponses(options.delayMs ?? 1, options.calls),
    timeoutMs: options.timeoutMs,
    onLineage: (lineage) => events.push(lineage ? 'lineage' : 'no-lineage'),
    onGateRelease: () => events.push('release'),
  });
  if (options.transcriptSettled !== false) transcriptSettled();
  return events;
};

clearForkLineageCache();
const ordered = openFork({ delayMs: 5 });
assert.deepEqual(ordered, [], 'nothing is released before the lineage arrives');
await sleep(40);
assert.deepEqual(ordered, ['lineage', 'release'], 'the lineage lands before the gate opens');
const cached = peekForkLineage('claude', 'child');
assert.equal(cached?.inheritedMessages.length, 1, 'a restored prefix is cached');

clearForkLineageCache();
const slow = openFork({ delayMs: 60, timeoutMs: 5 });
await sleep(25);
assert.deepEqual(slow, ['release'], 'a slow archive cannot hold the messages past the timeout');
await sleep(70);
assert.deepEqual(slow, ['release', 'lineage'], 'a late lineage is still prepended');

clearForkLineageCache();
const pendingTranscript = openFork({ delayMs: 40, timeoutMs: 5, transcriptSettled: false });
await sleep(20);
assert.deepEqual(pendingTranscript, [], 'the wait limit does not run before the transcript settles');
await sleep(50);
assert.deepEqual(pendingTranscript, ['lineage', 'release']);

clearForkLineageCache();
const controller = new AbortController();
const aborted = openFork({ delayMs: 5, signal: controller.signal });
controller.abort();
await sleep(30);
assert.deepEqual(aborted, [], 'a replaced view receives nothing');

const notFork: typeof fetch = (async () => new Response('{}', { status: 404 })) as typeof fetch;
const plain = openFork({ sessionId: 'plain', fetcher: notFork });
await sleep(10);
assert.deepEqual(plain, ['release'], 'a session with no fork only opens its gate');

const reopenCalls: string[] = [];
const valid = openFork({ cached, calls: reopenCalls });
await sleep(10);
assert.deepEqual(valid, ['release'], 'a valid cached prefix stays');
assert.equal(reopenCalls.some((url) => url.includes('/history?')), false, 'a reopen reads no archive');
for (const [name, fetcher] of [
  ['deleted', (async () => new Response('{}', { status: 404 })) as typeof fetch],
] as const) {
  const events = openFork({ cached, fetcher });
  await sleep(10);
  assert.deepEqual(events, ['release', 'no-lineage'], `a ${name} fork drops its cached prefix`);
}
for (const [name, fetcher] of [
  ['failing', (async () => new Response('{}', { status: 503 })) as typeof fetch],
  ['unreachable', (async () => { throw new Error('offline'); }) as typeof fetch],
] as const) {
  const events = openFork({ cached, fetcher });
  await sleep(10);
  assert.deepEqual(events, ['release'], `a ${name} host keeps what is on screen`);
}
clearForkLineageCache();
assert.equal(peekForkLineage('claude', 'child'), undefined, 'Chat Lock can clear every cached body');

console.log('session fork tree: ok');
