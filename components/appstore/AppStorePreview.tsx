import { Store, type LucideIcon } from 'lucide-react';
import styles from './appstore.module.css';

/**
 * The window screenshot at the top of a card and in the details popup. Without
 * a screenshot it draws a generic app window carrying the product's own mark,
 * so every card keeps the same silhouette.
 */
export default function AppStorePreview({
  name,
  previewUrl,
  logo,
  Glyph = Store,
}: {
  name: string;
  previewUrl: string | null;
  logo: string | undefined;
  Glyph?: LucideIcon;
}) {
  return (
    <div className={styles.screen} aria-hidden="true">
      {previewUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className={styles.screenImage} src={previewUrl} alt="" loading="lazy" />
      ) : (
        <div className={styles.placeholder}>
          <div className={styles.placeholderChrome}>
            <i className={styles.placeholderDot} />
            <i className={styles.placeholderDot} />
            <i className={styles.placeholderDot} />
            <span className={styles.placeholderTitle}>{name}</span>
          </div>
          <div className={styles.placeholderBody}>
            <div className={styles.placeholderNav}>
              <span /><span /><span /><span /><span />
            </div>
            <div className={styles.placeholderMain}>
              <div className={styles.placeholderGlow} />
              {logo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className={styles.placeholderMark} src={logo} alt="" loading="lazy" />
              ) : (
                <Glyph size={44} strokeWidth={1.6} style={{ position: 'relative', color: 'var(--tone)' }} />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
