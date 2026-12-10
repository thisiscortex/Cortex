import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-brain-domain-'));
const previous = process.env.CORTEX_PROJECT_DIR;
process.env.CORTEX_PROJECT_DIR = root;
try {
  const store = await import('../lib/perspectives/store');
  const { controlBrains } = await import('../lib/cortex-tools/brains');
  const { validateCortexTool } = await import('../lib/cortex-tools/contract');
  const { readBrainPreferences, writeBrainPreferences } = await import('../lib/perspectives/preferences');
  const { setScopedSessionSettings } = await import('../lib/session-settings');
  const { resolvePerspectiveForTurn } = await import('../lib/perspectives/resolve');
  const authority = { sessionId: 'domain-fixture', turnId: 'fixture-turn', isActive: () => true };
  const call = async (tool: string, args: Record<string, unknown> = {}, active = authority) => {
    const validated = validateCortexTool({ tool, arguments: args });
    return await controlBrains(validated.tool, validated.args, active) as any;
  };
  const oldMarkdown = 'Original fixture reasoning: compare evidence and test assumptions.';
  const transcript = 'Source fixture keeps original evidence. '.repeat(30);
  const create = (name: string) => store.savePerspective({ name, summary: `Domain fixture ${name}`, categories: ['thinkers'], domains: ['Fixture reasoning'], principles: [{ title: 'Evidence', description: 'Test claims', evidenceSourceIds: ['fixture-source'] }], calibration: { question: 'How?', expectedAnswerPoints: ['Test'] }, markdown: oldMarkdown, sources: [{ id: 'fixture-source', kind: 'manual', title: 'Fixture source', transcript }] });
  const first = create('Domain Alpha');
  const second = create('Domain Beta');
  const page = await call('brain_list', { query: 'Domain fixture', category: 'thinkers', builtIn: false, limit: 1, offset: 1 });
  assert.equal(page.total, 2);
  assert.equal(page.brains.length, 1);
  assert.ok([first.id, second.id].includes(page.brains[0].id));
  assert.equal((await call('brain_list', { query: 'Domain Alpha', builtIn: false })).total, 1);
  assert.equal((await call('brain_list', { category: 'investors', builtIn: false })).total, 0);
  assert.equal('markdown' in page.brains[0], false, 'list is metadata only');
  const detail = await call('brain_read', { id: first.id });
  assert.equal(detail.sources.length, 1);
  assert.equal('transcriptFile' in detail.sources[0], false);
  assert.equal(JSON.stringify(detail).includes(root), false);
  assert.equal(detail.markdown, oldMarkdown);

  const copied = (await call('brain_duplicate', { id: first.id, name: 'Domain Copy' })).perspective;
  assert.notEqual(copied.id, first.id);
  assert.equal(copied.revision, 1);
  assert.equal(store.readPerspectiveSourceTranscripts(copied.id)[0].transcript, transcript.trim());
  assert.ok(readBrainPreferences().pinnedIds.includes(copied.id));
  const builtIn = store.listPerspectives().find(row => row.builtIn)!;
  assert.ok(builtIn, 'bundled default fixture exists');
  const defaultCopy = (await call('brain_duplicate', { id: builtIn.id, name: 'Domain Default Copy' })).perspective;
  assert.equal(!!defaultCopy.builtIn, false);
  const corpus = fs.readFileSync(path.join(process.cwd(), 'public/default-perspectives/brains', `${builtIn.id.slice('brain-'.length)}.md`), 'utf8');
  const copiedSources = store.readPerspectiveSourceTranscripts(defaultCopy.id);
  assert.ok(copiedSources.length > 0);
  const digest = (text: string) => createHash('sha256').update(text.replace(/\s/g, '')).digest('hex');
  assert.equal(digest(copiedSources.map(row => row.transcript).join('')), digest(corpus), 'default copy preserves full corpus content apart from normalized source whitespace');

  await assert.rejects(call('brain_update', { id: builtIn.id, revision: builtIn.revision, name: 'Changed' }), /read-only/);
  await assert.rejects(call('brain_delete', { id: builtIn.id }), /read-only/);
  assert.throws(() => validateCortexTool({ tool: 'brain_update', arguments: { id: first.id, revision: 1, builtIn: true } }), /Unexpected/);
  const identity = { provider: 'codex' as const, providerHomeKey: 'fixture-home', sessionId: 'archived-fixture' };
  setScopedSessionSettings(identity, { perspectiveRef: { id: first.id, revision: 1 } });
  const updated = (await call('brain_update', { id: first.id, revision: 1, name: 'Domain Alpha Revised', markdown: 'Revised fixture reasoning.' })).perspective;
  assert.equal(updated.revision, 2);
  assert.equal(store.readPerspective(first.id)?.markdown, 'Revised fixture reasoning.');
  assert.equal(store.readPerspective(first.id, 1)?.markdown, oldMarkdown);
  const resolved = resolvePerspectiveForTurn(identity);
  assert.equal(resolved.perspective?.revision, 1);
  assert.ok(resolved.systemPrompt.includes(oldMarkdown));
  assert.ok(!resolved.systemPrompt.includes('Revised fixture reasoning.'));
  await assert.rejects(call('brain_update', { id: first.id, revision: 1, name: 'Stale' }), /revision/);

  assert.equal((await call('brain_avatar_get', { id: first.id })).available, false);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7S8AAAAASUVORK5CYII=', 'base64');
  await call('brain_avatar_set', { id: first.id, mimeType: 'image/png', dataBase64: png.toString('base64') });
  const avatar = await call('brain_avatar_get', { id: first.id });
  assert.equal(avatar.available, true);
  assert.equal(avatar.mimeType, 'image/png');
  assert.equal(avatar.bytes, png.length);
  assert.equal(avatar.url, `/api/perspectives/${first.id}/avatar`);
  assert.ok(!JSON.stringify(avatar).includes(root));
  await assert.rejects(call('brain_avatar_set', { id: first.id, mimeType: 'image/jpeg', dataBase64: png.toString('base64') }), /Avatar/);

  writeBrainPreferences({ pinnedIds: [first.id, copied.id, second.id] });
  await call('brain_delete', { id: copied.id });
  assert.equal(store.readPerspective(copied.id), null);
  assert.deepEqual(readBrainPreferences().pinnedIds, [first.id, second.id]);
  const outside = path.join(root, 'outside-fixture');
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(root, 'perspectives', 'symlink-fixture'));
  await assert.rejects(call('brain_read', { id: 'symlink-fixture' }), /directory/);
  await assert.rejects(call('brain_duplicate', { id: 'symlink-fixture' }), /directory/);
  assert.deepEqual(fs.readdirSync(outside), []);
  const dead = { ...authority, isActive: () => false };
  for (const [tool, args] of [
    ['brain_build_start', { requestId: 'denied', kind: 'manual', categories: ['thinkers'], sources: [{ title: 'Fixture', transcript }] }],
    ['brain_build_status', { jobId: 'unowned-fixture' }],
    ['brain_build_cancel', { jobId: 'unowned-fixture' }],
  ] as const) await assert.rejects(call(tool, args, dead), /turn ended/);
  await assert.rejects(call('brain_build_status', { jobId: 'unowned-fixture' }), /not found/);
  const { createBrainBuildJobs } = await import('../lib/perspectives/jobs');
  const previousJobs = globalThis.__cortexBrainBuildJobs;
  try {
    // Inject an isolated executor that cannot invoke inference or publish.
    const jobs = createBrainBuildJobs(async () => { throw new Error('Fixture executor only.'); });
    globalThis.__cortexBrainBuildJobs = jobs;
    const operation = jobs.start(authority, { requestId: 'owner-fixture', kind: 'manual', name: 'Fixture', categories: ['thinkers'], sources: [{ title: 'Fixture source', transcript }] });
    const owned = await call('brain_build_status', { jobId: operation.jobId });
    assert.equal(owned.operation.jobId, operation.jobId);
    await assert.rejects(call('brain_build_status', { jobId: operation.jobId }, { ...authority, sessionId: 'different-session' }), /not found/);
    await assert.rejects(call('brain_build_cancel', { jobId: operation.jobId }, { ...authority, sessionId: 'different-session' }), /not found/);
  } finally {
    globalThis.__cortexBrainBuildJobs = previousJobs;
  }
  const unicode = store.savePerspective({ name: 'Unicode fixture', summary: 'Byte budget', categories: ['thinkers'], domains: [], principles: [], calibration: { question: 'Why?', expectedAnswerPoints: [] }, markdown: 'Café 🧠 '.repeat(10000), sources: [{ id: 'unicode', kind: 'manual', title: 'Accented source', transcript: 'Source Café 🧠 '.repeat(20000) }] });
  const unicodeRead = store.readPerspective(unicode.id)!;
  assert.ok(unicodeRead, 'UTF-8 truncation keeps saved Brain readable');
  assert.ok(Buffer.byteLength(unicodeRead.markdown) <= 32 * 1024);
  assert.ok(!unicodeRead.markdown.includes('\uFFFD'), 'UTF-8 cutoff never splits a code point');
  const unicodeSource = store.readPerspectiveSourceTranscripts(unicode.id)[0].transcript;
  assert.ok(Buffer.byteLength(unicodeSource) <= 128 * 1024);
  assert.ok(!unicodeSource.includes('\uFFFD'));
  console.log('Brain domain: CRUD, pagination, provenance, corpus duplication, archived selection, avatars, preferences and authority checks passed.');
} finally {
  if (previous === undefined) delete process.env.CORTEX_PROJECT_DIR;
  else process.env.CORTEX_PROJECT_DIR = previous;
  fs.rmSync(root, { recursive: true, force: true });
}
