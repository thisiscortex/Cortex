// @ts-expect-error bun:test is supplied by the baseline test runner.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { fetchYoutubeTranscripts, fetchYoutubeVideoTranscripts, normalizeYoutubeVideoUrl, normalizeYoutubeChannelUrl, resolveYoutubeSource, scanYoutubeChannel } from '../../lib/perspectives/youtube';

const id = (index: number) => `basevid${String(index).padStart(4, '0')}`;
const originalFetch = globalThis.fetch;
type PlayerMode = 'captions' | 'none' | 'private' | 'deleted' | 'http-error' | 'unsafe-caption-host';
let catalogCount: number;
let catalogReadable: boolean;
let pageTooLarge: boolean;
let tracks: string[];
let modes: Map<string, PlayerMode>;
let transcriptText: Map<string, string>;
let watchChannelId: string;
let watchStatus: string;
let watchThumbnailUrl: string;
let calls: Array<{ kind: 'watch' | 'channel' | 'player' | 'caption'; videoId?: string; language?: string }>;
let hangingBody: 'watch' | 'channel' | 'caption' | null;
let bodyStarted: (() => void) | undefined;

function row(index: number) {
  if (index % 2 === 0) return { videoRenderer: { videoId: id(index), title: { simpleText: `Baseline video ${index}` }, lengthText: { simpleText: '10:00' }, publishedTimeText: { simpleText: '1 day ago' }, thumbnail: { thumbnails: [{ url: `https://i.ytimg.com/vi/${id(index)}/hqdefault.jpg` }] } } };
  return { lockupViewModel: { contentId: id(index), contentType: 'LOCKUP_CONTENT_TYPE_VIDEO', metadata: { lockupMetadataViewModel: { title: { content: `Baseline video ${index}` } } }, contentImage: { thumbnailViewModel: { image: { sources: [{ url: `https://i.ytimg.com/vi/${id(index)}/hqdefault.jpg` }] } } } } };
}
function channelHtml() {
  const data = catalogReadable ? {
    metadata: { channelMetadataRenderer: { externalId: 'UC-baseline', title: 'Baseline channel', avatar: { thumbnails: [{ url: 'https://yt3.googleusercontent.com/baseline' }] } } },
    contents: [row(0), row(0), ...Array.from({ length: catalogCount }, (_, index) => row(index)), row(1)],
  } : { contents: [] };
  return `<script>var ytInitialData = ${JSON.stringify(data)};</script><script>{"INNERTUBE_API_KEY":"baseline-public-key"}</script>`;
}
function stalled(signal: AbortSignal) {
  return new Response(new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(new TextEncoder().encode('<partial>'));
    signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
    bodyStarted?.();
  } }));
}

