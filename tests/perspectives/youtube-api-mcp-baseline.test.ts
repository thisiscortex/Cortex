// Baseline only: run this file in its own Bun process. mock.module affects the
// process module cache; combining it with live YouTube tests could replace scans.
// No build executor, network request, inference, provider session or state write runs.
// @ts-expect-error bun:test types are provided by the Bun test runtime.
import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import type { YoutubeChannelScan } from '../../lib/perspectives/types';

const youtube = await import('../../lib/perspectives/youtube');
const calls: string[] = [];
const resolveCalls: string[] = [];
let scanError: unknown;
const fixture: YoutubeChannelScan = {
  channelId: 'UC-baseline-channel', channelName: 'Baseline Channel',
  channelUrl: 'https://www.youtube.com/@baseline/videos', channelAvatarUrl: null,
  videos: [{ id: 'baseline001', title: 'Baseline evidence', durationLabel: '4:00', publishedLabel: 'Today', thumbnailUrl: null }],
};
mock.module('../../lib/perspectives/youtube', () => ({
  ...youtube,
  resolveYoutubeSource: async (input: string) => {
    resolveCalls.push(input);
    if (input === fixture.channelUrl || input === '@baseline') {
      return { kind: 'channel', scan: { ...fixture, videos: [...fixture.videos, { ...fixture.videos[0], id: 'baseline002', title: 'Another channel video' }] } };
    }
    return { kind: 'video', videoUrl: 'https://www.youtube.com/watch?v=baseline001', video: fixture.videos[0], channelId: fixture.channelId, channelName: fixture.channelName, channelUrl: fixture.channelUrl, channelAvatarUrl: null };
  },
  scanYoutubeChannel: async (input: string) => {
    calls.push(input);
    if (scanError !== undefined) throw scanError;
    return fixture;
  },
}));
const { validateBrainBuild, BrainBuildError } = await import('../../lib/perspectives/build');
const { validateCortexTool } = await import('../../lib/cortex-tools/contract');
const { POST } = await import('../../app/api/perspectives/youtube/scan/route');
const { POST: resolvePost } = await import('../../app/api/perspectives/youtube/resolve/route');
const savedFetch = globalThis.fetch;
const forbiddenFetch = mock(async () => { throw new Error('Baseline must not access the network.'); });
globalThis.fetch = forbiddenFetch as typeof fetch;
afterAll(() => {
  globalThis.fetch = savedFetch;
  expect(forbiddenFetch).not.toHaveBeenCalled();
});
beforeEach(() => { calls.length = 0; resolveCalls.length = 0; scanError = undefined; });

