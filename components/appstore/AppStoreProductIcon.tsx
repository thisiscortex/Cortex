import type { LucideIcon } from 'lucide-react';
import styles from './appstore.module.css';

/** The rounded product tile: the product's own image, or its glyph on a tinted tile. */
export default function AppStoreProductIcon({
  name,
  logo,
  Glyph,
}: {
  name: string;
  logo: string | undefined;
  Glyph: LucideIcon;
}) {
  return (
    <div className={styles.appIcon} role="img" aria-label={name}>
      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className={styles.appIconImage} src={logo} alt="" loading="lazy" />
      ) : (
        <span className={styles.appIconGlyph}><Glyph size={38} strokeWidth={1.8} /></span>
      )}
    </div>
  );
}
