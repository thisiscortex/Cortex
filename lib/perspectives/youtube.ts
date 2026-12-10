import { YoutubeChannelScan, YoutubeVideoCandidate, YoutubeSourceResolution, YOUTUBE_VIDEO_ID_RE } from './types';

const WEB_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/142 Safari/537.36';
const ANDROID_USER_AGENT = 'com.google.android.youtube/20.10.38 (Linux; U; Android 11) gzip';
const ANDROID_CLIENT_VERSION = '20.10.38';
const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const MAX_TRANSCRIPT_CHARS = 80_000;
const FETCH_TIMEOUT_MS = 30_000;
const MAX_AVATAR_BYTES = 1024 * 1024;
const AVATAR_HOSTS = new Set(['yt3.googleusercontent.com', 'yt3.ggpht.com', 'yt3.google.com']);

type UnknownRecord = Record<string, unknown>;

function record(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

async function boundedFetch(url: string, init: RequestInit = {}, maximum = MAX_PAGE_BYTES): Promise<Response> {
  const controller = new AbortController();
  const abort = () => controller.abort(init.signal?.reason);
  if (init.signal?.aborted) abort();
  else init.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error('YouTube request timed out.')), FETCH_TIMEOUT_MS);
  timer.unref?.();
  try {
    const response = await fetch(url, { ...init, redirect: init.redirect ?? 'follow', signal: controller.signal });
    if (!response.ok) throw new Error(`YouTube returned HTTP ${response.status}`);
    const length = Number(response.headers.get('content-length') || 0);
    if (length > maximum) throw new Error('YouTube response is too large');
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (reader) {
      try {
        while (true) {
          controller.signal.throwIfAborted();
          const result = await reader.read();
          if (result.done) break;
          total += result.value.byteLength;
          if (total > maximum) throw new Error('YouTube response is too large');
          chunks.push(result.value);
        }
      } finally { await reader.cancel().catch(() => {}); }
    }
    controller.signal.throwIfAborted();
    const buffered = new Response(Buffer.concat(chunks), { status: response.status, headers: response.headers });
    Object.defineProperty(buffered, 'url', { value: response.url || url });
    return buffered;
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener('abort', abort);
  }
}

async function boundedText(response: Response, maximum = MAX_PAGE_BYTES): Promise<string> {
  const value = await response.text();
  if (Buffer.byteLength(value, 'utf8') > maximum) throw new Error('YouTube response is too large');
  return value;
}

export function normalizeYoutubeChannelUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim().startsWith('@')
      ? `https://www.youtube.com/${input.trim()}`
      : input.trim());
  } catch {
    throw new Error('Enter a valid YouTube channel URL or @handle.');
  }
  if (url.protocol !== 'https:' || (url.hostname !== 'youtube.com' && url.hostname !== 'www.youtube.com')) {
    throw new Error('Only public youtube.com channel URLs are supported.');
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (!parts.length || (!parts[0].startsWith('@') && parts[0] !== 'channel' && parts[0] !== 'c' && parts[0] !== 'user')) {
    throw new Error('Enter a YouTube channel URL, not a video or playlist URL.');
  }
  const identityParts = parts[0].startsWith('@') ? parts.slice(0, 1) : parts.slice(0, 2);
  url.search = '';
  url.hash = '';
  url.pathname = `/${identityParts.join('/')}/videos`;
  return url.toString();
}

function publicYoutubeUrl(input: string): URL {
  let url: URL;
  try { url = new URL(input.trim().startsWith('@') ? `https://www.youtube.com/${input.trim()}` : input.trim()); }
  catch { throw new Error('Enter a valid YouTube video or channel URL.'); }
  if (url.protocol !== 'https:' || !['youtube.com', 'www.youtube.com', 'youtu.be'].includes(url.hostname)
    || url.username || url.password || url.port) throw new Error('Only public HTTPS YouTube URLs without credentials or custom ports are supported.');
  return url;
}

/** Normalize only video URL shapes; never reinterpret a playlist/channel as a video. */
export function normalizeYoutubeVideoUrl(input: string): string {
  const url = publicYoutubeUrl(input);
  const parts = url.pathname.split('/').filter(Boolean);
  let id: string | null = null;
  if (url.hostname === 'youtu.be' && parts.length === 1) id = parts[0];
  else if (url.hostname !== 'youtu.be' && url.pathname === '/watch' && url.searchParams.getAll('v').length === 1) id = url.searchParams.get('v');
  else if (url.hostname !== 'youtu.be' && parts.length === 2 && parts[0] === 'shorts') id = parts[1];
  if (!id || !YOUTUBE_VIDEO_ID_RE.test(id)) throw new Error('Enter a YouTube watch, youtu.be or Shorts video URL.');
  return `https://www.youtube.com/watch?v=${id}`;
}