beforeEach(() => {
  catalogCount = 35;
  watchChannelId = 'UC-baseline';
  watchStatus = 'OK';
  watchThumbnailUrl = 'https://i.ytimg.com/vi/seed/hqdefault.jpg';
  catalogReadable = true;
  pageTooLarge = false;
  tracks = ['fr', 'en'];
  modes = new Map();
  transcriptText = new Map();
  calls = [];
  hangingBody = null;
  bodyStarted = undefined;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    init?.signal?.throwIfAborted();
    if (url.origin === 'https://www.youtube.com' && url.pathname === '/watch') {
      calls.push({ kind: 'watch', videoId: url.searchParams.get('v')! });
      expect(init?.redirect).toBe('error');
      if (hangingBody === 'watch') return stalled(init!.signal!);
      const player = { playabilityStatus: { status: watchStatus }, videoDetails: { videoId: url.searchParams.get('v'), title: 'Resolved older seed', channelId: watchChannelId, author: 'Baseline channel', lengthSeconds: '123', thumbnail: { thumbnails: [{ url: watchThumbnailUrl }] } } };
      const data = { contents: [{ videoOwnerRenderer: { navigationEndpoint: { browseEndpoint: { browseId: watchChannelId } }, thumbnail: { thumbnails: [{ url: 'https://yt3.googleusercontent.com/baseline' }] } } }] };
      return new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify(player)};</script><script>var ytInitialData = ${JSON.stringify(data)};</script><script>{"INNERTUBE_API_KEY":"baseline-public-key"}</script>`);
    }
    if (url.origin === 'https://www.youtube.com' && (url.pathname === '/@baseline/videos' || /^\/channel\/[A-Za-z0-9_-]+\/videos$/.test(url.pathname))) {
      calls.push({ kind: 'channel' });
      if (hangingBody === 'channel') return stalled(init!.signal!);
      return new Response(channelHtml(), { headers: pageTooLarge ? { 'content-length': String(5 * 1024 * 1024 + 1) } : {} });
    }
    if (url.origin === 'https://www.youtube.com' && url.pathname === '/youtubei/v1/player') {
      const payload = JSON.parse(String(init?.body));
      const videoId = payload.videoId as string;
      calls.push({ kind: 'player', videoId });
      const mode = modes.get(videoId) || 'captions';
      if (mode === 'http-error') return new Response('Unavailable', { status: 503 });
      if (mode === 'none') return Response.json({});
      if (mode === 'private' || mode === 'deleted') return Response.json({ playabilityStatus: { status: 'ERROR', reason: mode === 'private' ? 'Private video' : 'Video unavailable' } });
      return Response.json({ captions: { playerCaptionsTracklistRenderer: { captionTracks: tracks.map(language => ({ languageCode: language, baseUrl: mode === 'unsafe-caption-host' ? `https://untrusted.example/captions?v=${videoId}` : `https://www.youtube.com/api/timedtext?v=${videoId}&lang=${language}` })) } } });
    }
    if (url.origin === 'https://www.youtube.com' && url.pathname === '/api/timedtext') {
      const videoId = url.searchParams.get('v')!;
      calls.push({ kind: 'caption', videoId, language: url.searchParams.get('lang')! });
      if (hangingBody === 'caption') return stalled(init!.signal!);
      return new Response(`<timedtext><p><s>${transcriptText.get(videoId) ?? 'Evidence &amp; outcomes guide reversible experiments. '.repeat(12)}</s></p></timedtext>`);
    }
    throw new Error(`Unexpected baseline fetch: ${url.origin}${url.pathname}`);
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = originalFetch; });

const players = () => calls.filter(call => call.kind === 'player').map(call => call.videoId);
const captions = () => calls.filter(call => call.kind === 'caption');
const fetchSelected = (videoIds: string[], signal?: AbortSignal) => fetchYoutubeTranscripts({ channelUrl: '@baseline', videoIds, signal });

describe('YouTube source progress', () => {
  test.each(['channel', 'video'] as const)('%s counts each settled source, including failures', async (kind: 'channel' | 'video') => {
    modes.set(id(1), 'none');
    const progress: Array<{ total: number; processed: number; succeeded: number; failed: number }> = [];
    const onProgress = (value: typeof progress[number]) => progress.push(value);
    const imported = kind === 'channel'
      ? await fetchYoutubeTranscripts({ channelUrl: '@baseline', videoIds: [id(0), id(1), id(2)], onProgress })
      : await fetchYoutubeVideoTranscripts({ videoUrl: `https://youtu.be/${id(0)}`, videoIds: [id(0), id(1), id(2)], onProgress });
    expect(progress.map(value => value.processed)).toEqual([0, 1, 2, 3]);
    expect(progress.at(-1)).toEqual({ total: 3, processed: 3, succeeded: 2, failed: 1 });
    expect(progress.every(value => value.processed === value.succeeded + value.failed)).toBe(true);
    expect(imported.transcripts).toHaveLength(2);
    expect(imported.failures).toHaveLength(1);
  });
  test('all missing captions still finish source progress', async () => {
    modes.set(id(0), 'none'); modes.set(id(1), 'none');
    let last;
    const imported = await fetchYoutubeTranscripts({ channelUrl: '@baseline', videoIds: [id(0), id(1)], onProgress: value => { last = value; } });
    expect(last).toEqual({ total: 2, processed: 2, succeeded: 0, failed: 2 });
    expect(imported.transcripts).toEqual([]);
  });
});

