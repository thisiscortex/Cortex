// Baseline only. Run in a separate Bun process: these boundary module mocks
// replace compiler/store/YouTube/preferences exports for this process only.
// The real buildBrain orchestration runs, with no filesystem, network or model.
// @ts-expect-error bun:test types are provided by the Bun test runtime.
import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import type { BrainBuildInput } from '../../lib/perspectives/build';
import type { CompiledPerspective, PerspectiveManifest, YoutubeChannelScan } from '../../lib/perspectives/types';

type SaveInput = Parameters<typeof import('../../lib/perspectives/store').savePerspective>[0];
type CompileInput = Parameters<typeof import('../../lib/perspectives/compiler').compilePerspective>[0];
type FetchInput = Parameters<typeof import('../../lib/perspectives/youtube').fetchYoutubeTranscripts>[0];
type Imported = Awaited<ReturnType<typeof import('../../lib/perspectives/youtube').fetchYoutubeTranscripts>>;
type Avatar = Awaited<ReturnType<typeof import('../../lib/perspectives/youtube').fetchYoutubeChannelAvatar>>;
const channelUrl = 'https://www.youtube.com/@baseline/videos';
const avatarUrl = 'https://yt3.googleusercontent.com/baseline';
const video = { id: 'source00001', title: 'Evidence source', durationLabel: '4:00', publishedLabel: null, thumbnailUrl: null };
const scan: YoutubeChannelScan = { channelId: 'UC-baseline', channelName: 'Channel expert', channelUrl, channelAvatarUrl: avatarUrl, videos: [video, { ...video, id: 'source00002', title: 'Unselected video' }] };
const fetchCalls: FetchInput[] = [];
const videoFetchCalls: Array<{ videoUrl: string; videoIds: string[]; signal?: AbortSignal }> = [];
const { normalizeYoutubeVideoUrl: realNormalizeYoutubeVideoUrl } = await import('../../lib/perspectives/youtube');
const avatarCalls: Array<{ value: string | null; signal?: AbortSignal }> = [];
const compileCalls: CompileInput[] = [];
const saveCalls: SaveInput[] = [];
const preferenceWrites: Array<{ pinnedIds: string[] }> = [];
let imported: Imported;
let compiled: CompiledPerspective;
let avatar: Avatar;
let avatarFailure = false;
let duringCompile: (() => void) | undefined;
const manifest: PerspectiveManifest = { schemaVersion: 1, id: 'baseline-created', name: 'Compiled expert', summary: 'Compiled evidence', revision: 1, createdAt: '2026-11-16T00:00:00Z', updatedAt: '2026-11-16T00:00:00Z', sourceCount: 1, categories: ['thinkers', 'operators'], domains: ['reasoning'], principles: [], calibration: { question: 'Why?', expectedAnswerPoints: [] } };

mock.module('../../lib/perspectives/youtube', () => ({
  normalizeYoutubeChannelUrl: (value: string) => value,
  normalizeYoutubeVideoUrl: realNormalizeYoutubeVideoUrl,
  fetchYoutubeVideoTranscripts: async (input: { videoUrl: string; videoIds: string[]; signal?: AbortSignal }) => { videoFetchCalls.push(input); return imported; },
  fetchYoutubeTranscripts: async (input: FetchInput) => { fetchCalls.push(input); return imported; },
  fetchYoutubeChannelAvatar: async (value: string | null, signal?: AbortSignal) => {
    avatarCalls.push({ value, signal });
    if (avatarFailure) throw new Error('Avatar unavailable');
    return avatar;
  },
}));
mock.module('../../lib/perspectives/compiler', () => ({
  compilePerspective: async (input: CompileInput) => { compileCalls.push(input); duringCompile?.(); return compiled; },
}));
mock.module('../../lib/perspectives/store', () => ({
  savePerspective: (input: SaveInput) => { saveCalls.push(input); return manifest; },
}));
mock.module('../../lib/perspectives/preferences', () => ({
  readBrainPreferences: () => ({ version: 1, initialized: true, pinnedIds: ['baseline-existing', 'baseline-created'], view: 'list' }),
  writeBrainPreferences: (patch: { pinnedIds: string[] }) => { preferenceWrites.push(patch); return patch; },
}));
const { buildBrain, validateBrainBuild } = await import('../../lib/perspectives/build');
const savedFetch = globalThis.fetch;
const forbiddenFetch = mock(async () => { throw new Error('Baseline must not access the network.'); });
globalThis.fetch = forbiddenFetch as typeof fetch;
afterAll(() => {
  globalThis.fetch = savedFetch;
  expect(forbiddenFetch).not.toHaveBeenCalled();
});
beforeEach(() => {
  fetchCalls.length = 0; videoFetchCalls.length = 0; avatarCalls.length = 0; compileCalls.length = 0;
  saveCalls.length = 0; preferenceWrites.length = 0;
  imported = { scan, transcripts: [{ video, transcript: 'Source evidence and tradeoffs. '.repeat(20) }], failures: [] };
  compiled = { name: 'Compiled expert', summary: 'Compiled evidence', domains: ['reasoning'], principles: [], perspectiveMarkdown: '# Compiled reasoning\nEvidence remains attributed.', calibration: { question: 'Why?', expectedAnswerPoints: [] } };
  avatar = { bytes: new Uint8Array([0xff, 0xd8, 0xff]), mimeType: 'image/jpeg' };
  avatarFailure = false; duringCompile = undefined;
});
function channelInput(): Extract<BrainBuildInput, { kind: 'youtube' }> {
  return { kind: 'youtube', name: 'Requested expert', categories: ['thinkers', 'operators'], channelUrl, videoIds: [video.id] };
}

