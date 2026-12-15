import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Paperclip } from 'lucide-react';
import MediaPreviewModal from '@/components/MediaPreviewModal';
import type { MessageImage } from '@/lib/types';
import { useImageContextMenu } from './ImageContextMenu';
import styles from './ImageResultGallery.module.css';

function previewHref(url: string): string {
  if (url.startsWith('data:')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}variant=preview`;
}

/**
 * A turn's result images, laid out like Codex: the selected image large, with
 * a thumbnail rail to pick among the rest. A single image shows alone.
 */
export function ImageResultGallery({ images }: { images: MessageImage[] }) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('chat');
  const [selected, setSelected] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const { onImageContextMenu, menu } = useImageContextMenu();
  if (!images.length) return null;

  const index = Math.min(selected, images.length - 1);
  const current = images[index];
  const markFailed = (url: string) => setFailed((prev) => new Set(prev).add(url));

  return (
    <div className={styles.gallery} role="group" aria-label={t('imageGallery', { count: images.length })}>
      {failed.has(current.url) ? (
        <a className={styles.fallback} href={previewHref(current.url)} target="_blank" rel="noreferrer">
          <Paperclip size={13} strokeWidth={2.2} aria-hidden="true" />
          {current.name}
        </a>
      ) : (
        <button
          type="button"
          className={styles.stage}
          title={ui('previewValue', { value: current.name })}
          aria-label={ui('previewValue', { value: current.name })}
          onClick={() => setPreviewOpen(true)}
          onContextMenu={(event) => onImageContextMenu(event, current, previewHref(current.url))}
        >
          <img
            key={current.url}
            className={styles.stageImage}
            src={current.url}
            alt={current.name}
            onError={() => markFailed(current.url)}
          />
        </button>
      )}
      {images.length > 1 ? (
        <div className={styles.rail}>
          {images.map((image, i) => (
            <button
              key={image.url}
              type="button"
              className={`${styles.thumb}${i === index ? ` ${styles.thumbSelected}` : ''}`}
              aria-pressed={i === index}
              aria-label={t('showImage', { index: i + 1, count: images.length })}
              onClick={() => setSelected(i)}
              onContextMenu={(event) => onImageContextMenu(event, image, previewHref(image.url))}
            >
              {failed.has(image.url) ? (
                <Paperclip size={14} strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <img src={image.url} alt="" loading="lazy" onError={() => markFailed(image.url)} />
              )}
            </button>
          ))}
        </div>
      ) : null}
      <MediaPreviewModal
        item={previewOpen ? {
          kind: 'image',
          name: current.name,
          href: previewHref(current.url),
        } : null}
        onClose={() => setPreviewOpen(false)}
      />
      {menu}
    </div>
  );
}
