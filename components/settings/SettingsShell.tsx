'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '../NativeViewOcclusion';
import SettingsNav from './SettingsNav';
import styles from './settings-shell.module.css';

export interface SettingsCategory {
  id: string;
  label: string;
  icon: LucideIcon;
  content: ReactNode;
}

export interface SettingsCategoryGroup {
  id: string;
  categories: SettingsCategory[];
}

/**
 * Two-pane Settings dialog: grouped category nav on the left, one category on
 * the right. A panel mounts on first visit and then stays mounted (hidden), so
 * switching categories never discards a typed API key or an unsaved prompt and
 * never refetches what is already loaded.
 */
export default function SettingsShell({
  groups,
  initialCategoryId,
  onClose,
}: {
  groups: SettingsCategoryGroup[];
  initialCategoryId?: string;
  onClose: () => void;
}) {
  const t = useTranslations('settings');
  const categories = groups.flatMap((group) => group.categories);
  const [activeId, setActiveId] = useState(
    () => categories.find((category) => category.id === initialCategoryId)?.id ?? categories[0].id,
  );
  const [visitedIds, setVisitedIds] = useState<ReadonlySet<string>>(() => new Set([activeId]));
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const selectCategory = (id: string) => {
    setActiveId(id);
    setVisitedIds((previous) => (previous.has(id) ? previous : new Set(previous).add(id)));
    // Panels share one scroller, so the previous category's offset must not carry over.
    if (contentRef.current) contentRef.current.scrollTop = 0;
  };

  return (
    <AppOverlay className={`about-overlay ${styles.overlay}`} onClick={onClose} role="presentation">
      <div
        className={styles.dialog}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('settingsLabel')}
      >
        <header className={styles.header}>
          <h1 className={styles.title}>{t('settingsTitle')}</h1>
          <button type="button" className={styles.close} onClick={onClose} aria-label={t('close')} title={t('close')}>
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className={styles.body}>
          <SettingsNav
            groups={groups}
            activeId={activeId}
            onSelect={selectCategory}
          />

          <div className={styles.content} ref={contentRef}>
            {categories.filter((category) => visitedIds.has(category.id)).map((category) => (
              <div
                key={category.id}
                className={styles.panel}
                hidden={category.id !== activeId}
                role="group"
                aria-labelledby={`settings-panel-${category.id}`}
              >
                <h2 className={styles.panelTitle} id={`settings-panel-${category.id}`}>{category.label}</h2>
                {category.content}
                <p className={styles.panelEmpty}>{t('navPanelUnavailable')}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </AppOverlay>
  );
}
