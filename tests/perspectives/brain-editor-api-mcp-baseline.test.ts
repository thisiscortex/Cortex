// Baseline only. Run this file in its own Bun process: the store/job/session
// boundary mocks change Bun's process module cache. No filesystem/network/model
// execution or real owner-state mutation is performed. Do not run concurrently.
// @ts-expect-error bun:test types are supplied by the isolated Bun runtime.
import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import type { PerspectiveManifest, PerspectiveSource } from '../../lib/perspectives/types';

type Stored = { manifest: PerspectiveManifest; markdown: string; sources: Array<PerspectiveSource & { transcript?: string }> };
type UpdatePatch = { name?: string; summary?: string; categories?: PerspectiveManifest['categories']; domains?: string[]; markdown?: string };
type SourceText = Omit<PerspectiveSource, 'transcriptFile' | 'chars'> & { transcript: string };
const base: PerspectiveManifest = {
  schemaVersion: 1, id: 'editor-custom', name: 'Editor fixture', summary: 'Source-backed fixture', revision: 7,
  createdAt: '2026-11-16T00:00:00Z', updatedAt: '2026-11-16T00:00:00Z', sourceCount: 1,
  categories: ['thinkers'], domains: ['testing'], principles: [{ title: 'Evidence', description: 'Compare evidence', evidenceSourceIds: ['source-one'] }],
  calibration: { question: 'Why?', expectedAnswerPoints: ['Test the assumption'] }, avatarFile: 'avatar.png', avatarVersion: 2,
};
const copy: PerspectiveManifest = { ...base, id: 'editor-copy', name: 'Editable copy', revision: 1 };
let stored: Stored | null;
let updateFailure: Error | undefined;
let duplicateFailure: Error | undefined;
let updated: PerspectiveManifest;
let avatar: { bytes: Uint8Array; mimeType: string; builtIn: boolean } | null;
let avatarResult: PerspectiveManifest | null;
let sources: SourceText[];
let pinnedIds: string[];
const reads: string[] = [];
const updates: Array<{ id: string; revision: number; patch: UpdatePatch }> = [];
const duplicates: Array<{ id: string; name?: string; revision?: number }> = [];
const avatarWrites: Array<{ id: string; avatar: { bytes: Uint8Array; mimeType: string } }> = [];
const sourceReads: string[] = [];
const preferenceWrites: Array<{ pinnedIds: string[] }> = [];
const starts: Array<{ authority: Record<string, unknown>; args: Record<string, unknown> }> = [];
const job = { jobId: 'editor-rebuild-job', requestId: 'editor-rebuild', source: 'mcp', kind: 'build', status: 'queued', phase: 'queued', createdAt: 1, updatedAt: 1 };
const unexpected = () => { throw new Error('Unrelated boundary must not run in an editor contract baseline.'); };