/** Video resolution reads only the public watch page, never its channel catalog. */
export async function resolveYoutubeSource(input: string, signal?: AbortSignal): Promise<YoutubeSourceResolution> {
  const url = publicYoutubeUrl(input);
  if (url.hostname === 'youtu.be' || url.pathname === '/watch' || url.pathname.startsWith('/shorts/')) {
    return (await videoPage(input, signal)).source;
  }
  return { kind: 'channel', scan: await scanYoutubeChannel(input, signal) };
}

function extractAssignedJson(html: string, marker: string): unknown {
  const markerIndex = html.indexOf(marker);
  if (markerIndex < 0) throw new Error('YouTube channel data was not found.');
  const start = html.indexOf('{', markerIndex + marker.length);
  if (start < 0) throw new Error('YouTube channel data is malformed.');
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < html.length; index += 1) {
    const char = html[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}' && --depth === 0) return JSON.parse(html.slice(start, index + 1));
  }
  throw new Error('YouTube channel data is incomplete.');
}

function firstThumbnail(value: unknown): string | null {
  const rows = Array.isArray(value) ? value : [];
  const url = rows.map((row) => text(record(row)?.url)).find(Boolean);
  return url || null;
}

function safeThumbnailUrl(value: unknown): string | null {
  const raw = firstThumbnail(value);
  if (!raw) return null;
  const normalized = raw.startsWith('//') ? `https:${raw}` : raw;
  try {
    const url = new URL(normalized);
    return url.protocol === 'https:' && AVATAR_HOSTS.has(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

function durationFromLockup(lockup: UnknownRecord): string | null {
  const image = record(record(lockup.contentImage)?.thumbnailViewModel);
  const overlays = Array.isArray(image?.overlays) ? image.overlays : [];
  for (const overlay of overlays) {
    const badges = record(record(overlay)?.thumbnailBottomOverlayViewModel)?.badges;
    if (!Array.isArray(badges)) continue;
    for (const badge of badges) {
      const label = text(record(record(badge)?.thumbnailBadgeViewModel)?.text);
      if (label) return label;
    }
  }
  return null;
}

function videoFromLockup(lockup: UnknownRecord): YoutubeVideoCandidate | null {
  const id = text(lockup.contentId);
  if (lockup.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO' || !YOUTUBE_VIDEO_ID_RE.test(id)) return null;
  const metadata = record(record(lockup.metadata)?.lockupMetadataViewModel);
  const title = text(record(metadata?.title)?.content);
  if (!title) return null;
  const rows = record(metadata?.metadata)?.contentMetadataViewModel;
  const metadataRows = Array.isArray(record(rows)?.metadataRows) ? record(rows)!.metadataRows as unknown[] : [];
  const labels: string[] = [];
  for (const row of metadataRows) {
    const parts = Array.isArray(record(row)?.metadataParts) ? record(row)!.metadataParts as unknown[] : [];
    for (const part of parts) {
      const label = text(record(record(part)?.text)?.content);
      if (label) labels.push(label);
    }
  }
  const thumbnail = record(record(record(lockup.contentImage)?.thumbnailViewModel)?.image);
  return {
    id,
    title,
    durationLabel: durationFromLockup(lockup),
    publishedLabel: labels.find((label) => /(?:ago|hour|day|week|month|year)/i.test(label)) || null,
    thumbnailUrl: firstThumbnail(thumbnail?.sources),
  };
}

function videoFromLegacy(renderer: UnknownRecord): YoutubeVideoCandidate | null {
  const id = text(renderer.videoId);
  if (!YOUTUBE_VIDEO_ID_RE.test(id)) return null;
  const titleRow = record(renderer.title);
  const runs = Array.isArray(titleRow?.runs) ? titleRow.runs : [];
  const title = runs.map((run) => text(record(run)?.text)).join('').trim() || text(titleRow?.simpleText);
  if (!title) return null;
  return {
    id,
    title,
    durationLabel: text(record(renderer.lengthText)?.simpleText) || null,
    publishedLabel: text(record(renderer.publishedTimeText)?.simpleText) || null,
    thumbnailUrl: firstThumbnail(record(renderer.thumbnail)?.thumbnails),
  };
}

function scanTree(value: unknown, videos: YoutubeVideoCandidate[], channel: { id: string; name: string; avatarUrl: string }): void {
  if (Array.isArray(value)) {
    for (const item of value) scanTree(item, videos, channel);
    return;
  }
  const row = record(value);
  if (!row) return;
  const metadata = record(row.channelMetadataRenderer);
  if (metadata) {
    channel.id ||= text(metadata.externalId);
    channel.name ||= text(metadata.title);
    channel.avatarUrl ||= safeThumbnailUrl(record(metadata.avatar)?.thumbnails) || '';
  }
  const candidate = record(row.lockupViewModel)
    ? videoFromLockup(record(row.lockupViewModel)!)
    : record(row.videoRenderer)
      ? videoFromLegacy(record(row.videoRenderer)!)
      : null;
  if (candidate && !videos.some((video) => video.id === candidate.id)) videos.push(candidate);
  for (const child of Object.values(row)) scanTree(child, videos, channel);
}

async function channelPage(input: string, signal?: AbortSignal): Promise<{ scan: YoutubeChannelScan; apiKey: string }> {
  const channelUrl = normalizeYoutubeChannelUrl(input);
  const response = await boundedFetch(channelUrl, { headers: { 'User-Agent': WEB_USER_AGENT, 'Accept-Language': 'en-US,en;q=0.9' }, signal });
  const html = await boundedText(response);
  const initial = extractAssignedJson(html, 'var ytInitialData = ');
  const videos: YoutubeVideoCandidate[] = [];
  const channel = { id: '', name: '', avatarUrl: '' };
  scanTree(initial, videos, channel);
  const apiKey = /"INNERTUBE_API_KEY":"([^"]+)"/.exec(html)?.[1] || '';
  if (!channel.id || !channel.name || !apiKey || videos.length === 0) {
    throw new Error('This YouTube channel could not be read.');
  }
  return { scan: { channelId: channel.id, channelName: channel.name, channelUrl, channelAvatarUrl: channel.avatarUrl || null, videos: videos.slice(0, 30) }, apiKey };
}

function safeVideoThumbnailUrl(value: unknown): string | null {
  const raw = firstThumbnail(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
      && ['i.ytimg.com', 'img.youtube.com'].includes(url.hostname) ? url.toString() : null;
  } catch { return null; }
}

function ownerAvatar(value: unknown, channelId: string): string | null {
  if (Array.isArray(value)) {
    for (const item of value) { const avatar = ownerAvatar(item, channelId); if (avatar) return avatar; }
    return null;
  }
  const row = record(value);
  if (!row) return null;
  const owner = record(row.videoOwnerRenderer);
  if (text(record(record(owner?.navigationEndpoint)?.browseEndpoint)?.browseId) === channelId) {
    const avatar = safeThumbnailUrl(record(owner?.thumbnail)?.thumbnails);
    if (avatar) return avatar;
  }
  for (const child of Object.values(row)) { const avatar = ownerAvatar(child, channelId); if (avatar) return avatar; }
  return null;
}

async function videoPage(input: string, signal?: AbortSignal): Promise<{ source: Extract<YoutubeSourceResolution, { kind: 'video' }>; apiKey: string }> {
  const videoUrl = normalizeYoutubeVideoUrl(input);
  const response = await boundedFetch(videoUrl, { headers: { 'User-Agent': WEB_USER_AGENT, 'Accept-Language': 'en-US,en;q=0.9' }, redirect: 'error', signal });
  if (normalizeYoutubeVideoUrl(response.url) !== videoUrl) throw new Error('YouTube video redirected to an unsupported URL.');
  const html = await boundedText(response);
  let player: UnknownRecord | null;
  try { player = record(extractAssignedJson(html, 'ytInitialPlayerResponse = ')); }
  catch { throw new Error('This public YouTube video could not be read.'); }
  const details = record(player?.videoDetails);
  const playability = record(player?.playabilityStatus);
  if ((playability && text(playability.status) !== 'OK') || details?.isPrivate === true) throw new Error('This YouTube video is unavailable, private or requires sign-in.');
  const id = text(details?.videoId);
  const title = text(details?.title).slice(0, 300);
  const channelId = text(details?.channelId);
  const channelName = text(details?.author).slice(0, 100);
  const apiKey = /"INNERTUBE_API_KEY":"([^"]+)"/.exec(html)?.[1] || '';
  if (id !== new URL(videoUrl).searchParams.get('v') || !title || !/^[A-Za-z0-9_-]{1,100}$/.test(channelId) || !channelName || !apiKey) {
    throw new Error('This YouTube video is missing public video or channel metadata.');
  }
  let channelAvatarUrl: string | null = null;
  try { channelAvatarUrl = ownerAvatar(extractAssignedJson(html, 'var ytInitialData = '), channelId); } catch { /* Channel avatar is optional. */ }
  const seconds = Number(details?.lengthSeconds);
  const durationLabel = Number.isFinite(seconds) && seconds >= 0
    ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : null;
  const video: YoutubeVideoCandidate = { id, title, durationLabel, publishedLabel: null, thumbnailUrl: safeVideoThumbnailUrl(record(details?.thumbnail)?.thumbnails) };
  return { source: { kind: 'video', videoUrl, video, channelId, channelName, channelUrl: `https://www.youtube.com/channel/${channelId}/videos`, channelAvatarUrl }, apiKey };
}

