import { formatBytes } from './format';
import styles from './storage.module.css';

export type StorageTone = 'code' | 'runtime' | 'app' | 'other' | 'extra' | 'models' | 'cache' | 'codex' | 'providers';

export interface StorageSegment {
  id: string;
  label: string;
  bytes: number;
  tone: StorageTone;
}

const TONE_CLASS: Record<StorageTone, string> = {
  code: styles.toneCode,
  runtime: styles.toneRuntime,
  app: styles.toneApp,
  other: styles.toneOther,
  extra: styles.toneExtra,
  models: styles.toneModels,
  cache: styles.toneCache,
  codex: styles.toneCodex,
  providers: styles.toneProviders,
};

/** The CSS variable holding each tone's colour, for rows that tint themselves with it. */
export const TONE_VAR: Record<StorageTone, string> = {
  code: 'var(--storage-code)',
  runtime: 'var(--storage-runtime)',
  app: 'var(--storage-app)',
  other: 'var(--storage-other)',
  extra: 'var(--storage-extra)',
  models: 'var(--storage-models)',
  cache: 'var(--storage-cache)',
  codex: 'var(--storage-codex)',
  providers: 'var(--storage-providers)',
};

/** A stacked bar over a swatch legend. Presentational: bytes in, nothing fetched. */
export default function StorageBreakdown({
  segments,
  barLabel,
  locale,
  compact = false,
}: {
  segments: StorageSegment[];
  barLabel: string;
  locale?: string;
  compact?: boolean;
}) {
  const total = segments.reduce((sum, segment) => sum + segment.bytes, 0);
  return (
    <div className={styles.breakdown}>
      <div
        className={`${styles.bar}${compact ? ` ${styles.barCompact}` : ''}`}
        role="img"
        aria-label={`${barLabel}: ${segments.map((s) => `${s.label} ${formatBytes(s.bytes, locale)}`).join(', ')}`}
      >
        {total > 0 && segments.filter((s) => s.bytes > 0).map((segment) => (
          <span
            key={segment.id}
            className={`${styles.segment} ${TONE_CLASS[segment.tone]}`}
            // A sliver stays visible so a small non-zero group is not mistaken for empty.
            style={{ flexGrow: segment.bytes, minWidth: 3 }}
          />
        ))}
      </div>
      <ul className={styles.legend}>
        {segments.map((segment) => (
          <li key={segment.id} className={styles.legendItem}>
            <span className={`${styles.swatch} ${TONE_CLASS[segment.tone]}`} aria-hidden="true" />
            <span>{segment.label}</span>
            <span className={styles.legendBytes}>{formatBytes(segment.bytes, locale)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