let editorFailure: Error | undefined;
const editorReads: Array<Record<string, unknown>> = [];
const editorWrites: Array<Record<string, unknown>> = [];
const files = [
  { id: 'perspective.md', name: 'perspective.md', kind: 'markdown', writable: true, bytes: 36 },
  { id: 'manifest.json', name: 'manifest.json', kind: 'json', writable: false, bytes: 300 },
  { id: 'sources.json', name: 'sources.json', kind: 'json', writable: false, bytes: 200 },
  { id: 'transcript:0', name: 'Source one', kind: 'transcript', writable: true, bytes: 240, sourceId: 'source-one', chars: 240 },
];
let edited = false;
const editorListing = () => ({ perspective: stored?.manifest ?? base, files, sourcesEdited: edited });
mock.module('../../lib/perspectives/editor', () => ({
  readBrainEditor: (args: Record<string, unknown>) => {
    editorReads.push(args);
    if (editorFailure) throw editorFailure;
    if (!args.fileId) return editorListing();
    const content = args.fileId === 'perspective.md' ? stored!.markdown : sources[0].transcript;
    const offset = Number(args.offset || 0), limit = Number(args.limit || 16384);
    return { ...editorListing(), file: { id: args.fileId, content: content.slice(offset, offset + limit), offset, nextOffset: offset + limit < content.length ? offset + limit : null, totalChars: content.length } };
  },
  writeBrainEditor: (args: Record<string, unknown>, options?: { isActive?: () => boolean }) => {
    editorWrites.push(args);
    if (editorFailure) throw editorFailure;
    if (options?.isActive && !options.isActive()) throw Object.assign(new Error('Editor authority expired.'), { status: 403 });
    stored!.manifest = { ...stored!.manifest, revision: stored!.manifest.revision + 1 };
    if (args.fileId === 'perspective.md') stored!.markdown = args.content as string;
    else { sources[0] = { ...sources[0], transcript: args.content as string }; edited = true; }
    return editorListing();
  },
}));
mock.module('../../lib/perspectives/store', () => ({
  listPerspectives: () => stored ? [stored.manifest] : [],
  readPerspective: (id: string) => { reads.push(id); return stored?.manifest.id === id ? stored : null; },
  updatePerspective: (id: string, revision: number, patch: UpdatePatch) => { updates.push({ id, revision, patch }); if (updateFailure) throw updateFailure; return updated; },
  duplicatePerspective: (id: string, name?: string, revision?: number) => { duplicates.push({ id, name, ...(revision === undefined ? {} : { revision }) }); if (duplicateFailure) throw duplicateFailure; return copy; },
  deletePerspective: unexpected,
  readPerspectiveAvatar: () => avatar,
  savePerspectiveAvatar: (id: string, value: { bytes: Uint8Array; mimeType: string }) => { avatarWrites.push({ id, avatar: value }); return avatarResult; },
  readPerspectiveSourceTranscripts: (id: string) => { sourceReads.push(id); return sources; },
}));
mock.module('../../lib/perspectives/preferences', () => ({
  readBrainPreferences: () => ({ version: 1, initialized: true, pinnedIds, view: 'list' }),
  writeBrainPreferences: (patch: { pinnedIds: string[] }) => { preferenceWrites.push(patch); pinnedIds = patch.pinnedIds; return { version: 1, initialized: true, ...patch, view: 'list' }; },
}));
mock.module('../../lib/perspectives/jobs', () => ({
  startBrainBuild: (authority: Record<string, unknown>, args: Record<string, unknown>) => {
    // Capture what the real handler supplies at the job boundary, without a job executor.
    starts.push({ authority, args: JSON.parse(JSON.stringify(args)) }); return job;
  },
  startPreparedBrainBuild: (authority: Record<string, unknown>, requestId: string, prepared: { input: Record<string, unknown>; origin: { id: string; revision: number; sourceIds: string[] } }) => {
    starts.push({ authority, args: JSON.parse(JSON.stringify({ requestId, ...prepared.input })) }); return job;
  },
  startBrainMedia: unexpected, readBrainBuild: unexpected, listBrainBuilds: unexpected, cancelBrainBuild: unexpected,
}));
mock.module('../../lib/perspectives/session', () => ({ readBrainSelection: unexpected, setBrainSelection: unexpected }));
mock.module('../../lib/perspectives/job-owner', () => ({ brainJobOwnerKey: (provider: string, sessionId: string) => `${provider}:${sessionId}` }));
mock.module('../../lib/turn-control-registry', () => ({ activeTurnSnapshot: () => null }));
const { validateCortexTool } = await import('../../lib/cortex-tools/contract');
const { controlBrains } = await import('../../lib/cortex-tools/brains');
const editorRoute = await import('../../app/api/perspectives/[id]/editor/route');
const { SUBAGENT_CORTEX_TOOLS } = await import('../../lib/session-delegation/children');
const savedFetch = globalThis.fetch;
const forbiddenFetch = mock(async () => { throw new Error('Editor baseline must not use the network.'); });
globalThis.fetch = forbiddenFetch as typeof fetch;
afterAll(() => { globalThis.fetch = savedFetch; expect(forbiddenFetch).not.toHaveBeenCalled(); });
beforeEach(() => {
  stored = { manifest: { ...base }, markdown: '# Current reasoning\nCompare evidence.', sources: [{ id: 'source-one', kind: 'manual', title: 'Source one', url: 'https://example.com/evidence', transcriptFile: 'transcripts/private-source.txt', chars: 240, transcript: 'PRIVATE_TRANSCRIPT_NOT_FOR_MCP_READ' }] };
  updated = { ...base, revision: 8, name: 'Updated fixture' };
  updateFailure = undefined; duplicateFailure = undefined;
  avatar = { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), mimeType: 'image/png', builtIn: false };
  avatarResult = { ...base, avatarVersion: 3 };
  sources = [{ id: 'source-one', kind: 'manual', title: 'Source one', url: 'https://example.com/evidence', transcript: 'Compare evidence before scaling. '.repeat(10) }];
  pinnedIds = ['pinned-existing'];
  editorFailure = undefined; edited = false; editorReads.length = 0; editorWrites.length = 0;
  reads.length = 0; updates.length = 0; duplicates.length = 0; avatarWrites.length = 0;
  sourceReads.length = 0; preferenceWrites.length = 0; starts.length = 0;
});
const authority = { sessionId: 'editor-session', turnId: 'editor-turn', provider: 'codex' as const, isActive: () => true };
const validate = (tool: string, args: Record<string, unknown>) => validateCortexTool({ tool, arguments: args });
const call = (tool: string, args: Record<string, unknown>, active = true) => {
  const parsed = validate(tool, args);
  return controlBrains(parsed.tool, parsed.args, { ...authority, isActive: () => active });
};