export async function scanYoutubeChannel(input: string, signal?: AbortSignal): Promise<YoutubeChannelScan> {
  return (await channelPage(input, signal)).scan;
}

export async function fetchYoutubeChannelAvatar(value: string | null, signal?: AbortSignal): Promise<{ bytes: Uint8Array; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' } | null> {
  if (!value) return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || !AVATAR_HOSTS.has(url.hostname)) return null;
  const response = await boundedFetch(url.toString(), { headers: { 'User-Agent': WEB_USER_AGENT }, signal }, MAX_AVATAR_BYTES);
  const finalUrl = new URL(response.url);
  if (finalUrl.protocol !== 'https:' || !AVATAR_HOSTS.has(finalUrl.hostname)) throw new Error('YouTube avatar redirected to an unsupported host.');
  const mimeType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (mimeType !== 'image/jpeg' && mimeType !== 'image/png' && mimeType !== 'image/webp') throw new Error('YouTube avatar is not a supported image.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_AVATAR_BYTES) throw new Error('YouTube avatar is empty or too large.');
  return { bytes, mimeType };
}

function decodeXml(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function transcriptFromTimedText(xml: string): string {
  const parts = [...xml.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)]
    .map((match) => decodeXml(match[1]))
    .filter(Boolean);
  return parts.join(' ').slice(0, MAX_TRANSCRIPT_CHARS);
}

