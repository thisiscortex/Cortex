import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';
import styles from './directory-browser.module.css';

export type DirectoryBadgeTone = 'neutral' | 'ok' | 'warn';
export interface DirectoryBadge {
  label: string;
  tone?: DirectoryBadgeTone;
}

// Primitive: one flat, separator-divided row (icon, name + badges, one-line
// description, "Kind · Author" meta). Trailing slot shows a status dot or "+".
export default function DirectoryRow({
  icon,
  title,
  description,
  meta,
  badges = [],
  statusClass,
  statusLabel,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  meta?: string;
  badges?: DirectoryBadge[];
  statusClass?: string;
  statusLabel?: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className={styles.row} onClick={onClick}>
      <span className={styles.rowIcon}>{icon}</span>
      <span className={styles.rowBody}>
        <span className={styles.rowTop}>
          <span className={styles.rowTitle}>{title}</span>
          {badges.map((badge) => (
            <span
              key={badge.label}
              className={`${styles.badge}${badge.tone === 'ok' ? ` ${styles.badgeOk}` : badge.tone === 'warn' ? ` ${styles.badgeWarn}` : ''}`}
            >
              {badge.label}
            </span>
          ))}
        </span>
        {description && <span className={styles.rowDesc} title={description}>{description}</span>}
        {meta && <span className={styles.rowMeta}>{meta}</span>}
      </span>
      <span className={styles.rowTrail}>
        {statusClass ? (
          <>
            <span className={`mcp-status ${statusClass}`} aria-hidden="true" />
            {statusLabel && <span className={styles.statusText}>{statusLabel}</span>}
          </>
        ) : (
          <Plus size={16} className={styles.add} aria-hidden="true" />
        )}
      </span>
    </button>
  );
}
