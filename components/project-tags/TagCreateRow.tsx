'use client';

import { useState } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { MAX_TAG_NAME_LENGTH, nextTagColor, type ProjectTag } from '@/lib/project-tags-shared';
import { TagColorPicker } from './TagColorPicker';
import { TagGlyph } from './TagGlyph';
import { createProjectTag } from './useProjectTags';
import styles from './project-tags.module.css';

export function TagCreateRow({ tags }: { tags: readonly ProjectTag[] }) {
  const t = useTranslations('projectTags');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Until a color is chosen the next unused palette color is suggested.
  const color = picked ?? nextTagColor(tags);
  const submit = async () => {
    const trimmed = name.trim();
    if (trimmed && await createProjectTag(trimmed, color)) { setName(''); setPicked(null); setPickerOpen(false); }
  };
  return (
    <div>
      <form className={styles.createRow} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <button type="button" className={styles.colorButton} aria-expanded={pickerOpen} title={t('changeColor')} aria-label={t('changeColor')} onClick={() => setPickerOpen((open) => !open)}>
          <TagGlyph color={color} />
          <ChevronDown size={11} strokeWidth={2.4} aria-hidden="true" />
        </button>
        <input
          className={styles.nameInput}
          value={name}
          maxLength={MAX_TAG_NAME_LENGTH}
          placeholder={t('newTagPlaceholder')}
          aria-label={t('newTagPlaceholder')}
          onChange={(event) => setName(event.target.value)}
        />
        <button type="submit" className={styles.iconButton} disabled={!name.trim()} title={t('addTag')} aria-label={t('addTag')}>
          <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </form>
      {pickerOpen ? <TagColorPicker value={color} onChange={setPicked} /> : null}
    </div>
  );
}