async function fetchYoutubeTranscriptWithKey(videoId: string, apiKey: string, signal?: AbortSignal): Promise<string> {
  if (!YOUTUBE_VIDEO_ID_RE.test(videoId)) throw new Error('Invalid YouTube video id.');
  // shortcut: YouTube has no public transcript download API for third-party videos;
  // upgrade this pinned Android client when the player endpoint stops returning public captions.
  const playerResponse = await boundedFetch(`https://www.youtube.com/youtubei/v1/player?key=${encodeURIComponent(apiKey)}&prettyPrint=false`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', 'User-Agent': ANDROID_USER_AGENT },
    body: JSON.stringify({
      context: { client: { clientName: 'ANDROID', clientVersion: ANDROID_CLIENT_VERSION, androidSdkVersion: 30, hl: 'en', gl: 'US' } },
      videoId,
      contentCheckOk: true,
      racyCheckOk: true,
    }),
  });
  const player = record(await playerResponse.json());
  const renderer = record(record(player?.captions)?.playerCaptionsTracklistRenderer);
  const tracks = Array.isArray(renderer?.captionTracks) ? renderer.captionTracks : [];
  const selected = tracks.map(record).find((track) => track?.languageCode === 'en') || tracks.map(record).find(Boolean);
  const baseUrl = text(selected?.baseUrl);
  if (!baseUrl.startsWith('https://www.youtube.com/api/timedtext')) throw new Error('No public transcript is available.');
  const transcriptResponse = await boundedFetch(baseUrl, { headers: { 'User-Agent': ANDROID_USER_AGENT }, signal }, 2 * 1024 * 1024);
  const transcript = transcriptFromTimedText(await boundedText(transcriptResponse, 2 * 1024 * 1024));
  if (transcript.length < 200) throw new Error('The public transcript is empty.');
  return transcript;
}

export interface YoutubeTranscriptProgress { total: number; processed: number; succeeded: number; failed: number }

