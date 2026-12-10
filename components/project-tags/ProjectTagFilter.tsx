'use client';

import { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { createPortal } from 'react-dom';
import { UNTAGGED_FILTER_ID, type ProjectTagSummary } from '@/lib/project-tags-shared';
import { ProjectTagManager } from './ProjectTagManager';
import { TagGlyph } from './TagGlyph';
import { TagPopover } from './TagPopover';
import styles from './project-tags.module.css';

/** The Recents heading's Categories control: tick tags to narrow the folder list. */
export function ProjectTagFilter({ slot, tags, selected, onToggle, onClear }: {
  slot: HTMLElement;
  tags: readonly ProjectTagSummary[];
  /** Ticks that still name a tag. */
  selected: readonly string[];
  onToggle: (id: string) => void;
  onClear: () => void;
}) {
  const t = useTranslations('projectTags');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const [managing, setManaging] = useState(false);
  const close = () => { setAnchor(null); setManaging(false); };
  const row = (id: string, name: string, color: string | null) => (
    <label key={id} className={styles.filterRow}>
      <input type="checkbox" checked={selected.includes(id)} onChange={() => onToggle(id)} />
      <TagGlyph color={color} />
      <span className={styles.rowName}>{name}</span>
    </label>
  );
  return createPortal(
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`${styles.trigger}${selected.length ? ` ${styles.triggerActive}` : ''}`}
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        onClick={(event) => {
          if (anchor) { close(); return; }
          const bounds = event.currentTarget.getBoundingClientRect();
          setAnchor({ x: bounds.left, y: bounds.bottom + 4 });
        }}
      >
        {selected.length ? t('filterActive', { count: selected.length }) : t('filter')}
        <ChevronDown size={12} strokeWidth={2.3} aria-hidden="true" />
      </button>
      {anchor ? (
        <TagPopover x={anchor.x} y={anchor.y} label={t('filter')} anchorRef={triggerRef} onClose={close}>
          {managing ? <ProjectTagManager tags={tags} onBack={() => setManaging(false)} /> : (
            <>
              <div className={styles.header}>{t('filterHeading')}</div>
              <div className={styles.scroll}>
                {tags.map((tag) => row(tag.id, tag.name, tag.color))}
                {row(UNTAGGED_FILTER_ID, t('untagged'), null)}
              </div>
              <div className={styles.divider} />
              {selected.length ? <button type="button" className={styles.footerButton} onClick={onClear}>{t('clearFilter')}</button> : null}
              <button type="button" className={styles.footerButton} onClick={() => setManaging(true)}>{t('manageTags')}</button>
            </>
          )}
        </TagPopover>
      ) : null}
    </>,
    slot,
  );
}
