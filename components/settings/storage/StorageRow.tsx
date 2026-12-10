'use client';

import { useId, useState, type ReactNode } from 'react';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import { TONE_VAR, type StorageTone } from './StorageBreakdown';
import styles from './storage.module.css';

/** One group row: title, description and size, with an optional collapsible "Details". */
export default function StorageRow({
  label,
  description,
  size,
  detailsLabel,
  icon: Icon,
  mark,
  tone,
  share,
  actions,
  children,
}: {
  label: string;
  description: string;
  size: string;
  detailsLabel: string;
  /** The group's glyph and colour, matching its swatch in the total bar. */
  icon?: LucideIcon;
  /** A ready-made brand mark (a provider's logo) used instead of `icon`. */
  mark?: ReactNode;
  tone?: StorageTone;
  /** This group's part of the total (0 to 1), drawn as a thin bar. */
  share?: number;
  /** Shown opposite the Details toggle, e.g. Open folder. */
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <section className={styles.row} style={tone ? ({ '--row-tone': TONE_VAR[tone] } as React.CSSProperties) : undefined}>
      <div className={styles.rowMain}>
        {(mark || Icon) && <span className={styles.rowIcon} aria-hidden="true">{mark ?? (Icon && <Icon size={16} strokeWidth={1.9} />)}</span>}
        <div className={styles.rowBody}>
          <div className={styles.rowHead}>
            <div>
              <h3 className={styles.rowTitle}>{label}</h3>
              <p className={styles.rowDescription}>{description}</p>
            </div>
            <span className={styles.rowSize}>{size}</span>
          </div>
          {share !== undefined && (
            <div className={styles.rowShare} aria-hidden="true">
              <span style={{ width: `${Math.max(share > 0 ? 2 : 0, Math.min(100, Math.round(share * 100)))}%` }} />
            </div>
          )}
        </div>
      </div>
      {children ? (
        <>
          <div className={styles.rowFoot}>
            <button
              type="button"
              className={styles.detailsToggle}
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpen((value) => !value)}
            >
              <ChevronRight size={14} aria-hidden="true" className={open ? styles.chevronOpen : undefined} />
              {detailsLabel}
            </button>
            {actions}
          </div>
          {open && <div id={panelId} className={styles.detailsPanel}>{children}</div>}
        </>
      ) : null}
    </section>
  );
}