export async function fetchYoutubeTranscripts(input: {
  channelUrl: string;
  videoIds: string[];
  signal?: AbortSignal;
  onProgress?: (progress: YoutubeTranscriptProgress) => void;
}): Promise<{ scan: YoutubeChannelScan; transcripts: Array<{ video: YoutubeVideoCandidate; transcript: string }>; failures: Array<{ videoId: string; error: string }> }> {
  const { scan, apiKey } = await channelPage(input.channelUrl, input.signal);
  const selected = [...new Set(input.videoIds)].slice(0, 20);
  if (selected.length === 0 || selected.some((id) => !YOUTUBE_VIDEO_ID_RE.test(id))) throw new Error('Choose at least one valid YouTube video.');
  const byId = new Map(scan.videos.map((video) => [video.id, video]));
  if (selected.some((id) => !byId.has(id))) throw new Error('One or more videos do not belong to this channel scan.');
  return { scan, ...await fetchSelectedTranscriptSources(scan.videos, selected, apiKey, input.signal, input.onProgress) };
}

async function fetchSelectedTranscriptSources(videos: YoutubeVideoCandidate[], selected: string[], apiKey: string, signal?: AbortSignal, onProgress?: (progress: YoutubeTranscriptProgress) => void) {
  const byId = new Map(videos.map(video => [video.id, video]));
  const transcripts: Array<{ video: YoutubeVideoCandidate; transcript: string }> = [];
  const failures: Array<{ videoId: string; error: string }> = [];
  let succeeded = 0, failed = 0;
  onProgress?.({ total: selected.length, processed: 0, succeeded, failed });
  for (let offset = 0; offset < selected.length; offset += 4) {
    signal?.throwIfAborted();
    const batch = selected.slice(offset, offset + 4);
    const results = await Promise.all(batch.map(async (videoId) => {
      let result;
      try {
        result = { ok: true as const, videoId, transcript: await fetchYoutubeTranscriptWithKey(videoId, apiKey, signal) };
      } catch (error) {
        result = { ok: false as const, videoId, error: error instanceof Error ? error.message : 'Transcript failed' };
      }
      signal?.throwIfAborted();
      if (result.ok) ++succeeded; else ++failed;
      onProgress?.({ total: selected.length, processed: succeeded + failed, succeeded, failed });
      return result;
    }));
    for (const result of results) {
      const video = byId.get(result.videoId)!;
      if (result.ok) transcripts.push({ video, transcript: result.transcript });
      else failures.push({ videoId: result.videoId, error: result.error });
    }
  }
  signal?.throwIfAborted();
  return { transcripts, failures };
}

/** A seed video is valid independently of the channel's latest thirty candidates. */
export async function fetchYoutubeVideoTranscripts(input: { videoUrl: string; videoIds: string[]; signal?: AbortSignal; onProgress?: (progress: YoutubeTranscriptProgress) => void }): Promise<Awaited<ReturnType<typeof fetchYoutubeTranscripts>>> {
  const videoUrl = normalizeYoutubeVideoUrl(input.videoUrl);
  const seedId = new URL(videoUrl).searchParams.get('v')!;
  const selected = [...new Set(input.videoIds)];
  if (selected.length === 0 || selected.length > 20 || selected.some(id => !YOUTUBE_VIDEO_ID_RE.test(id))) throw new Error('Choose between 1 and 20 valid YouTube videos.');
  if (!selected.includes(seedId)) throw new Error('Keep the original video selected.');
  const { source, apiKey } = await videoPage(videoUrl, input.signal);
  const byId = new Map([[seedId, source.video]]);
  const extras = selected.filter(id => id !== seedId);
  if (extras.length) {
    const channel = await channelPage(source.channelUrl, input.signal);
    if (channel.scan.channelId !== source.channelId) throw new Error('The selected channel does not match the original video.');
    for (const video of channel.scan.videos) byId.set(video.id, video);
    if (extras.some(id => !byId.has(id))) throw new Error('One or more extra videos do not belong to this channel scan.');
  }
  // Preserve the resolved seed even when the channel catalog contains another entry for it.
  byId.set(seedId, source.video);
  const scan: YoutubeChannelScan = { channelId: source.channelId, channelName: source.channelName, channelUrl: source.channelUrl, channelAvatarUrl: source.channelAvatarUrl, videos: selected.map(id => byId.get(id)!) };
  return { scan, ...await fetchSelectedTranscriptSources(scan.videos, selected, apiKey, input.signal, input.onProgress) };
}