// These tests characterize the real validator/handler. Store atomicity, actual
// byte/signature checks and corpus cloning belong to the separate store baseline.
describe('existing editor-related MCP read and mutation envelope', () => {
  test('brain_read returns profile/Markdown/provenance while excluding source paths and transcript contents', async () => {
    const result = await call('brain_read', { id: base.id });
    expect(result).toEqual({ perspective: stored!.manifest, markdown: stored!.markdown, sources: [{ id: 'source-one', kind: 'manual', title: 'Source one', url: 'https://example.com/evidence', chars: 240 }] });
    expect(JSON.stringify(result)).not.toContain('private-source.txt');
    expect(JSON.stringify(result)).not.toContain('PRIVATE_TRANSCRIPT_NOT_FOR_MCP_READ');
  });
  test('missing read ID becomes the explicit 404 domain error', async () => {
    stored = null;
    await expect(call('brain_read', { id: base.id })).rejects.toMatchObject({ code: 'brain_not_found', status: 404 });
  });
  test.each(['../outside', '/absolute/path', 'https://example.com/brain', ''])('rejects non-ID read input: %s', (id: string) => {
    expect(() => validate('brain_read', { id })).toThrow();
  });
  test('forwards only the typed patch and exact optimistic revision, and returns the store revision', async () => {
    const patch = { name: 'Updated fixture', summary: 'New evidence summary', categories: ['operators'], domains: ['operations'], markdown: '# Updated reasoning\nTest first.' };
    expect(await call('brain_update', { id: base.id, revision: 7, ...patch })).toEqual({ perspective: updated });
    expect(updates).toEqual([{ id: base.id, revision: 7, patch }]);
    expect(preferenceWrites).toEqual([]);
    expect(starts).toEqual([]);
  });
  test.each([{ id: 'editor-custom', name: 'Missing revision' }, { id: 'editor-custom', revision: 7 }])('requires revision and at least one editable field: %j', (args: Record<string, unknown>) => {
    expect(() => validate('brain_update', args)).toThrow();
  });
  test.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])('rejects invalid revision %s', (revision: number) => {
    expect(() => validate('brain_update', { id: base.id, revision, name: 'Updated' })).toThrow();
  });
  test.each(['filePath', 'sources', 'principles', 'builtIn'])('rejects non-editable/unknown update field %s', (field: string) => {
    expect(() => validate('brain_update', { id: base.id, revision: 7, name: 'Updated', [field]: field === 'builtIn' ? false : 'fixture' })).toThrow();
  });
  test('accepts current character limits at the MCP boundary', () => {
    const args = { id: base.id, revision: 7, name: 'n'.repeat(100), summary: 's'.repeat(500), markdown: 'm'.repeat(32768), domains: Array.from({ length: 20 }, () => 'd'.repeat(200)) };
    expect(validate('brain_update', args).args).toEqual(args);
  });
  test.each([
    ['name', 'n'.repeat(101)], ['summary', 's'.repeat(501)], ['markdown', 'm'.repeat(32769)],
    ['domains', Array.from({ length: 21 }, () => 'domain')], ['categories', []], ['categories', ['unknown']],
  ])('rejects an invalid update limit/value for %s', (field: string, value: unknown) => {
    expect(() => validate('brain_update', { id: base.id, revision: 7, name: 'Updated', [field]: value })).toThrow();
  });
  test('propagates the store stale-revision conflict as 409 without starting a rebuild', async () => {
    updateFailure = Object.assign(new Error('Brain revision is no longer available.'), { status: 409 });
    await expect(call('brain_update', { id: base.id, revision: 6, name: 'Updated' })).rejects.toMatchObject({ code: 'brain_operation_failed', status: 409, message: 'Brain revision is no longer available.' });
    expect(starts).toEqual([]);
  });
  test('preserves the store immutable-default 409 contract', async () => {
    updateFailure = Object.assign(new Error('Default Brains are read-only.'), { status: 409 });
    await expect(call('brain_update', { id: 'brain-default', revision: 1, name: 'Changed' })).rejects.toMatchObject({ status: 409, message: 'Default Brains are read-only.' });
  });
  test('redacts coded filesystem failures instead of returning private paths', async () => {
    updateFailure = Object.assign(new Error('/private/owner/secret/manifest.json could not be written'), { code: 'EIO' });
    await expect(call('brain_update', { id: base.id, revision: 7, name: 'Updated' })).rejects.toMatchObject({ code: 'brain_operation_failed', status: 400, message: 'The Brain operation failed.' });
  });
});

