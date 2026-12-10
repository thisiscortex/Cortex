'use client';

import { useState } from 'react';
import { Check, Settings2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { EngineKind } from '@/lib/engines/types';
import { resolveFolderColor, type ProjectTagAssignment, type ProjectTagSummary } from '@/lib/project-tags-shared';
import { ProjectTagManager } from './ProjectTagManager';
import { TagColorPicker } from './TagColorPicker';
import { TagCreateRow } from './TagCreateRow';
import { TagGlyph } from './TagGlyph';
import { TagPopover } from './TagPopover';
import { setFolderAppearance } from './useProjectTags';
import styles from './project-tags.module.css';

export interface FolderAppearanceTarget { slug: string; label: string; x: number; y: number }

/** One folder's own color and its single tag. */
export function ProjectAppearancePopover({ target, provider, tags, assignment, onClose }: {
  target: FolderAppearanceTarget;
  provider: EngineKind;
  tags: readonly ProjectTagSummary[];
  assignment: ProjectTagAssignment | undefined;
  onClose: () => void;
}) {
  const t = useTranslations('projectTags');
  const [managing, setManaging] = useState(false);
  const change = (patch: { tagId?: string | null; color?: string | null }) => void setFolderAppearance(provider, target.slug, patch);
  const tagRow = (id: string | null, name: string, color: string | null) => {
    const active = (assignment?.tagId ?? null) === id;
    return (
      <button key={id ?? 'none'} type="button" className={styles.choiceRow} role="radio" aria-checked={active} onClick={() => change({ tagId: id })}>
        <TagGlyph color={color} />
        <span className={styles.rowName}>{name}</span>
        {active ? <Check size={13} strokeWidth={2.4} aria-hidden="true" /> : null}
      </button>
    );
  };
  return (
    <TagPopover x={target.x} y={target.y} label={t('appearanceOf', { name: target.label })} onClose={onClose}>
      {managing ? <ProjectTagManager tags={tags} onBack={() => setManaging(false)} /> : (
      <>
      <div className={styles.header} title={target.label}><span className={styles.rowName}>{target.label}</span></div>
      <div className={styles.sectionLabel}>{t('color')}</div>
      <TagColorPicker value={resolveFolderColor(assignment, tags)} onChange={(color) => change({ color })} />
      {assignment?.color ? (
        <button type="button" className={styles.footerButton} onClick={() => change({ color: null })}>
          {t(assignment.tagId ? 'useTagColor' : 'removeColor')}
        </button>
      ) : null}
      <div className={styles.divider} />
      <div className={styles.sectionLabel}>{t('tag')}</div>
      <div className={styles.scroll} role="radiogroup" aria-label={t('tag')}>
        {tagRow(null, t('noTag'), null)}
        {tags.map((tag) => tagRow(tag.id, tag.name, tag.color))}
      </div>
      <div className={styles.divider} />
      <TagCreateRow tags={tags} />
      <button type="button" className={`${styles.footerButton} ${styles.manageButton}`} onClick={() => setManaging(true)}>
        <Settings2 size={13} strokeWidth={2.2} aria-hidden="true" />
        {t('manageTags')}
      </button>
      </>
      )}
    </TagPopover>
  );
}
