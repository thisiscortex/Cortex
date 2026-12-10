'use client';

import styles from './project-tags.module.css';

/** A label-shaped color chip; `color` null draws the empty outline. */
export function TagGlyph({ color }: { color: string | null }) {
  return <span aria-hidden="true" className={`${styles.glyph}${color ? '' : ` ${styles.glyphEmpty}`}`} style={color ? { background: color } : undefined} />;
}
