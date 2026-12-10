'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, FolderOpen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { revealStorage, type StorageFolderId } from './bridge';
import styles from './storage.module.css';

/**
 * "Open folder" for one row: a button when the row has one folder on this computer,
 * a small menu when it has several. Folders are named by id; the desktop
 * app picks the path.
 */
export default function OpenFolderMenu({ folders, stateName }: { folders: StorageFolderId[]; stateName?: string }) {
  const t = useTranslations('settings');
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); }
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  if (folders.length === 0) return null;
  const labels: Record<StorageFolderId, string> = {
    cortex: t('storageFolderCortex'),
    state: t('storageFolderState', { name: stateName ?? '' }).replace(/\s*\(\)$/, ''),
    claude: t('storageFolderClaude'),
    claudeDesktop: t('storageFolderClaudeDesktop'),
    codex: t('storageFolderCodex'),
    codexDesktop: t('storageFolderCodexDesktop'),
    appstore: t('storageFolderAppstore'),
    modelsHf: t('storageFolderModelsHf'),
    modelsOllama: t('storageFolderModelsOllama'),
    grok: t('storageFolderGrok'),
    kimi: t('storageFolderKimi'),
    meta: t('storageFolderMeta'),
    local: t('storageFolderLocal'),
    temp: t('storageFolderTemp'),
  };

  if (folders.length === 1) {
    return (
      <button type="button" className={styles.ghostButton} onClick={() => void revealStorage(folders[0])}>
        <FolderOpen size={16} aria-hidden="true" />{t('storageOpenFolder')}
      </button>
    );
  }

  return (
    <div className={styles.menuRoot} ref={root}>
      <button
        type="button"
        className={styles.ghostButton}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <FolderOpen size={16} aria-hidden="true" />{t('storageOpenFolder')}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <ul className={`${styles.menu} ${styles.menuBelow}`} role="menu" aria-label={t('storageOpenFolder')}>
          {folders.map((id) => (
            <li key={id} role="none">
              <button
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={() => { setOpen(false); void revealStorage(id); }}
              >
                {labels[id]}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