describe('shared Brain build orchestration before video-URL support', () => {
  test('passes only the explicitly selected channel video IDs and the same abort signal to source boundaries', async () => {
    const signal = new AbortController().signal;
    const phases: string[] = [];
    await buildBrain(channelInput(), { signal, onPhase: phase => phases.push(phase) });
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]).toMatchObject({ channelUrl, videoIds: [video.id], signal });
    expect(fetchCalls[0].videoIds).not.toContain('source00002');
    expect(avatarCalls).toEqual([{ value: avatarUrl, signal }]);
    expect(compileCalls[0].signal).toBe(signal);
    expect(phases).toEqual(['fetching', 'compiling', 'saving', 'done']);
  });
  test('retains source provenance, compiled identity and explicit categories, then pins the saved Brain once', async () => {
    const result = await buildBrain(channelInput());
    const source = { id: video.id, kind: 'youtube', title: video.title, url: `https://www.youtube.com/watch?v=${video.id}`, transcript: imported.transcripts[0].transcript };
    expect(compileCalls[0]).toMatchObject({ name: 'Requested expert', sources: [source] });
    expect(saveCalls).toHaveLength(1);
    expect(saveCalls[0]).toMatchObject({ name: 'Compiled expert', categories: ['thinkers', 'operators'], markdown: compiled.perspectiveMarkdown, sources: [source], avatar });
    expect(preferenceWrites).toEqual([{ pinnedIds: ['baseline-created', 'baseline-existing'] }]);
    expect(result).toEqual({ perspective: manifest, failures: [] });
  });
  test('avatar failure remains nonfatal and does not discard successful transcript evidence', async () => {
    avatarFailure = true;
    const result = await buildBrain(channelInput());
    expect(result.perspective.id).toBe(manifest.id);
    expect(compileCalls).toHaveLength(1);
    expect(saveCalls[0].avatar).toBeUndefined();
    expect(saveCalls[0].sources).toHaveLength(1);
  });
  test('partial transcript failures survive unchanged while successful sources are compiled and saved', async () => {
    imported.failures = [{ videoId: 'source00002', error: 'No public captions' }];
    const input = { ...channelInput(), videoIds: [video.id, 'source00002'] };
    const result = await buildBrain(input);
    expect(result.failures).toEqual(imported.failures);
    expect(saveCalls[0].sources.map(source => source.id)).toEqual([video.id]);
    expect(compileCalls).toHaveLength(1);
  });
  test('zero successful transcripts prevents compiler, save and preference writes', async () => {
    imported.transcripts = [];
    imported.failures = [{ videoId: video.id, error: 'No public captions' }];
    await expect(buildBrain(channelInput())).rejects.toThrow('No selected video produced a public transcript.');
    expect(avatarCalls).toEqual([]);
    expect(compileCalls).toEqual([]);
    expect(saveCalls).toEqual([]);
    expect(preferenceWrites).toEqual([]);
  });
  test('abort after compilation but before publication prevents save and pinning', async () => {
    const controller = new AbortController();
    duringCompile = () => controller.abort(new Error('Cancelled before publication'));
    await expect(buildBrain(channelInput(), { signal: controller.signal })).rejects.toThrow('Cancelled before publication');
    expect(compileCalls).toHaveLength(1);
    expect(saveCalls).toEqual([]);
    expect(preferenceWrites).toEqual([]);
  });
  test('revoked publication authority prevents save and pinning after compilation', async () => {
    await expect(buildBrain(channelInput(), { canPublish: () => false })).rejects.toThrow('Brain build authority is no longer active.');
    expect(compileCalls).toHaveLength(1);
    expect(saveCalls).toEqual([]);
    expect(preferenceWrites).toEqual([]);
  });
  test('manual source orchestration stays independent of YouTube fetch and avatar boundaries', async () => {
    const sources = [{ id: 'manual-1', kind: 'manual' as const, title: 'Manual evidence', transcript: 'Compare evidence and run a reversible experiment. '.repeat(10) }];
    const phases: string[] = [];
    await buildBrain({ kind: 'manual', name: 'Manual expert', categories: ['thinkers'], sources }, { onPhase: phase => phases.push(phase) });
    expect(fetchCalls).toEqual([]);
    expect(avatarCalls).toEqual([]);
    expect(compileCalls[0]).toMatchObject({ name: 'Manual expert', sources });
    expect(saveCalls[0]).toMatchObject({ categories: ['thinkers'], sources });
    expect(phases).toEqual(['compiling', 'saving', 'done']);
  });
});


