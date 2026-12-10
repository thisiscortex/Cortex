import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-project-tags-'));
const previousState = process.env.CORTEX_PROJECT_DIR;
process.env.CORTEX_PROJECT_DIR = stateRoot;
const file = path.join(stateRoot, 'isolated-project-tags.json');

try {
  const store = await import('../lib/project-tags');
  const shared = await import('../lib/project-tags-shared');

  // Defaults are offered, and only persist once something is written.
  const defaults = store.readProjectTags(file);
  assert.deepEqual(defaults.map((tag) => tag.name), ['Technology', 'Learning', 'Work', 'Personal']);
  assert.equal(fs.existsSync(file), false, 'reading writes nothing');

  // Validation.
  const status = (run: () => unknown) => {
    try { run(); } catch (error) { if (error instanceof store.ProjectTagError) return error.status; throw error; }
    return 200;
  };
  assert.equal(status(() => store.createProjectTag({ name: '  ', color: '#112233' }, file)), 400, 'blank name');
  assert.equal(status(() => store.createProjectTag({ name: 'x'.repeat(41), color: '#112233' }, file)), 400, 'long name');
  assert.equal(status(() => store.createProjectTag({ name: 'a\nb', color: '#112233' }, file)), 400, 'control character');
  for (const color of ['red', '#123', '#12345g', 'url(x)', '#112233;']) {
    assert.equal(status(() => store.createProjectTag({ name: 'Bad', color }, file)), 400, `rejects ${color}`);
  }
  assert.equal(status(() => store.createProjectTag({ name: 'technology', color: '#112233' }, file)), 409, 'duplicate name ignores case');

  const created = store.createProjectTag({ name: ' Research ', color: '#AABBCC' }, file);
  assert.equal(created.name, 'Research');
  assert.equal(created.color, '#aabbcc', 'color is normalized');

  // Assignment semantics: undefined keeps, null clears, clearing both forgets.
  assert.deepEqual(store.setProjectTagAssignment('codex', '-a', { tagId: created.id }, file), { tagId: created.id });
  assert.deepEqual(store.setProjectTagAssignment('codex', '-a', { color: '#010203' }, file), { tagId: created.id, color: '#010203' });
  assert.deepEqual(store.setProjectTagAssignment('codex', '-a', { color: null }, file), { tagId: created.id });
  store.setProjectTagAssignment('claude', '-a', { color: '#ffffff' }, file);
  assert.deepEqual(store.readProjectTagAssignments('codex', ['-a'], file), { '-a': { tagId: created.id } }, 'provider scoped');
  assert.deepEqual(store.readProjectTagAssignments('codex', ['-other'], file), {}, 'never lists an unrequested slug');
  assert.equal(status(() => store.setProjectTagAssignment('codex', '-a', { tagId: 'tag:missing' }, file)), 404);
  assert.equal(status(() => store.setProjectTagAssignment('codex', '-a', { tagId: 5 }, file)), 400);
  assert.equal(status(() => store.setProjectTagAssignment('codex', '-a', { color: 'blue' }, file)), 400);
  assert.equal(status(() => store.setProjectTagAssignment('codex', 'a\u0000b', { color: '#000000' }, file)), 400);
  assert.equal(store.readProjectTags(file).find((tag) => tag.id === created.id)?.folderCount, 1);

  // Deleting a tag keeps a folder's own color and forgets a folder with nothing left.
  store.setProjectTagAssignment('codex', '-b', { tagId: created.id, color: '#123456' }, file);
  store.deleteProjectTag(created.id, file);
  assert.deepEqual(store.readProjectTagAssignments('codex', ['-a', '-b'], file), { '-b': { color: '#123456' } });
  assert.equal(status(() => store.deleteProjectTag(created.id, file)), 404);

  // A deleted default stays deleted, even with no tag left.
  for (const tag of store.readProjectTags(file)) store.deleteProjectTag(tag.id, file);
  assert.deepEqual(store.readProjectTags(file), []);

  // Pruning touches one provider's folder.
  store.pruneProjectTagAssignment('codex', '-b', file);
  assert.deepEqual(store.readProjectTagAssignments('codex', ['-b'], file), {});
  assert.deepEqual(store.readProjectTagAssignments('claude', ['-a'], file), { '-a': { color: '#ffffff' } });

  // A corrupt file reads as defaults and is not overwritten by reading.
  fs.writeFileSync(file, '{not json');
  assert.equal(store.readProjectTags(file).length, 4);
  assert.equal(fs.readFileSync(file, 'utf8'), '{not json');
  // Hand-edited rows that are invalid are dropped.
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, tags: [{ id: 't', name: 'T', color: 'red' }, { id: 'u', name: 'U', color: '#000000' }], assignments: [{ provider: 'nope', slug: '-a', color: '#000000' }, { provider: 'codex', slug: '-c', tagId: 't' }, { provider: 'codex', slug: '-d', tagId: 'u' }] }));
  assert.deepEqual(store.readProjectTags(file).map((tag) => tag.id), ['u']);
  assert.deepEqual(store.readProjectTagAssignments('codex', ['-a', '-c', '-d'], file), { '-d': { tagId: 'u' } });

  // Filter and color rules.
  const tags = [{ id: 'x', name: 'X', color: '#111111' }, { id: 'y', name: 'Y', color: '#222222' }];
  const { projectMatchesTagFilter: matches, resolveFolderColor: colorOf, effectiveTagFilter: effective, UNTAGGED_FILTER_ID: untagged } = shared;
  assert.equal(matches({ tagId: 'x' }, [], tags), true, 'no tick shows everything');
  assert.equal(matches({ tagId: 'x' }, ['x', 'y'], tags), true, 'any ticked tag matches');
  assert.equal(matches({ tagId: 'y' }, ['x'], tags), false);
  assert.equal(matches(undefined, ['x'], tags), false);
  assert.equal(matches(undefined, [untagged], tags), true);
  assert.equal(matches({ color: '#333333' }, [untagged], tags), true, 'a color alone is still untagged');
  assert.equal(matches({ tagId: 'gone' }, [untagged], tags), true, 'a dangling tag counts as untagged');
  assert.deepEqual(effective(['x', 'gone', untagged], tags), ['x', untagged]);
  assert.equal(colorOf({ tagId: 'x', color: '#333333' }, tags), '#333333', 'own color wins');
  assert.equal(colorOf({ tagId: 'x' }, tags), '#111111');
  assert.equal(colorOf({ tagId: 'gone' }, tags), null);
  assert.equal(colorOf(undefined, tags), null);
  assert.equal(shared.folderTag({ tagId: 'y', color: '#333333' }, tags)?.name, 'Y', 'its own color keeps the tag name');
  assert.equal(shared.folderTag({ tagId: 'gone' }, tags), undefined);
  assert.equal(shared.folderTag({ color: '#333333' }, tags), undefined);

  assert.equal(shared.TAG_COLOR_SWATCHES[0], '#19e08c', 'the app primary color comes first');
  assert.notEqual(shared.nextTagColor([]), '#19e08c', 'a new tag does not default to the primary color');

  // Routes.
  const tagsRoute = await import('../app/api/project-tags/route');
  const assignmentsRoute = await import('../app/api/project-tags/assignments/route');
  const json = (method: string, body: unknown) => new Request('http://local/api', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const listed = await (await tagsRoute.GET()).json();
  assert.equal(listed.tags.length, 4);
  assert.ok(!JSON.stringify(listed).includes('slug'), 'the tag list names no project');
  const posted = await tagsRoute.POST(json('POST', { name: 'Route', color: '#00ff00' }));
  assert.equal(posted.status, 200);
  const route = (await posted.json()).tags.find((tag: { name: string }) => tag.name === 'Route');
  assert.equal((await tagsRoute.POST(json('POST', { name: 'Route', color: '#00ff00' }))).status, 409);
  assert.equal((await tagsRoute.PATCH(json('PATCH', { id: 'missing', name: 'n' }))).status, 404);
  assert.equal((await assignmentsRoute.PUT(json('PUT', { provider: 'bogus', slug: '-r', color: '#000000' }))).status, 400);
  assert.equal((await assignmentsRoute.POST(json('POST', { provider: 'codex', slugs: 'nope' }))).status, 400);
  assert.equal((await assignmentsRoute.PUT(json('PUT', { provider: 'codex', slug: '-r', tagId: route.id }))).status, 200);
  const read = await (await assignmentsRoute.POST(json('POST', { provider: 'codex', slugs: ['-r'] }))).json();
  assert.deepEqual(read.assignments, { '-r': { tagId: route.id } });
  assert.equal((await tagsRoute.DELETE(json('DELETE', { id: route.id }))).status, 200);
  const mode = fs.statSync(path.join(stateRoot, 'project-tags.json')).mode & 0o777;
  if (process.platform !== 'win32') assert.equal(mode, 0o600, 'the store is owner-only');

  console.log('verify:project-tags passed');
} finally {
  if (previousState === undefined) delete process.env.CORTEX_PROJECT_DIR; else process.env.CORTEX_PROJECT_DIR = previousState;
  fs.rmSync(stateRoot, { recursive: true, force: true });
}