describe('existing default clone, avatar and rebuild seams', () => {
  test('duplicates a default through the store clone seam, returns a fresh custom manifest and auto-pins it', async () => {
    stored = { ...stored!, manifest: { ...base, id: 'brain-default', builtIn: true, revision: 1 } };
    expect(await call('brain_duplicate', { id: 'brain-default', name: 'Editable copy' })).toEqual({ perspective: copy });
    expect(duplicates).toEqual([{ id: 'brain-default', name: 'Editable copy' }]);
    expect(stored.manifest.builtIn).toBe(true);
    expect(preferenceWrites).toEqual([{ pinnedIds: ['pinned-existing', 'editor-copy'] }]);
    expect(updates).toEqual([]);
  });
  test('duplicate without a name preserves the existing store default-name decision', async () => {
    await call('brain_duplicate', { id: base.id });
    expect(duplicates).toEqual([{ id: base.id, name: undefined }]);
  });
  test('duplicate propagates a missing-artifact 404 from the store', async () => {
    duplicateFailure = Object.assign(new Error('Brain not found.'), { status: 404 });
    await expect(call('brain_duplicate', { id: base.id })).rejects.toMatchObject({ status: 404 });
    expect(preferenceWrites).toEqual([]);
  });
  test('avatar read returns only a safe same-origin URL and bounded metadata, not binary data', async () => {
    const result = await call('brain_avatar_get', { id: base.id });
    expect(result).toEqual({ id: base.id, available: true, url: '/api/perspectives/editor-custom/avatar', mimeType: 'image/png', bytes: 4, version: 2 });
    expect(result).not.toHaveProperty('dataBase64');
    expect(result).not.toHaveProperty('filePath');
  });
  test('an existing Brain without an avatar returns available false and null URL', async () => {
    avatar = null;
    expect(await call('brain_avatar_get', { id: base.id })).toMatchObject({ id: base.id, available: false, url: null });
  });
  test('avatar replacement decodes bytes and forwards only validated typed input to the store', async () => {
    const dataBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
    expect(await call('brain_avatar_set', { id: base.id, mimeType: 'image/png', dataBase64 })).toEqual({ perspective: avatarResult });
    expect(avatarWrites).toHaveLength(1);
    expect(avatarWrites[0]).toEqual({ id: base.id, avatar: { bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47]), mimeType: 'image/png' } });
  });
  test('a store-rejected avatar is surfaced as invalid-avatar, never success', async () => {
    avatarResult = null;
    await expect(call('brain_avatar_set', { id: base.id, mimeType: 'image/png', dataBase64: Buffer.from('not-an-image').toString('base64') })).rejects.toMatchObject({ code: 'brain_invalid_avatar', status: 400 });
  });
  test.each(['image/svg+xml', 'image/gif', 'text/plain'])('avatar schema rejects unsupported MIME %s', (mimeType: string) => {
    expect(() => validate('brain_avatar_set', { id: base.id, mimeType, dataBase64: 'aGVsbG8=' })).toThrow();
  });
  test('avatar schema bounds encoded input and forbids path substitution', () => {
    const maximum = Buffer.alloc(1024 * 1024).toString('base64');
    expect(validate('brain_avatar_set', { id: base.id, mimeType: 'image/png', dataBase64: maximum }).args.dataBase64).toBe(maximum);
    expect(() => validate('brain_avatar_set', { id: base.id, mimeType: 'image/png', dataBase64: maximum + 'AAAA' })).toThrow();
    expect(() => validate('brain_avatar_set', { id: base.id, mimeType: 'image/png', dataBase64: 'aGVsbG8=', filePath: '/private/source.png' })).toThrow();
  });
  test('rebuild uses the current name/categories and exact saved source snapshot to create a separate job', async () => {
    const result = await call('brain_rebuild_start', { id: base.id, requestId: 'editor-rebuild' });
    expect(result).toEqual({ operation: job });
    expect(sourceReads).toEqual([base.id]);
    expect(starts).toHaveLength(1);
    expect(starts[0].authority).toMatchObject({ sessionId: authority.sessionId, turnId: authority.turnId, provider: 'codex', ownerKey: 'codex:editor-session', source: 'mcp' });
    expect(typeof starts[0].authority.isActive).toBe('function');
    expect(starts[0].args).toEqual({ requestId: 'editor-rebuild', kind: 'manual', name: base.name, categories: ['thinkers'], sources });
    expect(updates).toEqual([]);
    expect(preferenceWrites).toEqual([]);
  });
  test('missing saved source transcripts make rebuilding an explicit 409, including defaults', async () => {
    stored = { ...stored!, manifest: { ...base, id: 'brain-default', builtIn: true } };
    sources = [];
    await expect(call('brain_rebuild_start', { id: 'brain-default', requestId: 'editor-rebuild' })).rejects.toMatchObject({ code: 'brain_no_sources', status: 409 });
    expect(starts).toEqual([]);
  });
  test('rebuild rejects extra proposed source/file fields rather than accepting arbitrary file edits', () => {
    expect(() => validate('brain_rebuild_start', { id: base.id, requestId: 'editor-rebuild', sources })).toThrow();
    expect(() => validate('brain_rebuild_start', { id: base.id, requestId: 'editor-rebuild', filePath: '/private/source.md' })).toThrow();
  });
  test.each([
    ['brain_read', { id: base.id }], ['brain_update', { id: base.id, revision: 7, name: 'Updated' }],
    ['brain_duplicate', { id: base.id }], ['brain_avatar_get', { id: base.id }],
    ['brain_rebuild_start', { id: base.id, requestId: 'editor-rebuild' }],
  ])('expired turn blocks %s before store/job work', async (name: string, args: Record<string, unknown>) => {
    await expect(call(name, args, false)).rejects.toMatchObject({ code: 'turn_ended', status: 403 });
    expect(reads).toEqual([]); expect(updates).toEqual([]); expect(duplicates).toEqual([]); expect(starts).toEqual([]);
  });
  test('delegated children retain reads but cannot update, clone, replace avatars or rebuild', () => {
    expect(SUBAGENT_CORTEX_TOOLS.has('brain_read')).toBe(true);
    expect(SUBAGENT_CORTEX_TOOLS.has('brain_avatar_get')).toBe(true);
    for (const name of ['brain_update', 'brain_duplicate', 'brain_avatar_set', 'brain_rebuild_start', 'brain_editor_read', 'brain_editor_save']) expect(SUBAGENT_CORTEX_TOOLS.has(name)).toBe(false);
  });
});

