import { listPerspectives, readPerspective, savePerspectiveAvatar } from '../lib/perspectives/store';
import { fetchYoutubeChannelAvatar, scanYoutubeChannel } from '../lib/perspectives/youtube';

for (const summary of listPerspectives().filter((perspective) => !perspective.builtIn && !perspective.avatarFile)) {
  const stored = readPerspective(summary.id);
  const videoUrl = stored?.sources.find((source) => source.kind === 'youtube' && source.url)?.url;
  if (!videoUrl) continue;
  try {
    const oembed = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`);
    if (!oembed.ok) throw new Error(`oEmbed HTTP ${oembed.status}`);
    const authorUrl = String((await oembed.json() as { author_url?: unknown }).author_url || '');
    if (!authorUrl.startsWith('https://www.youtube.com/')) throw new Error('YouTube channel URL was not returned.');
    const scan = await scanYoutubeChannel(authorUrl);
    const avatar = await fetchYoutubeChannelAvatar(scan.channelAvatarUrl);
    if (!avatar || !savePerspectiveAvatar(summary.id, avatar)) throw new Error('Avatar could not be stored.');
    console.log(`Backfilled ${summary.name}: ${avatar.bytes.length} bytes`);
  } catch (error) {
    console.warn(`Skipped ${summary.name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