const videoIds = (count: number) => Array.from({ length: count }, (_, index) => `video${String(index).padStart(6, '0')}`);
const channel = () => ({ kind: 'youtube', categories: ['thinkers'], channelUrl: '@baseline', videoIds: ['baseline001'] });
const manual = () => ({ kind: 'manual', categories: ['thinkers'], sources: [{ title: 'Evidence', transcript: 'Compare observations and test assumptions before scaling. '.repeat(8) }] });
const tool = (name: string, args: Record<string, unknown>) => validateCortexTool({ tool: name, arguments: args });
const scanRequest = (body: unknown) => new Request('http://localhost:3100/api/perspectives/youtube/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
function buildError(input: Record<string, unknown>) {
  try { validateBrainBuild(input); } catch (error) { return error as InstanceType<typeof BrainBuildError>; }
  throw new Error('Expected a rejected Brain build.');
}

describe('existing channel build validation', () => {
  test('normalizes a channel handle and preserves explicit selected video IDs', () => {
    expect(validateBrainBuild(channel())).toEqual({ kind: 'youtube', name: '', categories: ['thinkers'], channelUrl: fixture.channelUrl, videoIds: ['baseline001'] });
  });
  test('accepts the existing maximum of twenty selected videos', () => {
    expect(validateBrainBuild({ ...channel(), videoIds: videoIds(20) }).videoIds).toHaveLength(20);
  });
  test('deduplicates selected IDs in the domain validator', () => {
    expect(validateBrainBuild({ ...channel(), videoIds: ['baseline001', 'baseline001'] }).videoIds).toEqual(['baseline001']);
  });
  test.each([
    ['missing channelUrl', { channelUrl: undefined }],
    ['missing videoIds', { videoIds: undefined }],
    ['empty selected videos', { videoIds: [] }],
    ['twenty-one selected videos', { videoIds: videoIds(21) }],
    ['malformed video ID', { videoIds: ['bad-id'] }],
    ['missing category', { categories: [] }],
  ])('%s produces a 400 build error', (_label: string, patch: Record<string, unknown>) => {
    const error = buildError({ ...channel(), ...patch });
    expect(error).toBeInstanceOf(BrainBuildError);
    expect(error.status).toBe(400);
  });
  test('current limitation: a watch URL is rejected by the channel normalizer', () => {
    expect(() => validateBrainBuild({ ...channel(), channelUrl: 'https://www.youtube.com/watch?v=baseline001' })).toThrow(/not a video or playlist URL/);
  });
  test('current limitation: videoUrl-only domain input does not satisfy channelUrl', () => {
    const { channelUrl: _channelUrl, ...input } = channel();
    expect(buildError({ ...input, videoUrl: 'https://www.youtube.com/watch?v=baseline001' }).status).toBe(400);
  });
  test('manual transcripts keep the existing path and defaults', () => {
    const value = validateBrainBuild(manual());
    expect(value.kind).toBe('manual');
    expect(value.name).toBe('Custom Brain');
    expect(value.kind === 'manual' && value.sources[0].id).toBe('manual-1');
    expect(calls).toEqual([]);
  });
  test('short manual transcripts retain their 422 validation status', () => {
    expect(buildError({ ...manual(), sources: [{ title: 'Too short', transcript: 'short' }] }).status).toBe(422);
  });
});

describe('existing scan HTTP request and response', () => {
  test('returns the scanner response unchanged with no-store caching', async () => {
    const response = await POST(scanRequest({ channelUrl: '@baseline' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual(fixture);
    expect(calls).toEqual(['@baseline']);
  });
  test.each([null, {}, { channelUrl: 42 }, { channelUrl: [] }])('missing or non-string channelUrl returns 400: %j', async (body: unknown) => {
    const response = await POST(scanRequest(body));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'channelUrl is required' });
    expect(calls).toEqual([]);
  });
  test('malformed JSON returns 400 without invoking the scanner', async () => {
    const response = await POST(new Request('http://localhost:3100/api/perspectives/youtube/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{broken' }));
    expect(response.status).toBe(400);
    expect(calls).toEqual([]);
  });
  test('a scanner validation/fetch error returns 422 with the domain message', async () => {
    const error = new Error('Enter a YouTube channel URL, not a video or playlist URL.');
    scanError = error;
    const response = await POST(scanRequest({ channelUrl: 'https://www.youtube.com/watch?v=baseline001' }));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: error.message });
    expect(calls).toHaveLength(1);
  });
  test('a non-Error scanner rejection returns the existing generic 422 message', async () => {
    scanError = 'fixture rejection';
    const response = await POST(scanRequest({ channelUrl: '@baseline' }));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: 'Could not scan this YouTube channel' });
  });
  test('current limitation: a videoUrl-only HTTP request is not accepted', async () => {
    const response = await POST(scanRequest({ videoUrl: 'https://www.youtube.com/watch?v=baseline001' }));
    expect(response.status).toBe(400);
    expect(calls).toEqual([]);
  });
});

