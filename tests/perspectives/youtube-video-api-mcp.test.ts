// Run in its own Bun process: resolver module mocks must not reach live/source tests.
// Original baseline files remain unchanged; these assertions implement their video TODO scope.
// @ts-expect-error bun:test types are provided by the Bun test runtime.
import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import type { YoutubeSourceResolution } from '../../lib/perspectives/types';
const youtube = await import('../../lib/perspectives/youtube');
const seed = 'baseline001';
const videoUrl = `https://www.youtube.com/watch?v=${seed}`;
const fixture: YoutubeSourceResolution = {
  kind: 'video', videoUrl,
  video: { id: seed, title: 'Seed evidence', durationLabel: null, publishedLabel: null, thumbnailUrl: null },
  channelId: 'UC-video-owner', channelName: 'Source channel', channelUrl: 'https://www.youtube.com/@source/videos', channelAvatarUrl: null,
};
let resolution: YoutubeSourceResolution = fixture;
let resolverError: unknown;
const calls: string[] = [];
const resolverSignals: Array<AbortSignal | undefined> = [];
mock.module('../../lib/perspectives/youtube', () => ({
  ...youtube,
  resolveYoutubeSource: async (url: string, signal?: AbortSignal) => { calls.push(url); resolverSignals.push(signal); if (resolverError !== undefined) throw resolverError; return resolution; },
}));
const { POST } = await import('../../app/api/perspectives/youtube/resolve/route');
const { validateCortexTool } = await import('../../lib/cortex-tools/contract');
const { controlBrains } = await import('../../lib/cortex-tools/brains');
const { BRAIN_TOOLS } = await import('../../scripts/cortex-mcp/core-tools.mjs');
const { SUBAGENT_CORTEX_TOOLS } = await import('../../lib/session-delegation/children');
const savedFetch = globalThis.fetch;
const forbiddenFetch = mock(async () => { throw new Error('Resolver contract tests must not access the network.'); });
globalThis.fetch = forbiddenFetch as typeof fetch;
afterAll(() => { globalThis.fetch = savedFetch; expect(forbiddenFetch).not.toHaveBeenCalled(); });
beforeEach(() => { calls.length = 0; resolverSignals.length = 0; resolverError = undefined; resolution = fixture; });
const request = (body: unknown) => new Request('http://localhost:3100/api/perspectives/youtube/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const validate = (tool: string, args: Record<string, unknown>) => validateCortexTool({ tool, arguments: args });
const videoBuild = () => ({ requestId: 'video-contract', kind: 'youtube-video', videoUrl, videoIds: [seed], categories: ['thinkers'] });

describe('typed YouTube resolver HTTP contract', () => {
  test('video input returns the seed-only video union unchanged and no-store', async () => {
    const input = request({ url: `https://youtu.be/${seed}` });
    const response = await POST(input);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual(fixture);
    expect(calls).toEqual([`https://youtu.be/${seed}`]);
    expect(resolverSignals[0]).toBe(input.signal);
    expect('scan' in fixture).toBe(false);
  });
  test('explicit channel request returns the separate channel catalog union', async () => {
    resolution = { kind: 'channel', scan: { channelId: fixture.channelId, channelName: fixture.channelName, channelUrl: fixture.channelUrl, channelAvatarUrl: null, videos: [fixture.video] } };
    const response = await POST(request({ url: ' @source ' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(resolution);
    expect(calls).toEqual(['@source']);
  });
  test.each([null, {}, [], { url: 42 }, { url: '' }, { url: '   ' }, { url: '@source', expand: true }])('rejects malformed/missing/unknown fields without resolving: %j', async (body: unknown) => {
    const response = await POST(request(body));
    expect(response.status).toBe(400);
    expect(calls).toEqual([]);
  });
  test('rejects malformed JSON without resolving', async () => {
    const response = await POST(new Request('http://localhost:3100/api/perspectives/youtube/resolve', { method: 'POST', body: '{broken' }));
    expect(response.status).toBe(400);
    expect(calls).toEqual([]);
  });
  test('rejects URLs beyond 2048 characters and control characters', async () => {
    for (const url of ['x'.repeat(2049), '@source\nignored']) {
      expect((await POST(request({ url }))).status).toBe(400);
    }
    expect(calls).toEqual([]);
  });
  test('bounds the streamed JSON request before source resolution', async () => {
    expect((await POST(request({ url: 'x'.repeat(17 * 1024) }))).status).toBe(413);
    expect(calls).toEqual([]);
  });
  test('domain/source errors remain 422 read errors', async () => {
    resolverError = new Error('Only public HTTPS YouTube URLs are supported.');
    const response = await POST(request({ url: 'https://example.com/video' }));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: 'Only public HTTPS YouTube URLs are supported.' });
  });
  test('non-Error source rejection returns a bounded generic error', async () => {
    resolverError = 'fixture rejection';
    const response = await POST(request({ url: videoUrl }));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: 'Could not resolve this YouTube source.' });
  });
});

