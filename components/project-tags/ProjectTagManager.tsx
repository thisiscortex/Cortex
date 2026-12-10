'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronDown, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { MAX_TAG_NAME_LENGTH, type ProjectTagSummary } from '@/lib/project-tags-shared';
import { TagColorPicker } from './TagColorPicker';
import { TagCreateRow } from './TagCreateRow';
import { TagGlyph } from './TagGlyph';
import { deleteProjectTag, updateProjectTag } from './useProjectTags';
import styles from './project-tags.module.css';

function TagManagerRow({ tag, expanded, onToggle }: { tag: ProjectTagSummary; expanded: boolean; onToggle: () => void }) {
  const t = useTranslations('projectTags');
  const [name, setName] = useState(tag.name);
  useEffect(() => { setName(tag.name); }, [tag.name]);
  const commitName = async () => {
    const trimmed = name.trim();
    if (trimmed === tag.name) { setName(tag.name); return; }
    if (!trimmed || !await updateProjectTag(tag.id, { name: trimmed })) setName(tag.name);
  };
  const remove = () => {
    const question = tag.folderCount ? t('deleteTagInUse', { name: tag.name, count: tag.folderCount }) : t('deleteTag', { name: tag.name });
    if (window.confirm(question)) void deleteProjectTag(tag.id);
  };
  return (
    <div>
      <div className={styles.managerRow}>
        <button type="button" className={styles.colorButton} aria-expanded={expanded} title={t('changeColor')} aria-label={t('changeColor')} onClick={onToggle}>
          <TagGlyph color={tag.color} />
          <ChevronDown size={11} strokeWidth={2.4} aria-hidden="true" />
        </button>
        <input
          className={styles.nameInput}
          value={name}
          maxLength={MAX_TAG_NAME_LENGTH}
          aria-label={t('tagName')}
          onChange={(event) => setName(event.target.value)}
          onBlur={() => void commitName()}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        />
        <span className={styles.count} title={t('folderCount', { count: tag.folderCount })}>{tag.folderCount}</span>
        <button type="button" className={styles.iconButton} title={t('deleteTagLabel')} aria-label={t('deleteTagLabel')} onClick={remove}>
          <Trash2 size={13} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>
      {expanded ? <TagColorPicker value={tag.color} onChange={(color) => void updateProjectTag(tag.id, { color })} /> : null}
    </div>
  );
}

export function ProjectTagManager({ tags, onBack }: { tags: readonly ProjectTagSummary[]; onBack: () => void }) {
  const t = useTranslations('projectTags');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  return (
    <>
      <div className={styles.header}>
        <button type="button" className={styles.iconButton} title={t('back')} aria-label={t('back')} onClick={onBack}>
          <ArrowLeft size={14} strokeWidth={2.2} aria-hidden="true" />
        </button>
        {t('manageTags')}
      </div>
      <div className={styles.scroll}>
        {tags.map((tag) => (
          <TagManagerRow key={tag.id} tag={tag} expanded={expandedId === tag.id} onToggle={() => setExpandedId((id) => id === tag.id ? null : tag.id)} />
        ))}
      </div>
      <div className={styles.divider} />
      <TagCreateRow tags={tags} />
    </>
  );
}
