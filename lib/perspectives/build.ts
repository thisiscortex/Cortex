import { compilePerspective } from './compiler';
import { savePerspective } from './store';
import { readBrainPreferences, writeBrainPreferences } from './preferences';
import { fetchYoutubeChannelAvatar, fetchYoutubeTranscripts, fetchYoutubeVideoTranscripts, normalizeYoutubeVideoUrl, normalizeYoutubeChannelUrl } from './youtube';
import { normalizePerspectiveCategories, YOUTUBE_VIDEO_ID_RE } from './types';
import type { YoutubeTranscriptProgress } from './youtube';

export class BrainBuildError extends Error {
  constructor(message: string, public readonly status = 422) { super(message); }
}

export function validateBrainBuild(body: Record<string, unknown>) {
  const categories = normalizePerspectiveCategories(body.categories);
  if (!categories.length) throw new BrainBuildError('Choose a Brain category.', 400);
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  if (body.kind === 'youtube') {
    if (typeof body.channelUrl !== 'string' || !Array.isArray(body.videoIds)) throw new BrainBuildError('channelUrl and videoIds are required.', 400);
    if (!body.videoIds.length || body.videoIds.length > 20 || body.videoIds.some(id => typeof id !== 'string' || !YOUTUBE_VIDEO_ID_RE.test(id))) throw new BrainBuildError('Choose between 1 and 20 valid YouTube videos.', 400);
    return { kind: 'youtube' as const, name, categories, channelUrl: normalizeYoutubeChannelUrl(body.channelUrl), videoIds: [...new Set(body.videoIds as string[])] };
  }
  if (body.kind === 'youtube-video') {
    if (body.channelUrl !== undefined || body.sources !== undefined) throw new BrainBuildError('Video-origin builds do not accept channelUrl or manual sources.', 400);
    if (typeof body.videoUrl !== 'string' || !Array.isArray(body.videoIds)) throw new BrainBuildError('videoUrl and videoIds are required.', 400);
    const videoUrl = normalizeYoutubeVideoUrl(body.videoUrl);
    if (!body.videoIds.length || body.videoIds.length > 20 || body.videoIds.some(id => typeof id !== 'string' || !YOUTUBE_VIDEO_ID_RE.test(id))) throw new BrainBuildError('Choose between 1 and 20 valid YouTube videos.', 400);
    const videoIds = [...new Set(body.videoIds as string[])];
    if (!videoIds.includes(new URL(videoUrl).searchParams.get('v')!)) throw new BrainBuildError('Keep the original video selected.', 400);
    return { kind: 'youtube-video' as const, name, categories, videoUrl, videoIds };
  }
  if (body.kind !== 'manual') throw new BrainBuildError('kind must be youtube, youtube-video or manual.', 400);
  const sources = (Array.isArray(body.sources) ? body.sources : []).slice(0, 20).flatMap((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    const transcript = typeof row.transcript === 'string' ? row.transcript.trim().slice(0, 128 * 1024) : '';
    if (transcript.length < 200) return [];
    const title = typeof row.title === 'string' ? row.title.trim().slice(0, 300) : '';
    return [{ id: `manual-${index + 1}`, kind: 'manual' as const, title: title || `Manual source ${index + 1}`, transcript }];
  });
  if (!sources.length) throw new BrainBuildError('Add at least one transcript with 200 characters.');
  return { kind: 'manual' as const, name: name || 'Custom Brain', categories, sources };
}

export type BrainBuildInput = ReturnType<typeof validateBrainBuild>;
/** Trusted rebuild snapshots retain their existing source IDs, kind and provenance. */
export type PreparedBrainBuildInput = Omit<Extract<BrainBuildInput, { kind: 'manual' }>, 'sources'> & { sources: Parameters<typeof compilePerspective>[0]['sources'] };
export type BrainBuildPhase = 'queued' | 'fetching' | 'compiling' | 'saving' | 'done';
export async function buildBrain(input: BrainBuildInput | PreparedBrainBuildInput, options: { signal?: AbortSignal; onPhase?: (phase: BrainBuildPhase) => void; onProgress?: (progress: YoutubeTranscriptProgress) => void; canPublish?: () => boolean } = {}) {
  options.signal?.throwIfAborted();
  let sources: Parameters<typeof compilePerspective>[0]['sources'];
  let failures: Array<{ videoId: string; error: string }> = [];
  let avatar: Awaited<ReturnType<typeof fetchYoutubeChannelAvatar>> = null;
  let name = input.name;
  if (input.kind === 'youtube' || input.kind === 'youtube-video') {
    options.onPhase?.('fetching');
    const imported = input.kind === 'youtube-video'
      ? await fetchYoutubeVideoTranscripts({ ...input, signal: options.signal, onProgress: options.onProgress })
      : await fetchYoutubeTranscripts({ ...input, signal: options.signal, onProgress: options.onProgress });
    failures = imported.failures;
    if (!imported.transcripts.length) throw new BrainBuildError('No selected video produced a public transcript.');
    name ||= imported.scan.channelName;
    avatar = await fetchYoutubeChannelAvatar(imported.scan.channelAvatarUrl, options.signal).catch(() => null);
    sources = imported.transcripts.map(({ video, transcript }) => ({ id: video.id, kind: 'youtube', title: video.title, url: `https://www.youtube.com/watch?v=${video.id}`, transcript }));
  } else sources = input.sources;
  options.signal?.throwIfAborted();
  options.onPhase?.('compiling');
  const compiled = await compilePerspective({ name, sources, signal: options.signal });
  options.signal?.throwIfAborted();
  if (options.canPublish && !options.canPublish()) throw new BrainBuildError('Brain build authority is no longer active.');
  options.onPhase?.('saving');
  const perspective = savePerspective({ ...compiled, name: compiled.name || name, categories: input.categories, markdown: compiled.perspectiveMarkdown, sources, avatar: avatar || undefined });
  const preferences = readBrainPreferences();
  writeBrainPreferences({ pinnedIds: [perspective.id, ...preferences.pinnedIds.filter(id => id !== perspective.id)].slice(0, 100) });
  options.onPhase?.('done');
  return { perspective, failures };
}