const origin = 'http://localhost:3100';
const context = (id = base.id) => ({ params: Promise.resolve({ id }) });
const editorRequest = (method: string, value: unknown, trusted = true, url = `${origin}/api/perspectives/${base.id}/editor`) => new Request(url, {
  method, headers: { 'Content-Type': 'application/json', host: 'localhost:3100', origin, ...(trusted ? { 'x-cortex-perspective': '1' } : {}) }, body: JSON.stringify(value),
});

test('editor HTTP mutation shares optimistic revision validation and loopback intent without requiring an active agent turn', async () => {
  const payload = { action: 'metadata', revision: 7, name: 'Updated fixture' };
  expect((await editorRoute.POST(editorRequest('POST', payload, false), context())).status).toBe(403);
  const response = await editorRoute.POST(editorRequest('POST', payload), context());
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(await response.json()).toEqual({ perspective: updated });
  expect(updates).toEqual([{ id: base.id, revision: 7, patch: { name: 'Updated fixture' } }]);
});
test('editor reads logical Markdown/transcript files through bounded ID-owned descriptors rather than arbitrary filesystem paths', async () => {
  const response = await editorRoute.GET(new Request(`${origin}/api/perspectives/${base.id}/editor?revision=7&fileId=transcript%3A0&offset=10&limit=20`), context());
  expect(response.status).toBe(200);
  const value = await response.json();
  expect(value.files).toEqual(files);
  expect(value.file).toEqual({ id: 'transcript:0', content: sources[0].transcript.slice(10, 30), offset: 10, nextOffset: 30, totalChars: sources[0].transcript.length });
  expect(editorReads).toEqual([{ id: base.id, revision: 7, fileId: 'transcript:0', offset: 10, limit: 20 }]);
  expect((await editorRoute.GET(new Request(`${origin}/api/perspectives/${base.id}/editor?fileId=..%2Fsecret.txt`), context())).status).toBe(400);
});
test('editor persists transcript/source changes and rebuild uses the resulting explicit source snapshot', async () => {
  const content = 'Updated source evidence and a reversible experiment. '.repeat(10);
  const save = await editorRoute.PUT(editorRequest('PUT', { revision: 7, fileId: 'transcript:0', content }), context());
  expect(save.status).toBe(200);
  expect((await save.json()).sourcesEdited).toBe(true);
  expect(editorWrites).toEqual([{ id: base.id, revision: 7, fileId: 'transcript:0', content }]);
  await call('brain_rebuild_start', { id: base.id, revision: 8, requestId: 'editor-rebuild', sourceIds: ['source-one'] });
  expect(starts[0].args.sources).toEqual([{ ...sources[0], transcript: content }]);
  expect(updates).toEqual([]);
});
test('editor offers clone-first customization of immutable bundled defaults without changing the original or another session selection', async () => {
  stored = { ...stored!, manifest: { ...base, id: 'brain-default', builtIn: true, revision: 1 } };
  const clone = await editorRoute.POST(editorRequest('POST', { action: 'clone', revision: 1, name: 'Editable copy' }), context('brain-default'));
  expect(clone.status).toBe(201);
  expect(await clone.json()).toEqual({ perspective: copy });
  expect(duplicates).toEqual([{ id: 'brain-default', name: 'Editable copy', revision: 1 }]);
  expect(stored.manifest.builtIn).toBe(true);
  expect(preferenceWrites).toEqual([{ pinnedIds: ['pinned-existing', copy.id] }]);
  expect(starts).toEqual([]);
});

