'use client';

import type { KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import { ALL_CATEGORIES, APP_STORE_SORTS, APP_STORE_TABS, type AppStoreSort, type AppStoreTab } from './appStoreView';
import styles from './appstore.module.css';

const SORT_LABEL_KEY: Record<AppStoreSort, 'sortDefault' | 'sortSizeDesc' | 'sortSizeAsc'> = {
  default: 'sortDefault',
  'size-desc': 'sortSizeDesc',
  'size-asc': 'sortSizeAsc',
};

const TAB_LABEL_KEY: Record<AppStoreTab, 'tabDiscover' | 'tabInstalled' | 'tabUpdates'> = {
  discover: 'tabDiscover',
  installed: 'tabInstalled',
  updates: 'tabUpdates',
};

type SectionId = 'apps' | 'web3';

/** Discover / My apps / Updates tabs plus the category filter and sort order. */
export default function AppStoreToolbar({
  tab,
  onTabChange,
  category,
  categories,
  onCategoryChange,
  sections,
  section,
  onSectionChange,
  sort,
  onSortChange,
}: {
  tab: AppStoreTab;
  onTabChange: (tab: AppStoreTab) => void;
  category: string;
  categories: string[];
  onCategoryChange: (category: string) => void;
  /** Top-level groups (for example Web3 and Apps); omit for a single list. */
  sections?: readonly { id: SectionId; label: string }[];
  section?: SectionId;
  onSectionChange?: (section: SectionId) => void;
  sort: AppStoreSort;
  onSortChange: (sort: AppStoreSort) => void;
}) {
  const t = useTranslations('appstore.store');

  // Arrow keys move between tabs and select as they go, like the mockup.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = APP_STORE_TABS.indexOf(tab);
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % APP_STORE_TABS.length;
    else if (event.key === 'ArrowLeft') next = (index + APP_STORE_TABS.length - 1) % APP_STORE_TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = APP_STORE_TABS.length - 1;
    else return;
    event.preventDefault();
    onTabChange(APP_STORE_TABS[next]);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <div className={styles.toolbar}>
      <div className={styles.tabs} role="tablist" aria-label={t('tabsLabel')} onKeyDown={onKeyDown}>
        {APP_STORE_TABS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            className={styles.tab}
            aria-selected={tab === id}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => onTabChange(id)}
          >
            {t(TAB_LABEL_KEY[id])}
          </button>
        ))}
      </div>
      <div className={styles.toolbarEnd}>
      {sections && section && onSectionChange && (
        <div className={styles.sections} role="tablist" aria-label={t('sectionsLabel')}>
          {sections.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              className={styles.section}
              aria-selected={section === entry.id}
              onClick={() => onSectionChange(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>
      )}
      <div className={styles.filters}>
        <select
          className={styles.category}
          value={category}
          onChange={(event) => onCategoryChange(event.target.value)}
          aria-label={t('categoryLabel')}
        >
          <option value={ALL_CATEGORIES}>{t('allCategories')}</option>
          {categories.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <select
          className={styles.category}
          value={sort}
          onChange={(event) => onSortChange(event.target.value as AppStoreSort)}
          aria-label={t('sortLabel')}
        >
          {APP_STORE_SORTS.map((id) => <option key={id} value={id}>{t(SORT_LABEL_KEY[id])}</option>)}
        </select>
      </div>
      </div>
    </div>
  );
}
