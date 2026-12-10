import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

function directorySecurityMetadata(directory: string): string {
  if (process.platform !== 'win32') return String(fs.statSync(directory).mode & 0o777);
  const result = spawnSync('icacls.exe', [directory], { encoding: 'utf8', windowsHide: true, timeout: 3_000 });
  assert.equal(result.status, 0, `Could not inspect state-root ACL: ${result.error?.message || result.stderr || result.stdout}`);
  return result.stdout.replace(/\r\n/g, '\n').trim();
}

async function assertResponseStatus(response: Response, expected: number, label: string): Promise<void> {
  if (response.status === expected) return;
  const body = await response.clone().text().catch((error) => `<unreadable body: ${String(error)}>`);
  assert.equal(response.status, expected, `${label}: ${response.status} ${response.statusText}; body=${body}`);
}

const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-project-pins-state-'));
const providerRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-project-pins-provider-'));
const storeFile = path.join(stateRoot, 'isolated-project-pins.json');
const previous = {
  state: process.env.CORTEX_PROJECT_DIR,
  mode: process.env.CORTEX_SESSION_CATALOG_TEST_MODE,
  root: process.env.CORTEX_SESSION_CATALOG_TEST_ROOT,
};
process.env.CORTEX_PROJECT_DIR = stateRoot;
process.env.CORTEX_SESSION_CATALOG_TEST_MODE = '1';
process.env.CORTEX_SESSION_CATALOG_TEST_ROOT = providerRoot;
const stateRootSecurityBefore = directorySecurityMetadata(stateRoot);