describe('additive video-origin build validation and common orchestration', () => {
  const videoUrl = `https://www.youtube.com/watch?v=${video.id}`;
  const videoInput = () => validateBrainBuild({ kind: 'youtube-video', videoUrl, videoIds: [video.id], name: 'Requested video expert', categories: ['thinkers'] });
  test('canonicalizes a video URL, deduplicates selected IDs and retains explicit categories', () => {
    expect(validateBrainBuild({ kind: 'youtube-video', videoUrl: `https://youtu.be/${video.id}?si=ignored`, videoIds: [video.id, video.id], categories: ['thinkers'] })).toEqual({ kind: 'youtube-video', videoUrl, videoIds: [video.id], name: '', categories: ['thinkers'] });
  });
  test('requires video URL, seed membership, selected IDs and category before any fetch', () => {
    for (const patch of [ { videoIds: undefined }, { videoIds: [] }, { videoIds: ['source00002'] }, { videoUrl: 'https://example.com/watch?v=source00001' }, { categories: [] }, { sources: [{ transcript: 'x'.repeat(300) }] }, { channelUrl } ]) {
      expect(() => validateBrainBuild({ kind: 'youtube-video', videoUrl, videoIds: [video.id], categories: ['thinkers'], ...patch })).toThrow();
    }
    expect(videoFetchCalls).toEqual([]);
    expect(fetchCalls).toEqual([]);
  });
  test('rejects more than twenty requested videos without weakening the legacy cap', () => {
    const videoIds = [video.id, ...Array.from({ length: 20 }, (_, index) => `morevid${String(index).padStart(4, '0')}`)];
    expect(() => validateBrainBuild({ kind: 'youtube-video', videoUrl, videoIds, categories: ['thinkers'] })).toThrow('between 1 and 20');
    expect(() => validateBrainBuild({ kind: 'youtube', channelUrl, videoIds, categories: ['thinkers'] })).toThrow('between 1 and 20');
  });
  test('video-only input calls only the video-origin transcript boundary and the shared compiler/store pipeline', async () => {
    const signal = new AbortController().signal;
    const phases: string[] = [];
    const result = await buildBrain(videoInput(), { signal, onPhase: phase => phases.push(phase) });
    expect(videoFetchCalls).toHaveLength(1);
    expect(videoFetchCalls[0]).toMatchObject({ videoUrl, videoIds: [video.id], signal });
    expect(fetchCalls).toEqual([]);
    expect(compileCalls[0].sources).toEqual([{ id: video.id, kind: 'youtube', title: video.title, url: videoUrl, transcript: imported.transcripts[0].transcript }]);
    expect(saveCalls[0]).toMatchObject({ name: 'Compiled expert', categories: ['thinkers'], sources: compileCalls[0].sources, avatar });
    expect(result.perspective).toBe(manifest);
    expect(phases).toEqual(['fetching', 'compiling', 'saving', 'done']);
  });
  test('selected extra failures preserve successful seed provenance without adding unselected sources', async () => {
    imported.failures = [{ videoId: 'source00002', error: 'No public captions' }];
    const input = validateBrainBuild({ kind: 'youtube-video', videoUrl, videoIds: [video.id, 'source00002'], categories: ['thinkers'] });
    const result = await buildBrain(input);
    expect(videoFetchCalls[0].videoIds).toEqual([video.id, 'source00002']);
    expect(result.failures).toEqual(imported.failures);
    expect(saveCalls[0].sources.map(source => source.id)).toEqual([video.id]);
  });
  test('zero successful video-origin transcripts cannot compile or publish a Brain', async () => {
    imported.transcripts = [];
    imported.failures = [{ videoId: video.id, error: 'No public captions' }];
    await expect(buildBrain(videoInput())).rejects.toThrow('No selected video produced a public transcript');
    expect(compileCalls).toEqual([]);
    expect(saveCalls).toEqual([]);
    expect(preferenceWrites).toEqual([]);
  });
  test('video-origin publication still checks cancellation and authority', async () => {
    const controller = new AbortController();
    duringCompile = () => controller.abort(new Error('Video cancelled before publication'));
    await expect(buildBrain(videoInput(), { signal: controller.signal })).rejects.toThrow('Video cancelled before publication');
    expect(saveCalls).toEqual([]);
    expect(preferenceWrites).toEqual([]);
  });
});
