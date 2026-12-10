// Isolated Bun process: only the owner-store read boundary is replaced. The real
// rebuild preparation and shared job registry run with an injected inert executor.
// @ts-expect-error bun:test types are supplied by the isolated Bun runtime.
import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import type { PerspectiveManifest, PerspectiveSource } from '../../lib/perspectives/types';
import type { PreparedBrainBuild } from '../../lib/perspectives/jobs';
import type { buildBrain } from '../../lib/perspectives/build';

type Source = Omit<PerspectiveSource, 'transcriptFile' | 'chars'> & { transcript: string };
const manifest: PerspectiveManifest = { schemaVersion: 1, id: 'rebuild-origin', name: 'Rebuild fixture', summary: 'Evidence', revision: 4, createdAt: '', updatedAt: '', sourceCount: 2, categories: ['thinkers'], domains: [], principles: [], calibration: { question: 'Why?', expectedAnswerPoints: [] } };
let currentRevision = 4;
let missing = false;
let changeDuringRead = false;
let reads = 0;
let sources: Source[] = [];
const sourceReads: Array<{ id: string; revision?: number }> = [];
const execution: Array<Parameters<typeof buildBrain>[0]> = [];
const originalStore = await import('../../lib/perspectives/store');
mock.module('../../lib/perspectives/store', () => ({
  ...originalStore,
  readPerspective: (id: string) => {
    reads++;
    if (missing || id !== manifest.id) return null;
    return { manifest: { ...manifest, revision: changeDuringRead && reads > 1 ? currentRevision + 1 : currentRevision }, markdown: '# Evidence', sources: [] };
  },
  readPerspectiveSourceTranscripts: (id: string, revision?: number) => { sourceReads.push({ id, revision }); return sources; },
}));
const { createBrainBuildJobs, startPreparedBrainBuild } = await import('../../lib/perspectives/jobs');
const { startBrainRebuild } = await import('../../lib/perspectives/rebuild');
const previous = globalThis.__cortexBrainBuildJobs;
const savedFetch = globalThis.fetch;
const forbiddenFetch = mock(async () => { throw new Error('Rebuild preparation must not access the network.'); });
globalThis.fetch = forbiddenFetch as typeof fetch;
afterAll(() => { globalThis.__cortexBrainBuildJobs = previous; globalThis.fetch = savedFetch; expect(forbiddenFetch).not.toHaveBeenCalled(); });
const authority = { sessionId: 'editor-rebuild-session', turnId: 'editor-turn', ownerKey: 'editor-owner', source: 'mcp' as const, isActive: () => true };
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const source = (id: string, length = 240): Source => ({ id, kind: 'manual', title: `Evidence ${id}`, transcript: 'x'.repeat(length) });
beforeEach(() => {
  currentRevision = 4; missing = false; changeDuringRead = false; reads = 0;
  sourceReads.length = 0; execution.length = 0;
  sources = [{ ...source('video-source'), kind: 'youtube', url: 'https://www.youtube.com/watch?v=baseline001' }, source('manual-source')];
  globalThis.__cortexBrainBuildJobs = createBrainBuildJobs(async input => {
    execution.push(JSON.parse(JSON.stringify(input)));
    return { perspective: { ...manifest, id: 'rebuilt-copy', revision: 1 }, failures: [] };
  });
});
const args = (patch: Record<string, unknown> = {}) => ({ id: manifest.id, revision: 4, requestId: 'rebuild-test', ...patch });
function expectedSnapshot(): PreparedBrainBuild {
  return { input: { kind: 'manual', name: manifest.name, categories: ['thinkers'], sources: sources.map(value => ({ ...value })) }, origin: { id: manifest.id, revision: currentRevision, sourceIds: sources.map(value => value.id) } };
}