try {
  const {
    ProjectPinError,
    moveProjectPin,
    pruneProjectPin,
    readProjectPins,
    setProjectPinned,
  } = await import('../lib/project-pins');

  assert.deepEqual(readProjectPins('codex', storeFile), [], 'missing store reads as empty');

  const originalNow = Date.now;
  let now = 100;
  Date.now = () => now;
  try {
    setProjectPinned('codex', '-a', true, storeFile);
    now = 200;
    setProjectPinned('codex', '-b', true, storeFile);
    assert.deepEqual(readProjectPins('codex', storeFile), [
      { slug: '-b', pinnedAt: 200 },
      { slug: '-a', pinnedAt: 100 },
    ], 'newest project pin is first');

    now = 300;
    assert.deepEqual(setProjectPinned('codex', '-b', true, storeFile)[0], {
      slug: '-b',
      pinnedAt: 200,
    }, 're-pinning is idempotent and preserves rank');

    setProjectPinned('claude', '-a', true, storeFile);
    assert.deepEqual(readProjectPins('claude', storeFile), [{ slug: '-a', pinnedAt: 300 }], 'pins are provider-scoped');

    setProjectPinned('codex', '-a', false, storeFile);
    now = 400;
    setProjectPinned('codex', '-a', true, storeFile);
    assert.deepEqual(readProjectPins('codex', storeFile).map((pin) => pin.slug), ['-a', '-b'],
      'unpinning and pinning again moves the project to the front');
  } finally {
    Date.now = originalNow;
  }

  const monotonicFile = path.join(stateRoot, 'project-pins-monotonic.json');
  Date.now = () => 500;
  try {
    setProjectPinned('codex', 'first', true, monotonicFile);
    setProjectPinned('codex', 'same-millisecond', true, monotonicFile);
    Date.now = () => 100;
    setProjectPinned('codex', 'clock-rollback', true, monotonicFile);
    assert.deepEqual(readProjectPins('codex', monotonicFile), [
      { slug: 'clock-rollback', pinnedAt: 502 },
      { slug: 'same-millisecond', pinnedAt: 501 },
      { slug: 'first', pinnedAt: 500 },
    ], 'new pins remain newest under same-millisecond writes and wall-clock rollback');
  } finally {
    Date.now = originalNow;
  }

  const deadlineFile = path.join(stateRoot, 'project-pins-ui-deadline.json');
  const deadlineStarted = performance.now();
  setProjectPinned('codex', 'alpha', true, deadlineFile);
  setProjectPinned('codex', 'beta', true, deadlineFile);
  moveProjectPin('codex', 'alpha', 'beta', deadlineFile);
  moveProjectPin('codex', 'alpha', null, deadlineFile);
  assert.deepEqual(readProjectPins('codex', deadlineFile).map((pin) => pin.slug), ['beta', 'alpha'],
    'rapid reorders must commit and read back unambiguously');
  assert.ok(performance.now() - deadlineStarted < 12_000,
    'first-pin plus rapid reorder must complete inside the renderer request deadline');
  assert.equal(fs.readdirSync(stateRoot).some((entry) => entry.startsWith('project-pins-ui-deadline.json.') && entry.endsWith('.tmp')), false,
    'deadline writes must not leave private temp files');

  assert.throws(() => setProjectPinned('codex', '', true, storeFile), ProjectPinError);
  assert.throws(() => setProjectPinned('codex', 'bad\nslug', true, storeFile), ProjectPinError);
  assert.throws(() => setProjectPinned('codex', 'x'.repeat(513), true, storeFile), ProjectPinError);

  pruneProjectPin('codex', '-a', storeFile);
  assert.deepEqual(readProjectPins('codex', storeFile).map((pin) => pin.slug), ['-b']);
  assert.deepEqual(readProjectPins('claude', storeFile).map((pin) => pin.slug), ['-a'],
    'pruning one provider never removes another provider pin');

  const moveFile = path.join(stateRoot, 'project-pins-move.json');
  const moveOrder = () => readProjectPins('codex', moveFile).map((pin) => pin.slug);
  Date.now = () => 1000;
  try {
    for (const slug of ['c', 'b', 'a']) setProjectPinned('codex', slug, true, moveFile);
    setProjectPinned('claude', 'c', true, moveFile);
    moveProjectPin('codex', 'c', 'a', moveFile);
    assert.deepEqual(moveOrder(), ['c', 'a', 'b'], 'a pin moves in front of its target');
    moveProjectPin('codex', 'c', null, moveFile);
    assert.deepEqual(moveOrder(), ['a', 'b', 'c'], 'a null target moves a pin to the end');
    moveProjectPin('codex', 'b', 'b', moveFile);
    assert.deepEqual(moveOrder(), ['a', 'b', 'c'], 'moving a pin in front of itself changes nothing');
    assert.deepEqual(readProjectPins('claude', moveFile).map((pin) => pin.slug), ['c'], 'a move stays inside its provider');
    assert.throws(() => moveProjectPin('codex', 'missing', 'a', moveFile), ProjectPinError, 'only a pinned project moves');
    assert.throws(() => moveProjectPin('codex', 'a', 'missing', moveFile), ProjectPinError, 'a target must be pinned');
    assert.throws(() => moveProjectPin('codex', 'a', 'bad\nslug', moveFile), ProjectPinError);
    setProjectPinned('codex', 'new', true, moveFile);
    assert.equal(moveOrder()[0], 'new', 'a later pin still lands first after a reorder');
  } finally {
    Date.now = originalNow;
  }
  const { movePinnedSlug, pinnedProjectMoveBefore } = await import('../lib/project-pin-order');
  assert.deepEqual(movePinnedSlug(['a', 'b'], 'a', 'gone'), ['a', 'b'], 'an unknown target changes nothing');
  assert.equal(pinnedProjectMoveBefore(['a', 'b', 'c'], 'c', 'a', 'before'), 'a');
  assert.equal(pinnedProjectMoveBefore(['a', 'b', 'c'], 'a', 'b', 'after'), 'c');
  assert.equal(pinnedProjectMoveBefore(['a', 'b', 'c'], 'a', 'c', 'after'), null, 'after the last pin is the end');
  assert.equal(pinnedProjectMoveBefore(['a', 'b', 'c'], 'a', 'b', 'before'), undefined, 'a drop that keeps the position does nothing');
  assert.equal(pinnedProjectMoveBefore(['a', 'b', 'c'], 'b', 'a', 'after'), undefined);
  assert.equal(pinnedProjectMoveBefore(['a', 'b'], 'a', 'unpinned', 'before'), undefined, 'an unpinned target is not a position');

  const recoveryFile = path.join(stateRoot, 'project-pins-recovery.json');
  fs.writeFileSync(recoveryFile, '{not json');
  assert.deepEqual(readProjectPins('codex', recoveryFile), [], 'corrupt state fails closed');
  fs.writeFileSync(recoveryFile, JSON.stringify({ schemaVersion: 99, pins: [] }));
  assert.deepEqual(readProjectPins('codex', recoveryFile), [], 'foreign schema fails closed');
  fs.writeFileSync(recoveryFile, JSON.stringify({
    schemaVersion: 1,
    pins: [
      { provider: 'codex', slug: '-same', pinnedAt: 1 },
      { provider: 'codex', slug: '-same', pinnedAt: 3 },
      { provider: 'unknown', slug: '-foreign', pinnedAt: 4 },
      { provider: 'codex', slug: 'bad\nslug', pinnedAt: 5 },
      { junk: true },
    ],
  }));
  assert.deepEqual(readProjectPins('codex', recoveryFile), [{ slug: '-same', pinnedAt: 3 }],
    'invalid rows are ignored and duplicate identity keeps the newest pin');
  setProjectPinned('codex', '-next', true, recoveryFile);
  const canonical = JSON.parse(fs.readFileSync(recoveryFile, 'utf8'));
  assert.equal(canonical.pins.length, 2, 'the next successful write canonicalizes stored rows');

  const cappedFile = path.join(stateRoot, 'project-pins-capped.json');
  fs.writeFileSync(cappedFile, JSON.stringify({
    schemaVersion: 1,
    pins: Array.from({ length: 200 }, (_, index) => ({
      provider: 'codex',
      slug: `project-${index}`,
      pinnedAt: index,
    })),
  }));
  assert.throws(
    () => setProjectPinned('codex', 'project-over-limit', true, cappedFile),
    (error: unknown) => error instanceof ProjectPinError && error.message.includes('200'),
  );
  const oversizedFile = path.join(stateRoot, 'project-pins-oversized.json');
  fs.writeFileSync(oversizedFile, JSON.stringify({
    schemaVersion: 1,
    pins: Array.from({ length: 205 }, (_, index) => ({
      provider: 'codex',
      slug: `oversized-${index}`,
      pinnedAt: index,
    })),
  }));
  const recoveredPins = readProjectPins('codex', oversizedFile);
  assert.equal(recoveredPins.length, 200, 'valid but oversized state is capped per provider on read');
  assert.equal(recoveredPins[0].slug, 'oversized-204');
  assert.equal(recoveredPins.at(-1)?.slug, 'oversized-5');
  assert.equal(directorySecurityMetadata(stateRoot), stateRootSecurityBefore,
    'root-level project pin writes must not harden or otherwise alter a shared STATE_DIR');

  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(storeFile).mode & 0o077, 0, 'project pin store is owner-only');
  }

  const sessionsDir = path.join(providerRoot, 'codex', 'sessions', '2026', '10');
  fs.mkdirSync(sessionsDir, { recursive: true });
  const ids = Array.from({ length: 12 }, (_, index) => (
    `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`
  ));
  const files = ids.map((id, index) => {
    const file = path.join(sessionsDir, `rollout-2026-10-23T00-00-0${index}-${id}.jsonl`);
    const fixtureCwd = process.platform === 'win32' ? 'C:\\fixture\\project-pins' : '/fixture/project-pins';
    fs.writeFileSync(file, [
      JSON.stringify({ type: 'session_meta', payload: { id, cwd: fixtureCwd } }),
      JSON.stringify({ type: 'response_item', payload: { role: 'user', content: `Project pin ${index}` } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', turn_id: `turn-${index}` } }),
    ].join('\n') + '\n');
    return file;
  });

  const catalog = await import('../lib/session-catalog/service');
  const warmSnapshot = await catalog.refreshSessionCatalog('codex');
  assert.equal(warmSnapshot.rows.length, 12);
  catalog.resetSessionCatalogServiceForTest();
  fs.rmSync(path.join(stateRoot, '.cortex-run', 'session-index'), { recursive: true, force: true });
  const snapshot = await catalog.refreshSessionCatalog('codex');
  assert.equal(snapshot.rows.length, 12);
  const slug = snapshot.rows[0].slug;
  assert.equal(slug, process.platform === 'win32' ? 'C--fixture-project-pins' : '-fixture-project-pins',
    'the catalog must preserve the exact platform path-to-slug encoding');
  assert.ok(snapshot.rows.every((row) => row.slug === slug));

  const route = await import('../app/api/project-pins/route');
  const put = (body: unknown) => route.PUT(new Request('http://127.0.0.1/api/project-pins', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));

  await assertResponseStatus(await put({ provider: 'nope', slug, pinned: true }), 400, 'invalid provider');
  await assertResponseStatus(await put({ provider: 'codex', slug: 'missing-project', pinned: true }), 404, 'missing project');
  await assertResponseStatus(await put({ provider: 'codex', slug: 'bad\nslug', pinned: true }), 400, 'invalid slug');
  await assertResponseStatus(await put({ provider: 'codex', slug, pinned: 'yes' }), 400, 'invalid pinned value');

  const pinnedResponse = await put({ provider: 'codex', slug, pinned: true });
  await assertResponseStatus(pinnedResponse, 200, 'pin visible project');
  const pinnedBody = await pinnedResponse.json();
  assert.deepEqual(Object.keys(pinnedBody).sort(), ['pinned', 'pinnedAt', 'slug']);
  assert.equal(pinnedBody.slug, slug);
  assert.equal(pinnedBody.pinned, true);
  assert.equal(typeof pinnedBody.pinnedAt, 'number');
  assert.equal(readProjectPins('codex').some((pin) => pin.slug === slug), true);

  const { getEngine } = await import('../lib/engines');
  const engineProjects = getEngine('codex').listProjects();
  assert.ok(engineProjects.some((project) => project.slug === slug),
    `delete fixture project must be engine-visible: ${slug} vs ${engineProjects.map((project) => project.slug).join(',')}`);

  const projectRoute = await import('../app/api/projects/[slug]/route');
  const deleteProject = () => projectRoute.DELETE(new Request(
    `http://127.0.0.1/api/projects/${encodeURIComponent(slug)}?provider=codex`,
    {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'delete-project-sessions' }),
    },
  ), { params: Promise.resolve({ slug }) });

  const deleteWithKeep = (keepSessionIds: unknown) => projectRoute.DELETE(new Request(
    `http://127.0.0.1/api/projects/${encodeURIComponent(slug)}?provider=codex`,
    {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'delete-project-sessions', keepSessionIds }),
    },
  ), { params: Promise.resolve({ slug }) });
  assert.equal((await deleteWithKeep('nope')).status, 400, 'malformed keepSessionIds must not delete');
  const keptBody = await (await deleteWithKeep(ids)).json();
  assert.equal(keptBody.deleted, 0, 'kept sessions are never deleted');
  assert.equal(fs.existsSync(files[0]), true);
  assert.equal(readProjectPins('codex').some((pin) => pin.slug === slug), false, 'a delete leaving only moved-out rows prunes the pin');
  await assertResponseStatus(await put({ provider: 'codex', slug, pinned: true }), 200, 'pin again after keep-all');

  const originalUnlink = fs.unlinkSync;
  fs.unlinkSync = ((file: fs.PathLike) => {
    if (String(file).includes(ids[11])) throw new Error('fixture locked');
    return originalUnlink(file);
  }) as typeof fs.unlinkSync;
  let partialResponse: Response;
  try {
    partialResponse = await deleteProject();
  } finally {
    fs.unlinkSync = originalUnlink;
  }
  assert.equal(partialResponse.status, 200);
  const partialBody = await partialResponse.json();
  assert.equal(partialBody.deleted, 11);
  assert.deepEqual([...partialBody.deletedSessionIds].sort(), ids.slice(0, 11).sort());
  assert.deepEqual(partialBody.remainingSessionIds, [ids[11]]);
  assert.equal(partialBody.failed.length, 1);
  assert.equal(readProjectPins('codex').some((pin) => pin.slug === slug), true,
    'partial project deletion retains its pin');
  assert.equal(fs.existsSync(files[0]), false);
  assert.equal(fs.existsSync(files[11]), true);

  const completeResponse = await deleteProject();
  assert.equal(completeResponse.status, 200);
  const completeBody = await completeResponse.json();
  assert.equal(completeBody.deleted, 1);
  assert.deepEqual(completeBody.deletedSessionIds, [ids[11]]);
  assert.deepEqual(completeBody.remainingSessionIds, []);
  assert.deepEqual(completeBody.failed, []);
  assert.equal(readProjectPins('codex').some((pin) => pin.slug === slug), false,
    'fully successful project deletion prunes its pin');

  const writeRollout = (id: string, index: number) => {
    fs.mkdirSync(sessionsDir, { recursive: true });
    const file = path.join(sessionsDir, `rollout-2026-10-24T00-00-0${index}-${id}.jsonl`);
    fs.writeFileSync(file, [
      JSON.stringify({ type: 'session_meta', payload: { id, cwd: process.platform === 'win32' ? 'C:\\fixture\\project-pins' : '/fixture/project-pins' } }),
      JSON.stringify({ type: 'response_item', payload: { role: 'user', content: `Project pin late ${index}` } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', turn_id: `late-${index}` } }),
    ].join('\n') + '\n');
    return file;
  };
  const lateIds = ['00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000103'];
  const lateFiles = lateIds.map(writeRollout);
  await catalog.refreshSessionCatalog('codex');
  await assertResponseStatus(await put({ provider: 'codex', slug, pinned: true }), 200, 'pin the refilled project');
  const movedOutBody = await (await deleteWithKeep([lateIds[0]])).json();
  assert.deepEqual([...movedOutBody.deletedSessionIds].sort(), lateIds.slice(1));
  assert.equal(fs.existsSync(lateFiles[0]), true, 'a moved-out row stays on disk');
  assert.equal(readProjectPins('codex').some((pin) => pin.slug === slug), false, 'a deleted folder prunes its pin even when a moved-out row remains');

  const sessionRoute = await import('../app/api/session/[slug]/[sessionId]/route');
  const deleteOne = (sessionId: string) => sessionRoute.DELETE(new Request(
    `http://127.0.0.1/api/session/${encodeURIComponent(slug)}/${sessionId}?provider=codex`, { method: 'DELETE' },
  ), { params: Promise.resolve({ slug, sessionId }) });
  const secondId = '00000000-0000-4000-8000-000000000104';
  writeRollout(secondId, 4);
  await catalog.refreshSessionCatalog('codex');
  await assertResponseStatus(await put({ provider: 'codex', slug, pinned: true }), 200, 'pin before single deletes');
  await assertResponseStatus(await deleteOne(lateIds[0]), 200, 'delete one of two sessions');
  assert.equal(readProjectPins('codex').some((pin) => pin.slug === slug), true, 'a project with sessions left keeps its pin');
  await assertResponseStatus(await deleteOne(secondId), 200, 'delete the last session');
  assert.equal(readProjectPins('codex').some((pin) => pin.slug === slug), false, 'deleting the last session prunes the pin');

  console.log('project pins: ok');
} finally {
  for (const [key, value] of Object.entries(previous)) {
    const name = key === 'state' ? 'CORTEX_PROJECT_DIR'
      : key === 'mode' ? 'CORTEX_SESSION_CATALOG_TEST_MODE'
        : 'CORTEX_SESSION_CATALOG_TEST_ROOT';
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  fs.rmSync(stateRoot, { recursive: true, force: true });
  fs.rmSync(providerRoot, { recursive: true, force: true });
}
