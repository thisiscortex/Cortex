'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { LucideIcon } from 'lucide-react';
import AppStorePreview from './AppStorePreview';
import styles from './appstore.module.css';

/**
 * The popup's screenshot area: the selected screenshot in the card's window
 * frame, with a thumbnail strip when a product has more than one. With none it
 * falls back to the generic window preview.
 */
export default function AppStoreGallery({
  name,
  previews,
  logo,
  Glyph,
}: {
  name: string;
  previews: readonly string[];
  logo: string | undefined;
  Glyph: LucideIcon;
}) {
  const t = useTranslations('appstore.store');
  const [selected, setSelected] = useState(0);
  const index = Math.min(selected, Math.max(previews.length - 1, 0));
  return (
    <>
      <AppStorePreview name={name} previewUrl={previews[index] ?? null} logo={logo} Glyph={Glyph} />
      {previews.length > 1 && (
        <div className={styles.thumbs} role="group" aria-label={t('screenshots')}>
          {previews.map((url, position) => (
            <button
              key={url}
              type="button"
              className={styles.thumb}
              aria-label={t('showScreenshot', { number: position + 1 })}
              aria-pressed={position === index}
              onClick={() => setSelected(position)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </>
  );
}
