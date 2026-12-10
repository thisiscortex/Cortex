import type { CSSProperties } from 'react';
import styles from './section-feature.module.css';

/** `#rrggbb` → `r, g, b` for the CSS tint; anything else keeps the theme accent. */
function accentRgb(hex: string): string | undefined {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return match ? match.slice(1).map((part) => parseInt(part, 16)).join(', ') : undefined;
}

/** Class + inline style that light a `.control-section` in its feature hue. */
export function featuredSection(accent: string): { className: string; style: CSSProperties | undefined } {
  const rgb = accentRgb(accent);
  return {
    className: styles.featured,
    style: rgb ? ({ '--section-rgb': rgb } as CSSProperties) : undefined,
  };
}

/** The store-style tile shown at the start of a featured section's header. */
export function SectionFeatureIcon({ src }: { src: string }) {
  return <img className={styles.icon} src={src} alt="" aria-hidden="true" />;
}