describe('additive YouTube video MCP contract', () => {
  test('registers tool eighteen with a strict url schema and open-world read annotation', () => {
    // Stable case ID; Brain Editor adds two tools without changing the YouTube resolver.
    expect(BRAIN_TOOLS).toHaveLength(20);
    const entry = BRAIN_TOOLS.find(value => value.name === 'brain_youtube_resolve');
    expect(entry?.inputSchema).toEqual({ type: 'object', additionalProperties: false, properties: { url: { type: 'string', minLength: 1, maxLength: 2048 } }, required: ['url'] });
    expect(entry?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: true });
  });
  test('validates and dispatches resolution without a build or library mutation', async () => {
    const args = { url: `https://youtu.be/${seed}` };
    const parsed = validate('brain_youtube_resolve', args);
    expect(await controlBrains(parsed.tool, parsed.args, { sessionId: 'resolver-fixture', turnId: 'resolver-turn', isActive: () => true })).toEqual({ source: fixture });
    expect(calls).toEqual([args.url]);
  });
  test.each([{}, { url: '' }, { url: 9 }, { url: 'x'.repeat(2049) }, { url: '@source\nnext' }, { url: videoUrl, channelUrl: '@source' }])('rejects missing/invalid/unknown resolver fields: %j', (args: Record<string, unknown>) => {
    expect(() => validate('brain_youtube_resolve', args)).toThrow();
  });
  test.each([videoUrl, `https://youtu.be/${seed}`, `https://www.youtube.com/shorts/${seed}`])('accepts explicit youtube-video mode with seed included: %s', (url: string) => {
    const args = { ...videoBuild(), videoUrl: url };
    expect(validate('brain_build_start', args).args).toEqual(args);
  });
  test('requires the seed in explicit selections rather than replacing it with unrelated IDs', () => {
    expect(() => validate('brain_build_start', { ...videoBuild(), videoIds: ['baseline002'] })).toThrow(/include the supplied video/);
  });
  test.each(['videoUrl', 'videoIds', 'categories'])('requires video mode field %s', (key: string) => {
    const args: Record<string, unknown> = videoBuild();
    delete args[key];
    expect(() => validate('brain_build_start', args)).toThrow();
  });
  test.each([
    { channelUrl: '@source' }, { sources: [{ title: 'Manual', transcript: 'x'.repeat(200) }] },
  ])('does not mix video with channel/manual source fields: %j', (patch: Record<string, unknown>) => {
    expect(() => validate('brain_build_start', { ...videoBuild(), ...patch })).toThrow();
  });
  test.each([
    `https://example.com/watch?v=${seed}`, `http://www.youtube.com/watch?v=${seed}`,
    `https://user:password@www.youtube.com/watch?v=${seed}`, `https://www.youtube.com:8443/watch?v=${seed}`,
    'https://www.youtube.com/playlist?list=PL-fixture',
  ])('rejects a non-video/unsafe videoUrl before execution: %s', (url: string) => {
    expect(() => validate('brain_build_start', { ...videoBuild(), videoUrl: url })).toThrow();
  });
  test('retains max-twenty valid unique selections including the seed', () => {
    const ids = [seed, ...Array.from({ length: 19 }, (_, index) => `extra${String(index).padStart(6, '0')}`)];
    expect(validate('brain_build_start', { ...videoBuild(), videoIds: ids }).args.videoIds).toHaveLength(20);
    expect(() => validate('brain_build_start', { ...videoBuild(), videoIds: [...ids, 'baseline002'] })).toThrow();
  });
  test('legacy channel and manual modes do not silently accept videoUrl', () => {
    expect(() => validate('brain_build_start', { ...videoBuild(), kind: 'youtube', channelUrl: '@source' })).toThrow();
    expect(() => validate('brain_build_start', { ...videoBuild(), kind: 'manual', sources: [{ title: 'Manual', transcript: 'x'.repeat(200) }] })).toThrow();
    const manual = { requestId: 'manual-contract', kind: 'manual', categories: ['thinkers'], sources: [{ title: 'Manual', transcript: 'x'.repeat(200) }] };
    expect(validate('brain_build_start', manual).args).toEqual(manual);
  });
  test('does not expand delegated-child permissions for a new external resolver', () => {
    expect(SUBAGENT_CORTEX_TOOLS.has('brain_youtube_resolve')).toBe(false);
  });
});