describe('editor HTTP/MCP guards', () => {
  test('MCP lists descriptors and saves exactly one logical file with an active authority', async () => {
    expect(await call('brain_editor_read', { id: base.id })).toEqual(editorListing());
    const result = await call('brain_editor_save', { id: base.id, revision: 7, fileId: 'perspective.md', content: '# Edited reasoning' });
    if (!result.perspective) throw new Error('Editor save must return its saved perspective.');
    expect(result.perspective.revision).toBe(8);
    expect(editorWrites).toEqual([{ id: base.id, revision: 7, fileId: 'perspective.md', content: '# Edited reasoning' }]);
  });
  test('editor MCP does not accept arbitrary paths, batches, missing revisions or oversized pages', () => {
    for (const args of [
      { id: base.id, fileId: '/private/source.md' }, { id: base.id, fileId: 'transcript:0', limit: 16385 },
      { id: base.id, offset: 1 }, { id: base.id, fileId: 'transcript:-1' },
    ]) expect(() => validate('brain_editor_read', args)).toThrow();
    for (const args of [
      { id: base.id, fileId: 'perspective.md', content: 'Edited' },
      { id: base.id, revision: 7, fileId: 'perspective.md', content: 'Edited', files: [] },
      { id: base.id, revision: 7, fileId: 'perspective.md', content: 'x'.repeat(131073) },
    ]) expect(() => validate('brain_editor_save', args)).toThrow();
  });
  test.each(['PUT', 'POST'])('untrusted %s is rejected before editor/store work', async (method: string) => {
    const request = editorRequest(method, { revision: 7, fileId: 'perspective.md', content: 'Edited', action: 'metadata' }, false);
    const response = method === 'PUT' ? await editorRoute.PUT(request, context()) : await editorRoute.POST(request, context());
    expect(response.status).toBe(403);
    expect(editorWrites).toEqual([]); expect(updates).toEqual([]); expect(duplicates).toEqual([]);
  });
  test('wrong-origin mutation is rejected despite an intent header', async () => {
    const request = new Request(`${origin}/api/perspectives/${base.id}/editor`, { method: 'PUT', headers: { host: 'localhost:3100', origin: 'https://example.com', 'x-cortex-perspective': '1', 'content-type': 'application/json' }, body: JSON.stringify({ revision: 7, fileId: 'perspective.md', content: 'Edited' }) });
    expect((await editorRoute.PUT(request, context())).status).toBe(403);
    expect(editorWrites).toEqual([]);
  });
  test('malformed JSON and route-ID overrides fail before save', async () => {
    const malformed = editorRequest('PUT', {});
    const request = new Request(malformed.url, { method: 'PUT', headers: malformed.headers, body: '{broken' });
    expect((await editorRoute.PUT(request, context())).status).toBe(400);
    expect((await editorRoute.PUT(editorRequest('PUT', { id: 'other-brain', revision: 7, fileId: 'perspective.md', content: 'Edited' }), context())).status).toBe(400);
    expect(editorWrites).toEqual([]);
  });
  test('conflict response preserves 409 and never reports success', async () => {
    editorFailure = Object.assign(new Error('Brain revision is no longer available.'), { status: 409 });
    const response = await editorRoute.PUT(editorRequest('PUT', { revision: 6, fileId: 'perspective.md', content: 'Dirty text' }), context());
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Brain revision is no longer available.' });
  });
  test('readonly descriptor/default rejection remains a domain error', async () => {
    editorFailure = Object.assign(new Error('This Brain file is read-only.'), { status: 409 });
    expect((await editorRoute.PUT(editorRequest('PUT', { revision: 7, fileId: 'manifest.json', content: '{}' }), context())).status).toBe(409);
  });
  test('read query rejects duplicate/unknown fields and non-integer offsets', async () => {
    for (const query of ['fileId=perspective.md&fileId=sources.json', 'path=source.md', 'fileId=perspective.md&offset=-1', 'fileId=perspective.md&limit=1.5']) {
      expect((await editorRoute.GET(new Request(`${origin}/api/perspectives/${base.id}/editor?${query}`), context())).status).toBe(400);
    }
    expect(editorReads).toEqual([]);
  });
  test('aborted request fails before reading or publishing', async () => {
    const controller = new AbortController(); controller.abort();
    const get = new Request(`${origin}/api/perspectives/${base.id}/editor`, { signal: controller.signal });
    expect((await editorRoute.GET(get, context())).status).toBe(499);
    const write = new Request(editorRequest('PUT', { revision: 7, fileId: 'perspective.md', content: 'Edited' }), { signal: controller.signal });
    expect((await editorRoute.PUT(write, context())).status).toBe(499);
    expect(editorReads).toEqual([]); expect(editorWrites).toEqual([]);
  });
  test('single-file JSON save has a narrow 1 MiB ingress cap', async () => {
    const request = editorRequest('PUT', { revision: 7, fileId: 'perspective.md', content: 'x'.repeat(1024 * 1024) });
    expect((await editorRoute.PUT(request, context())).status).toBe(413);
    expect(editorWrites).toEqual([]);
  });
});
