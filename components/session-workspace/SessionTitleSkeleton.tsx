import styles from './SessionTitleSkeleton.module.css';

/**
 * Placeholder for a session title that is still being generated, so the raw
 * first message never flashes as the title. `size` matches the line it stands in for.
 */
export function SessionTitleSkeleton({ label, size = 'row' }: { label: string; size?: 'row' | 'header' }) {
  return (
    <span className={`${styles.root} ${size === 'header' ? styles.header : styles.row}`} role="status" aria-label={label}>
      <span className={styles.bar} aria-hidden="true" />
    </span>
  );
}
