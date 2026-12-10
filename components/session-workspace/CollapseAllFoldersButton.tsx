'use client';

import { ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { createPortal } from 'react-dom';
import { setSidebarProjectsCollapsed, useAllSidebarProjectsCollapsed } from './hooks/useSidebarCollapsedProjects';
import type { Provider } from './types';
import styles from './sidebar-folders.module.css';

/** Sits in the Recents heading, outside the scrolling list, so it stays reachable. */
export function CollapseAllFoldersButton({ provider, slugs, slot }: {
  provider: Provider;
  slugs: readonly string[];
  slot: HTMLElement;
}) {
  const t = useTranslations('sessionWorkspace');
  const allCollapsed = useAllSidebarProjectsCollapsed(provider, slugs);
  const label = t(allCollapsed ? 'expandAllFolders' : 'collapseAllFolders');
  const Icon = allCollapsed ? ChevronsUpDown : ChevronsDownUp;
  return createPortal(
    <button
      type="button"
      className={styles.collapseAll}
      title={label}
      aria-label={label}
      onClick={() => setSidebarProjectsCollapsed(provider, slugs, !allCollapsed)}
    >
      <Icon size={13} strokeWidth={2.3} aria-hidden="true" />
    </button>,
    slot,
  );
}