describe('shared explicit rebuild preparation', () => {
  test('freezes exact revision, attributed source IDs/kinds/URLs and selected order before queueing', async () => {
    const before = sources.map(value => ({ ...value }));
    const operation = startBrainRebuild(authority, args({ sourceIds: ['video-source', 'manual-source'] }));
    sources[0].transcript = 'Changed after queue';
    await tick();
    expect(sourceReads).toEqual([{ id: manifest.id, revision: 4 }]);
    expect(execution).toHaveLength(1);
    expect(execution[0]).toEqual({ kind: 'manual', name: manifest.name, categories: ['thinkers'], sources: before });
    expect(globalThis.__cortexBrainBuildJobs!.read(authority, { jobId: operation.jobId }).status).toBe('completed');
  });
  test('more than twenty sources requires an explicit subset and never silently slices', async () => {
    sources = Array.from({ length: 21 }, (_, index) => source(`source-${index}`));
    expect(() => startBrainRebuild(authority, args())).toThrow(/more than 20/);
    expect(execution).toEqual([]);
    const ids = sources.slice(1).map(value => value.id);
    startBrainRebuild(authority, args({ sourceIds: ids }));
    await tick();
    const input = execution[0];
    if (input.kind !== 'manual') throw new Error('Prepared rebuild must use the manual evidence pipeline.');
    expect(input.sources.map(value => value.id)).toEqual(ids);
    expect(input.sources).toHaveLength(20);
  });
  test('selected total exactly 180000 trimmed characters retains all evidence', async () => {
    sources = [source('long-one', 90000), source('long-two', 90000)];
    sources[0].transcript = `  ${sources[0].transcript}  `;
    startBrainRebuild(authority, args());
    await tick();
    const input = execution[0];
    if (input.kind !== 'manual') throw new Error('Expected prepared manual input.');
    expect(input.sources.map(value => value.transcript.length)).toEqual([90000, 90000]);
  });
  test('selected evidence beyond the aggregate budget fails before any executor starts', () => {
    sources = [source('long-one', 90001), source('long-two', 90000)];
    expect(() => startBrainRebuild(authority, args())).toThrow(/180000-character/);
    expect(execution).toEqual([]);
    expect(globalThis.__cortexBrainBuildJobs!.list(authority)).toEqual([]);
  });
  test('every selected transcript must meet the 200-character minimum; none are silently filtered', () => {
    sources = [source('short', 199), source('valid', 400)];
    expect(() => startBrainRebuild(authority, args())).toThrow(/prepared Brain source/);
    expect(execution).toEqual([]);
  });
  test('missing, duplicate or excessive explicit source IDs are rejected', () => {
    expect(() => startBrainRebuild(authority, args({ sourceIds: ['missing-source'] }))).toThrow(/no longer available/);
    expect(() => startBrainRebuild(authority, args({ sourceIds: ['video-source', 'video-source'] }))).toThrow(/unique source/);
    expect(() => startBrainRebuild(authority, args({ sourceIds: Array.from({ length: 21 }, (_, index) => `source-${index}`) }))).toThrow(/20 unique/);
    expect(execution).toEqual([]);
  });
  test('stale or concurrently changed latest revision cannot start a build', () => {
    expect(() => startBrainRebuild(authority, args({ revision: 3 }))).toThrow(/revision is no longer/);
    expect(sourceReads).toEqual([]);
    changeDuringRead = true; reads = 0;
    expect(() => startBrainRebuild(authority, args())).toThrow(/changed while preparing/);
    expect(execution).toEqual([]);
  });
  test('missing artifact and missing stored evidence fail explicitly', () => {
    missing = true;
    try { startBrainRebuild(authority, args()); throw new Error('Expected missing-artifact error.'); }
    catch (error) { expect(error).toMatchObject({ status: 404, code: 'brain_not_found', message: 'Brain not found.' }); }
    missing = false; sources = [];
    try { startBrainRebuild(authority, args()); throw new Error('Expected missing-source error.'); }
    catch (error) { expect(error).toMatchObject({ status: 409, code: 'brain_no_sources' }); }
    expect(execution).toEqual([]);
  });
  test('idempotency includes origin revision and evidence snapshot, not merely the request ID', async () => {
    const first = startBrainRebuild(authority, args());
    expect(startBrainRebuild(authority, args()).jobId).toBe(first.jobId);
    await tick();
    currentRevision = 5;
    expect(() => startBrainRebuild(authority, args({ revision: 5 }))).toThrow(/conflicts/);
    expect(execution).toHaveLength(1);
  });
  test('internal prepared entry validates identity/provenance and shares cancellation with ordinary jobs', async () => {
    const invalid = expectedSnapshot(); invalid.origin.sourceIds[0] = 'not-the-source';
    expect(() => startPreparedBrainBuild(authority, 'invalid-prepared', invalid)).toThrow(/prepared Brain source/);
    const prepared = expectedSnapshot();
    const operation = startPreparedBrainBuild(authority, 'cancel-prepared', prepared);
    expect(globalThis.__cortexBrainBuildJobs!.cancel(authority, { jobId: operation.jobId }).status).toBe('cancelled');
    await tick();
    expect(execution).toEqual([]);
  });
  test('public manual input cannot supply or preserve a private attributed-source bypass', async () => {
    const result = globalThis.__cortexBrainBuildJobs!.start(authority, { requestId: 'public-manual', kind: 'manual', name: manifest.name, categories: ['thinkers'], sources: [sources[0]], prepared: expectedSnapshot() });
    await tick();
    const input = execution[0];
    if (input.kind !== 'manual') throw new Error('Expected public manual input.');
    expect(input.sources[0].id).toBe('manual-1');
    expect(input.sources[0].kind).toBe('manual');
    expect('url' in input.sources[0] ? input.sources[0].url : undefined).toBeUndefined();
    expect(globalThis.__cortexBrainBuildJobs!.read(authority, { jobId: result.jobId }).status).toBe('completed');
  });
});
