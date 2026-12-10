'use client';

import { useTranslations } from 'next-intl';
import type { SettingsCategoryGroup } from './SettingsShell';
import styles from './settings-shell.module.css';

export default function SettingsNav({
  groups,
  activeId,
  onSelect,
}: {
  groups: SettingsCategoryGroup[];
  activeId: string;
  onSelect: (id: string) => void;
}) {
  const t = useTranslations('settings');
  return (
    <nav className={styles.nav} aria-label={t('navCategoriesLabel')}>
      <div className={styles.navGroups}>
        {groups.map((group) => (
          <div className={styles.navGroup} key={group.id}>
            {group.categories.map((category) => {
              const Icon = category.icon;
              const active = category.id === activeId;
              return (
                <button
                  key={category.id}
                  type="button"
                  className={`${styles.navItem}${active ? ` ${styles.navItemActive}` : ''}`}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onSelect(category.id)}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span>{category.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </nav>
  );
}