describe('existing strict Brain MCP validation', () => {
  test('scan accepts the existing channelUrl argument', () => {
    expect(tool('brain_youtube_scan', { channelUrl: '@baseline' }).args).toEqual({ channelUrl: '@baseline' });
  });
  test.each([{}, { channelUrl: '' }, { channelUrl: 4 }, { channelUrl: '@baseline', extra: true }])('scan rejects missing/malformed/unknown fields: %j', (args: Record<string, unknown>) => {
    expect(() => tool('brain_youtube_scan', args)).toThrow();
  });
  test('channel build accepts explicit categories and at most twenty valid video IDs', () => {
    const args = { ...channel(), requestId: 'baseline-build', videoIds: videoIds(20) };
    expect(tool('brain_build_start', args).args).toEqual(args);
  });
  test.each([
    { channelUrl: undefined }, { videoIds: undefined }, { videoIds: [] }, { videoIds: videoIds(21) },
    { videoIds: ['bad'] }, { videoIds: ['baseline001', 'baseline001'] },
    { categories: [] }, { categories: ['unknown'] }, { extra: true },
  ])('channel build rejects missing/invalid selection/category/unknown fields: %j', (patch: Record<string, unknown>) => {
    const args: Record<string, unknown> = { ...channel(), requestId: 'baseline-build', ...patch };
    for (const key of Object.keys(args)) if (args[key] === undefined) delete args[key];
    expect(() => tool('brain_build_start', args)).toThrow();
  });
  test('manual MCP creation remains valid without channel inputs', () => {
    const args = { ...manual(), requestId: 'baseline-manual' };
    expect(tool('brain_build_start', args).args).toEqual(args);
  });
  test('manual MCP creation rejects channel inputs rather than mixing source modes', () => {
    expect(() => tool('brain_build_start', { ...manual(), requestId: 'baseline-manual', channelUrl: '@baseline' })).toThrow();
  });
  test('current limitation: future videoUrl fields are unknown to scan/build MCP tools', () => {
    const videoUrl = 'https://www.youtube.com/watch?v=baseline001';
    expect(() => tool('brain_youtube_scan', { videoUrl })).toThrow();
    expect(() => tool('brain_build_start', { ...channel(), requestId: 'baseline-video', videoUrl })).toThrow();
  });
});

test('future video-only URL scan/build selects only the supplied video, without silently expanding its channel', async () => {
  const url = 'https://www.youtube.com/watch?v=baseline001';
  const response = await resolvePost(new Request('http://localhost:3100/api/perspectives/youtube/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) }));
  expect(response.status).toBe(200);
  const source = await response.json();
  expect(source.kind).toBe('video');
  expect(source.video.id).toBe('baseline001');
  expect(source.scan).toBeUndefined();
  expect(resolveCalls).toEqual([url]);
  expect(calls).toEqual([]);
  const input = { requestId: 'video-only-baseline', kind: 'youtube-video', videoUrl: source.videoUrl, videoIds: [source.video.id], categories: ['thinkers'] };
  expect(tool('brain_build_start', input).args).toEqual(input);
  expect(validateBrainBuild(input).videoIds).toEqual(['baseline001']);
});
test('future explicit channel-expansion option requests and returns the channel catalog separately from the supplied video', async () => {
  const url = 'https://youtu.be/baseline001';
  const resolve = (value: string) => resolvePost(new Request('http://localhost:3100/api/perspectives/youtube/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: value }) }));
  const seedResponse = await resolve(url);
  const seedSource = await seedResponse.json();
  expect(seedSource.kind).toBe('video');
  expect(resolveCalls).toEqual([url]);
  const expansionResponse = await resolve(seedSource.channelUrl);
  expect(expansionResponse.status).toBe(200);
  const expansion = await expansionResponse.json();
  expect(expansion.kind).toBe('channel');
  expect(expansion.scan.videos.map((video: { id: string }) => video.id)).toEqual(['baseline001', 'baseline002']);
  expect(resolveCalls).toEqual([url, fixture.channelUrl]);
  expect(calls).toEqual([]);
});
