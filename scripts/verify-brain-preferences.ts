import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-brain-preferences-'));
const previous = process.env.CORTEX_PROJECT_DIR;
process.env.CORTEX_PROJECT_DIR = root;
try {
  const { readBrainPreferences, writeBrainPreferences } = await import('../lib/perspectives/preferences');
  const route = await import('../app/api/perspectives/preferences/route');
  assert.equal(readBrainPreferences().initialized, false);
  assert.deepEqual(writeBrainPreferences({ pinnedIds: ['custom-a', 'custom-b', 'custom-a'], view: 'categories' }, true).pinnedIds, ['custom-a', 'custom-b']);
  assert.deepEqual(writeBrainPreferences({ pinnedIds: ['stale-browser'], view: 'list' }, true).pinnedIds, ['custom-a', 'custom-b'], 'another browser migration must not replace initialized host');
  assert.equal(readBrainPreferences().view, 'categories');
  assert.deepEqual(writeBrainPreferences({ pinnedIds: ['custom-b', 'custom-a'] }).pinnedIds, ['custom-b', 'custom-a']);
  assert.equal(readBrainPreferences().view, 'categories', 'partial patch preserves other fields');
  assert.deepEqual(writeBrainPreferences({ pinnedIds: [] }).pinnedIds, [], 'intentional unpin-all survives');
  for (const patch of [{ pinnedIds: ['../bad'] }, { pinnedIds: Array(101).fill('a') }, { view: 'invalid' }, { extra: true }, { pinnedIds: null }]) {
    assert.throws(() => writeBrainPreferences(patch as never));
  }
  const request = (trusted: boolean, body: unknown) => new Request('http://localhost:3000/api/perspectives/preferences', {
    method: 'PUT', headers: { host: 'localhost:3000', origin: trusted ? 'http://localhost:3000' : 'https://evil.example', 'x-cortex-perspective': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await route.PUT(request(false, { view: 'list' }))).status, 403);
  assert.equal((await route.PUT(request(true, { pinnedIds: ['../bad'] }))).status, 400);
  assert.equal((await route.PUT(request(true, { view: 'list' }))).status, 200);
  assert.equal((await (await route.GET()).json()).view, 'list');
  const { savePerspective } = await import('../lib/perspectives/store');
  const deletion = await import('../app/api/perspectives/[id]/route');
  const brain = savePerspective({ name: 'Preference fixture', summary: 'Fixture', categories: ['thinkers'], domains: [], principles: [], calibration: { question: '', expectedAnswerPoints: [] }, markdown: 'Fixture reasoning.', sources: [] });
  writeBrainPreferences({ pinnedIds: ['keep-me', brain.id] });
  const deleteRequest = new Request(`http://localhost:3000/api/perspectives/${brain.id}`, { method: 'DELETE', headers: { host: 'localhost:3000', origin: 'http://localhost:3000', 'x-cortex-perspective': '1' } });
  assert.equal((await deletion.DELETE(deleteRequest, { params: Promise.resolve({ id: brain.id }) })).status, 200);
  assert.deepEqual(readBrainPreferences().pinnedIds, ['keep-me'], 'HTTP delete removes only its pin from shared host state');
  const file = path.join(root, 'brain-preferences.json');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fs.writeFileSync(file, '{broken');
  assert.throws(() => readBrainPreferences(), 'corrupt state must not trigger stale migration');
  assert.equal((await route.GET()).status, 500);
  console.log('Brain preferences: migration, authoritative readback, ordering, validation and intent boundary passed.');
} finally {
  if (previous === undefined) delete process.env.CORTEX_PROJECT_DIR;
  else process.env.CORTEX_PROJECT_DIR = previous;
  fs.rmSync(root, { recursive: true, force: true });
}
