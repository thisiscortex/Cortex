import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
// @ts-expect-error bun:test is available in the isolated verifier runtime.
import { mock } from 'bun:test';

const child = process.argv.includes('--lock-child');
const root = child ? process.env.CORTEX_PROJECT_DIR! : fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-brain-history-'));
process.env.CORTEX_PROJECT_DIR = root;
mock.module('../lib/response-style/session', () => ({ assertCanonicalResponseStyleSession: (_provider: string, slug: string) => {
  if (slug !== 'fixture') throw Object.assign(new Error('Canonical fixture missing.'), { status: 404 });
} }));
mock.module('../lib/session-catalog/service', () => ({ sessionCatalogHomeIdentity: () => 'history-fixture-home' }));
const history = await import('../lib/perspectives/history');
const settings = await import('../lib/session-settings');
const { BRAIN_SELECTION_HISTORY_DIR, SESSION_SETTINGS_FILE } = await import('../lib/paths');
const selection = await import('../lib/perspectives/session');
const store = await import('../lib/perspectives/store');
const identity = { provider: 'codex' as const, providerHomeKey: 'history-fixture-home', sessionId: 'history-fixture' };
const scope = (id = identity) => createHash('sha256').update(settings.scopedSessionSettingsKey(id)).digest('hex');
const dir = (id = identity) => path.join(BRAIN_SELECTION_HISTORY_DIR, scope(id));
if (child) {
  history.withBrainHistoryLock(identity, () => {
    fs.writeFileSync(path.join(root, 'child-ready'), 'ready');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
    process.exit(0); // Crash fixture intentionally leaves its immutable PID claim.
  });
  process.exit(0);
}
try {
  const create = (name: string) => store.savePerspective({ name, summary: 'History fixture', categories: ['thinkers'], domains: [], principles: [], calibration: { question: 'Why?', expectedAnswerPoints: [] }, markdown: 'Evidence fixture', sources: [] });
  const a = create('History Alpha'), b = create('History Beta');
  const ref = (brain: typeof a) => ({ id: brain.id, revision: brain.revision });
  const get = (query = {}) => selection.readBrainSelection('codex', 'fixture', identity.sessionId, query);
  const set = (value: ReturnType<typeof ref> | null) => selection.setBrainSelection('codex', 'fixture', identity.sessionId, value);
  assert.throws(() => selection.readBrainSelection('codex', 'invalid', 'unauthorized'), /Canonical/);
  assert.ok(!fs.existsSync(BRAIN_SELECTION_HISTORY_DIR), 'unauthorized read creates no history state');
  assert.equal(get().history.events.length, 0);
  assert.equal(set(null).selectionEventId, null, 'Normal default is a no-op');
  set(ref(a)); set(ref(a)); set(ref(b)); set(null);
  assert.deepEqual(get().history.events.map(event => event.displayName), ['History Alpha', 'History Beta', 'Normal']);
  assert.equal(get().history.events.length, 3, 'repeat selection has no event');
  const renamed = store.updatePerspective(a.id, a.revision, { name: 'Renamed Alpha' });
  set(ref(renamed));
  assert.equal(get().history.events[0].displayName, 'History Alpha', 'historical name stays snapshotted');
  store.deletePerspective(a.id);
  assert.equal(get().history.events.at(-1)?.displayName, 'Renamed Alpha');
  assert.deepEqual(get().history.events.at(-1)?.ref, ref(renamed), 'deleted Brain does not become Normal');
  set(ref(b));

  const clock = Date.now;
  Date.now = () => 2_000_000_000_000;
  try { for (let i = 0; i < 1002; i++) set(i % 2 ? ref(b) : null); }
  finally { Date.now = clock; }
  const latest = get().history;
  assert.equal(latest.events.length, 100);
  assert.ok(latest.hasMore && latest.nextCursor);
  const seen = [...latest.events];
  let page = latest;
  while (page.nextCursor) {
    page = get({ cursor: page.nextCursor }).history;
    seen.unshift(...page.events);
  }
  assert.equal(seen.length, 1007);
  assert.equal(new Set(seen.map(event => event.eventId)).size, seen.length);
  assert.deepEqual(seen.map(event => event.sequence), Array.from({ length: seen.length }, (_, index) => index + 1));
  assert.equal(new Set(latest.events.map(event => event.selectedAt)).size, 1, 'same-ms events have stable sequence');
  assert.equal(settings.getScopedSessionSettings(identity).perspectiveTimeline.length, 100, 'execution timeline cap unchanged');
  assert.throws(() => get({ cursor: latest.nextCursor!, after: 1 }), /cursor/);
  assert.throws(() => get({ limit: 101 }), /range/);
  assert.throws(() => get({ cursor: '' }), /cursor/);
  assert.throws(() => get({ after: 0.5 }), /range/);
  const other = { ...identity, providerHomeKey: 'another-home' };
  history.withBrainHistoryLock(other, () => {
    history.migrateBrainHistory(other);
    assert.throws(() => history.readBrainHistoryPage(other, { cursor: latest.nextCursor! }), /cursor/);
  });

  // A failed atomic settings publication cannot create a success event.
  const originalRename = fs.renameSync;
  fs.renameSync = ((from, to) => {
    if (to === SESSION_SETTINGS_FILE) throw Object.assign(new Error('Fixture settings disk full.'), { code: 'ENOSPC' });
    return originalRename(from, to);
  }) as typeof fs.renameSync;
  try { assert.throws(() => set(null), /disk.*full/); }
  finally { fs.renameSync = originalRename; }
  assert.equal(get().history.revision, latest.revision);
  assert.deepEqual(get().ref, ref(b));

  // If settings committed but history publication failed, readback recovers
  // exactly that receipt once, even after more than 1,000 unrelated settings.
  fs.renameSync = ((from, to) => {
    if (String(from).endsWith('pending.json')) throw Object.assign(new Error('Fixture history disk full.'), { code: 'ENOSPC' });
    return originalRename(from, to);
  }) as typeof fs.renameSync;
  try { assert.throws(() => set(null), /disk.*full/); }
  finally { fs.renameSync = originalRename; }
  assert.equal(settings.getScopedSessionSettings(identity).perspectiveRef, null);
  assert.ok(fs.existsSync(path.join(dir(), 'pending.json')));
  const raw = JSON.parse(fs.readFileSync(SESSION_SETTINGS_FILE, 'utf8'));
  const ownKey = settings.scopedSessionSettingsKey(identity);
  raw[ownKey].updatedAt = '2000-01-01T00:00:00Z';
  for (let i = 0; i < 1001; i++) raw[`unrelated-${i}`] = { updatedAt: '2020-01-01T00:00:00Z' };
  fs.writeFileSync(SESSION_SETTINGS_FILE, JSON.stringify(raw));
  settings.setScopedSessionSettings({ ...identity, sessionId: 'prune-trigger' }, { computerControl: true });
  assert.ok(settings.getScopedBrainOperationId(identity), 'pending receipt is pinned across settings prune');
  assert.equal('_brainOperationId' in settings.getScopedSessionSettings(identity), false, 'receipt is private');
  assert.equal(Number(get().history.revision), Number(latest.revision) + 1);
  assert.equal(fs.existsSync(path.join(dir(), 'pending.json')), false);
  assert.equal(get().history.events.at(-1)?.ref, null);
  settings.setScopedSessionSettings({ ...identity, sessionId: 'prune-completed' }, { computerControl: true });
  assert.equal(get().history.events.at(-1)?.displayName, 'Normal', 'settings prune cannot remove durable events');

  const baselineId = { ...identity, sessionId: 'baseline-fixture' };
  settings.setScopedSessionSettings(baselineId, { perspectiveRef: ref(b) });
  const baseline = selection.readBrainSelection('codex', 'fixture', baselineId.sessionId).history.events;
  assert.equal(baseline.length, 1);
  assert.equal(baseline[0].source, 'baseline');
  assert.equal(baseline[0].selectedAt, null, 'never fabricate selectedAt from settings updatedAt');
  const baselineReadback = selection.readBrainSelection('codex', 'fixture', baselineId.sessionId);
  assert.equal(baselineReadback.timeline[0]?.selectedAt, baseline[0].observedAt);
  assert.deepEqual(baselineReadback.timeline[0]?.perspective?.id, b.id, 'future avatars know the baseline from first observation');
  assert.ok(baselineReadback.timeline[0].selectedAt > 124, 'unknown baseline does not recolor old turns');
  assert.deepEqual(selection.readBrainSelection('codex', 'fixture', baselineId.sessionId).history.events, baseline, 'migration idempotent');
  assert.equal(selection.readBrainSelection('codex', 'fixture', baselineId.sessionId, { after: 1 }).history.events.length, 0);
  const legacyId = { ...identity, sessionId: 'legacy-fixture' };
  settings.setScopedSessionSettings(legacyId, { perspectiveRef: { id: 'missing-brain', revision: 1 }, perspectiveTimeline: [{ selectedAt: 123, ref: { id: 'missing-brain', revision: 1 } }, { selectedAt: 124, ref: null }] });
  const legacy = selection.readBrainSelection('codex', 'fixture', legacyId.sessionId).history.events;
  assert.equal(legacy[0].selectedAt, 123);
  assert.match(legacy[0].displayName, /Unavailable Brain/);
  assert.deepEqual(legacy[0].ref, { id: 'missing-brain', revision: 1 });
  assert.equal(legacy[1].displayName, 'Normal');

  const childProcess = spawn(process.execPath, [fileURLToPath(import.meta.url), '--lock-child'], { env: { ...process.env, CORTEX_PROJECT_DIR: root }, stdio: 'pipe' });
  const exited = new Promise<number | null>((resolve, reject) => { childProcess.once('exit', resolve); childProcess.once('error', reject); });
  for (let tries = 0; !fs.existsSync(path.join(root, 'child-ready')) && tries < 200; tries++) await delay(10);
  assert.ok(fs.existsSync(path.join(root, 'child-ready')));
  assert.throws(() => get(), /busy/, 'other process cannot enter a live claim');
  assert.equal(await exited, 0);
  assert.ok(get().history.events.length, 'dead unique claim safely reclaimed');
  history.deleteBrainHistory(baselineId);
  assert.equal(fs.existsSync(dir(baselineId)), false);
  assert.ok(fs.existsSync(dir()), 'cleanup does not delete another session');
  const newest = fs.readdirSync(dir()).filter(file => /^\d{16}\.json$/.test(file)).sort().at(-1)!;
  fs.writeFileSync(path.join(dir(), newest), '{truncated');
  assert.throws(() => get(), /corrupt/, 'corrupt committed event never silently becomes empty/Normal');
  console.log('Brain history: durable >1000 events, exact snapshots, bounded scoped cursors, idempotent migration, private receipt recovery, settings prune, cross-process lock and cleanup passed.');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
