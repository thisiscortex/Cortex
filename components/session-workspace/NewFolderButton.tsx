'use client';

import { FolderPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './new-local-session.module.css';

export function NewFolderButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations('sessionWorkspace');
  const tChat = useTranslations('chat');

  return (
    <button type="button" className={styles.folderButton} onClick={onClick} title={tChat('workingFolderCreate')}>
      <FolderPlus size={14} strokeWidth={2.2} aria-hidden="true" />
      {t('newFolderButton')}
    </button>
  );
}
