'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Play } from 'lucide-react';

/** YouTube player that loads the third-party frame only after a click. */
export default function ChatGptVideo({ videoId, title }: { videoId: unknown; title: unknown }) {
  const ui = useTranslations('interfaceLabels');
  const [playing, setPlaying] = useState(false);
  if (typeof videoId !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;
  const label = typeof title === 'string' && title ? title : 'YouTube video';
  return <span className="cortex-gpt-video">
    {playing
      ? <iframe src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1`} title={label}
          allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
      : <button type="button" onClick={() => setPlaying(true)} aria-label={ui('playValue', { value: label })}>
          <img src={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`} alt="" loading="lazy" referrerPolicy="no-referrer" />
          <Play size={36} aria-hidden="true" />
        </button>}
  </span>;
}