describe('Current channel URL contract', () => {
  test.each([
    ['@baseline', 'https://www.youtube.com/@baseline/videos'],
    ['https://www.youtube.com/@baseline', 'https://www.youtube.com/@baseline/videos'],
    ['https://youtube.com/@baseline/videos', 'https://youtube.com/@baseline/videos'],
    ['https://www.youtube.com/channel/UC-baseline', 'https://www.youtube.com/channel/UC-baseline/videos'],
    ['https://www.youtube.com/c/baseline', 'https://www.youtube.com/c/baseline/videos'],
    ['https://www.youtube.com/user/baseline', 'https://www.youtube.com/user/baseline/videos'],
  ])('normalizes supported channel form %s', (input: string, expected: string) => {
    expect(normalizeYoutubeChannelUrl(input)).toBe(expected);
    expect(calls).toHaveLength(0);
  });
  test('drops channel tracking parameters, fragments and non-video tab', () => {
    expect(normalizeYoutubeChannelUrl(' https://www.youtube.com/@baseline/about?si=tracking#section ')).toBe('https://www.youtube.com/@baseline/videos');
  });
  test.each([
    'not a URL', 'http://www.youtube.com/@baseline', 'https://example.com/@baseline',
    'https://youtube.com.evil.example/@baseline', 'https://www.youtube.com/',
    'https://www.youtube.com/playlist?list=baseline', 'javascript:alert(1)',
  ])('rejects unsupported/unsafe channel input %s', (input: string) => {
    expect(() => normalizeYoutubeChannelUrl(input)).toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe('Current limitations — revisit when single-video ingestion ships', () => {
  test.each([
    `https://www.youtube.com/watch?v=${id(0)}`,
    `https://youtu.be/${id(0)}`,
    `https://www.youtube.com/shorts/${id(0)}`,
  ])('channel-only entry point currently rejects video URL %s', (input: string) => {
    expect(() => normalizeYoutubeChannelUrl(input)).toThrow();
    expect(calls).toHaveLength(0);
  });
  test('an older channel video outside the latest 30 is currently rejected before captions', async () => {
    await expect(fetchSelected([id(34)])).rejects.toThrow('do not belong to this channel scan');
    expect(players()).toEqual([]);
    expect(captions()).toEqual([]);
  });
  test('future explicit video-only mode resolves a video without fetching its channel catalog', async () => {
    const source = await resolveYoutubeSource(`https://youtu.be/${id(34)}?si=ignored`);
    expect(source.kind).toBe('video');
    if (source.kind !== 'video') throw new Error('Expected video source');
    expect(source.videoUrl).toBe(`https://www.youtube.com/watch?v=${id(34)}`);
    expect(source.video).toMatchObject({ id: id(34), title: 'Resolved older seed', durationLabel: '2:03' });
    expect(source.channelId).toBe('UC-baseline');
    expect(source.channelUrl).toBe('https://www.youtube.com/channel/UC-baseline/videos');
    expect(source.channelAvatarUrl).toBe('https://yt3.googleusercontent.com/baseline');
    expect(JSON.stringify(source)).not.toContain('apiKey');
    expect(JSON.stringify(source)).not.toContain('baseline-public-key');
    expect(calls).toEqual([{ kind: 'watch', videoId: id(34) }]);
  });
  test('future explicit video-only mode fetches captions for only the resolved video, without importing channel siblings', async () => {
    const imported = await fetchYoutubeVideoTranscripts({ videoUrl: `https://www.youtube.com/watch?v=${id(34)}`, videoIds: [id(34)] });
    expect(imported.transcripts.map(row => row.video.id)).toEqual([id(34)]);
    expect(imported.scan.videos.map(video => video.id)).toEqual([id(34)]);
    expect(calls.filter(call => call.kind === 'channel')).toEqual([]);
    expect(players()).toEqual([id(34)]);
    expect(captions().map(call => call.videoId)).toEqual([id(34)]);
  });
});

describe('Catalog and explicit channel selection', () => {
  test('caps catalog at 30 unique videos across current and legacy renderer forms without fetching captions', async () => {
    const scan = await scanYoutubeChannel('@baseline');
    expect(scan.channelId).toBe('UC-baseline');
    expect(scan.channelName).toBe('Baseline channel');
    expect(scan.channelAvatarUrl).toBe('https://yt3.googleusercontent.com/baseline');
    expect(scan.videos.map(video => video.id)).toEqual(Array.from({ length: 30 }, (_, index) => id(index)));
    expect(new Set(scan.videos.map(video => video.id)).size).toBe(30);
    expect(players()).toEqual([]);
    expect(captions()).toEqual([]);
  });
  test('an unreadable public channel fails without attempting captions', async () => {
    catalogReadable = false;
    await expect(scanYoutubeChannel('@baseline')).rejects.toThrow('channel could not be read');
    expect(captions()).toEqual([]);
  });
  test('deduplicates selection and fetches no unselected player/caption', async () => {
    const selected = [id(1), id(7), id(1)];
    const result = await fetchSelected(selected);
    expect(result.transcripts.map(row => row.video.id)).toEqual([id(1), id(7)]);
    expect(players()).toEqual([id(1), id(7)]);
    expect(captions().map(call => call.videoId)).toEqual([id(1), id(7)]);
    expect(result.failures).toEqual([]);
  });
  test('current exported fetch limits unique chosen videos to 20', async () => {
    const chosen = Array.from({ length: 25 }, (_, index) => id(index));
    const result = await fetchSelected([chosen[0], ...chosen]);
    expect(result.transcripts).toHaveLength(20);
    expect(players()).toEqual(chosen.slice(0, 20));
    expect(captions().map(call => call.videoId)).toEqual(chosen.slice(0, 20));
  });
  test.each([[[]], [['bad-id']]])('rejects empty/invalid selection before player requests: %j', async (chosen: string[]) => {
    await expect(fetchSelected(chosen)).rejects.toThrow('valid YouTube video');
    expect(players()).toEqual([]);
    expect(captions()).toEqual([]);
  });
  test('rejects nonmember ID before fetching any selected captions', async () => {
    await expect(fetchSelected([id(0), 'notmember00'])).rejects.toThrow('do not belong to this channel scan');
    expect(players()).toEqual([]);
    expect(captions()).toEqual([]);
  });
});

describe('Public transcript boundaries and failure behavior', () => {
  test('chooses public English track and decodes caption entities', async () => {
    const result = await fetchSelected([id(0)]);
    expect(captions()[0].language).toBe('en');
    expect(result.transcripts[0].transcript).toContain('Evidence & outcomes');
    expect(result.transcripts[0].transcript).not.toContain('&amp;');
  });
  test('falls back to first public caption track when English is absent', async () => {
    tracks = ['fr', 'vi'];
    const result = await fetchSelected([id(0)]);
    expect(result.transcripts).toHaveLength(1);
    expect(captions()[0].language).toBe('fr');
  });
  test('caps normalized transcript at 80,000 characters', async () => {
    transcriptText.set(id(0), 'x'.repeat(90_000));
    const result = await fetchSelected([id(0)]);
    expect(result.transcripts[0].transcript).toHaveLength(80_000);
  });
  test('accepts 200 caption characters but reports a shorter transcript as failure', async () => {
    transcriptText.set(id(0), 'x'.repeat(199));
    transcriptText.set(id(1), 'y'.repeat(200));
    const result = await fetchSelected([id(0), id(1)]);
    expect(result.transcripts.map(row => row.video.id)).toEqual([id(1)]);
    expect(result.failures).toEqual([{ videoId: id(0), error: 'The public transcript is empty.' }]);
  });
  test('reports missing/private/deleted/HTTP failures separately while preserving successful selected source', async () => {
    modes.set(id(1), 'none'); modes.set(id(2), 'private'); modes.set(id(3), 'deleted'); modes.set(id(4), 'http-error');
    const result = await fetchSelected([id(0), id(1), id(2), id(3), id(4)]);
    expect(result.transcripts.map(row => row.video.id)).toEqual([id(0)]);
    expect(result.failures.map(row => row.videoId)).toEqual([id(1), id(2), id(3), id(4)]);
    expect(result.failures.slice(0, 3).every(row => row.error === 'No public transcript is available.')).toBe(true);
    expect(result.failures[3].error).toBe('YouTube returned HTTP 503');
    expect(captions().map(call => call.videoId)).toEqual([id(0)]);
  });
  test('all selected videos without public captions return no transcripts plus failure details', async () => {
    modes.set(id(0), 'none'); modes.set(id(1), 'private');
    const result = await fetchSelected([id(0), id(1)]);
    expect(result.transcripts).toEqual([]);
    expect(result.failures).toHaveLength(2);
    expect(captions()).toEqual([]);
  });
  test('rejects a caption URL outside YouTube without fetching that URL', async () => {
    modes.set(id(0), 'unsafe-caption-host');
    const result = await fetchSelected([id(0)]);
    expect(result.transcripts).toEqual([]);
    expect(result.failures[0].error).toBe('No public transcript is available.');
    expect(captions()).toEqual([]);
  });
  test('rejects oversized channel response before parsing it', async () => {
    pageTooLarge = true;
    await expect(scanYoutubeChannel('@baseline')).rejects.toThrow('response is too large');
    expect(players()).toEqual([]);
  });
  test('cancellation interrupts channel response-body reading', async () => {
    hangingBody = 'channel';
    const controller = new AbortController();
    const started = new Promise<void>(resolve => { bodyStarted = resolve; });
    const pending = scanYoutubeChannel('@baseline', controller.signal);
    await started;
    controller.abort(new Error('baseline channel cancelled'));
    await expect(pending).rejects.toThrow('baseline channel cancelled');
    expect(players()).toEqual([]);
  });
  test('cancellation during chosen caption fetch stops later batches and never fetches unselected content', async () => {
    hangingBody = 'caption';
    const controller = new AbortController();
    const started = new Promise<void>(resolve => { bodyStarted = resolve; });
    const chosen = Array.from({ length: 8 }, (_, index) => id(index));
    const pending = fetchSelected(chosen, controller.signal);
    await started;
    controller.abort(new Error('baseline captions cancelled'));
    await expect(pending).rejects.toThrow('baseline captions cancelled');
    expect(players()).toEqual(chosen.slice(0, 4));
    expect(captions().every(call => chosen.slice(0, 4).includes(call.videoId!))).toBe(true);
  });
});


describe('Progressive video-origin source guards', () => {
  test.each([
    `https://www.youtube.com/watch?v=${id(34)}&t=20&list=not-imported`,
    `https://youtube.com/watch?v=${id(34)}#ignored`,
    `https://youtu.be/${id(34)}?si=ignored`,
    `https://www.youtube.com/shorts/${id(34)}`,
  ])('canonicalizes supported video URL %s', (input: string) => {
    expect(normalizeYoutubeVideoUrl(input)).toBe(`https://www.youtube.com/watch?v=${id(34)}`);
    expect(calls).toEqual([]);
  });
  test.each([
    `http://www.youtube.com/watch?v=${id(34)}`,
    `https://www.youtube.com.evil.example/watch?v=${id(34)}`,
    `https://user:password@www.youtube.com/watch?v=${id(34)}`,
    `https://www.youtube.com:444/watch?v=${id(34)}`,
    'https://www.youtube.com/playlist?list=fixture',
    'https://www.youtube.com/@baseline',
    'https://www.youtube.com/watch?v=bad',
    `https://youtu.be/${id(34)}/extra`,
    `https://www.youtube.com/shorts/${id(34)}/extra`,
    `https://www.youtube.com/watch?v=${id(34)}&v=${id(1)}`,
  ])('rejects malformed/unsafe video URL before any fetch %s', (input: string) => {
    expect(() => normalizeYoutubeVideoUrl(input)).toThrow();
    expect(calls).toEqual([]);
  });
  test('new resolver also rejects unsafe channel authority before any fetch', async () => {
    for (const url of ['https://user:password@www.youtube.com/@baseline', 'https://www.youtube.com:444/@baseline']) await expect(resolveYoutubeSource(url)).rejects.toThrow('public HTTPS YouTube');
    expect(calls).toEqual([]);
  });
  test('new resolver preserves channel scan output and does not request captions', async () => {
    const source = await resolveYoutubeSource('@baseline');
    expect(source.kind).toBe('channel');
    if (source.kind !== 'channel') throw new Error('Expected channel source');
    expect(source.scan.videos).toHaveLength(30);
    expect(calls).toEqual([{ kind: 'channel' }]);
  });
  test('resolved video thumbnails cannot point to an untrusted host', async () => {
    watchThumbnailUrl = 'https://untrusted.example/track.png';
    const source = await resolveYoutubeSource(`https://youtu.be/${id(34)}`);
    expect(source.kind === 'video' && source.video.thumbnailUrl).toBe(null);
    expect(calls).toEqual([{ kind: 'watch', videoId: id(34) }]);
  });
  test('private/deleted or login-restricted watch metadata cannot trigger captions', async () => {
    watchStatus = 'LOGIN_REQUIRED';
    await expect(resolveYoutubeSource(`https://youtu.be/${id(34)}`)).rejects.toThrow('unavailable, private or requires sign-in');
    expect(players()).toEqual([]);
    expect(captions()).toEqual([]);
  });
  test('explicit channel expansion preserves old seed outside30 and fetches only seed plus selected extra', async () => {
    const imported = await fetchYoutubeVideoTranscripts({ videoUrl: `https://youtu.be/${id(34)}`, videoIds: [id(34), id(1)] });
    expect(imported.scan.videos.map(video => video.id)).toEqual([id(34), id(1)]);
    expect(imported.transcripts.map(row => row.video.id)).toEqual([id(34), id(1)]);
    expect(calls.filter(call => call.kind === 'channel')).toHaveLength(1);
    expect(players()).toEqual([id(34), id(1)]);
    expect(captions().map(call => call.videoId)).toEqual([id(34), id(1)]);
  });
  test('duplicate seed does not trigger channel expansion', async () => {
    const imported = await fetchYoutubeVideoTranscripts({ videoUrl: `https://youtu.be/${id(34)}`, videoIds: [id(34), id(34)] });
    expect(imported.transcripts).toHaveLength(1);
    expect(calls.filter(call => call.kind === 'channel')).toEqual([]);
    expect(players()).toEqual([id(34)]);
  });
  test('expanded channel identity must match resolved seed before any captions', async () => {
    watchChannelId = 'UC-other';
    await expect(fetchYoutubeVideoTranscripts({ videoUrl: `https://youtu.be/${id(34)}`, videoIds: [id(34), id(1)] })).rejects.toThrow('does not match the original video');
    expect(players()).toEqual([]);
    expect(captions()).toEqual([]);
  });
  test('extra video must belong to explicit channel scan before any captions', async () => {
    await expect(fetchYoutubeVideoTranscripts({ videoUrl: `https://youtu.be/${id(34)}`, videoIds: [id(34), 'notmember00'] })).rejects.toThrow('extra videos do not belong');
    expect(players()).toEqual([]);
    expect(captions()).toEqual([]);
  });
  test('seed cannot be omitted and twenty-source cap cannot be bypassed', async () => {
    await expect(fetchYoutubeVideoTranscripts({ videoUrl: `https://youtu.be/${id(34)}`, videoIds: [id(1)] })).rejects.toThrow('original video selected');
    await expect(fetchYoutubeVideoTranscripts({ videoUrl: `https://youtu.be/${id(34)}`, videoIds: [id(34), ...Array.from({ length: 20 }, (_, index) => id(index))] })).rejects.toThrow('between 1 and 20');
    expect(calls).toEqual([]);
  });
  test('no-caption seed reports failure without falling back to other channel content', async () => {
    modes.set(id(34), 'none');
    const imported = await fetchYoutubeVideoTranscripts({ videoUrl: `https://youtu.be/${id(34)}`, videoIds: [id(34)] });
    expect(imported.transcripts).toEqual([]);
    expect(imported.failures).toEqual([{ videoId: id(34), error: 'No public transcript is available.' }]);
    expect(calls.filter(call => call.kind === 'channel')).toEqual([]);
    expect(players()).toEqual([id(34)]);
  });
  test('selected extra caption failure remains partial without adding any unselected source', async () => {
    modes.set(id(1), 'none');
    const imported = await fetchYoutubeVideoTranscripts({ videoUrl: `https://youtu.be/${id(34)}`, videoIds: [id(34), id(1)] });
    expect(imported.transcripts.map(row => row.video.id)).toEqual([id(34)]);
    expect(imported.failures.map(row => row.videoId)).toEqual([id(1)]);
    expect(players()).toEqual([id(34), id(1)]);
  });
  test('video watch response body participates in cancellation', async () => {
    hangingBody = 'watch';
    const controller = new AbortController();
    const started = new Promise<void>(resolve => { bodyStarted = resolve; });
    const pending = resolveYoutubeSource(`https://youtu.be/${id(34)}`, controller.signal);
    await started;
    controller.abort(new Error('video metadata cancelled'));
    await expect(pending).rejects.toThrow('video metadata cancelled');
    expect(players()).toEqual([]);
    expect(calls.filter(call => call.kind === 'channel')).toEqual([]);
  });
});
