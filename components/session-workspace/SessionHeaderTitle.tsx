'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { InlineRename } from './InlineRename';
import styles from './SessionHeaderTitle.module.css';

/** The header's session title; a click turns it into an inline rename field. */
export function SessionHeaderTitle({
  title,
  onRename,
}: {
  title: string;
  /** Omit when the session cannot be renamed. */
  onRename?: (name: string) => Promise<void>;
}) {
  const t = useTranslations('sessionWorkspace');
  const [editing, setEditing] = useState(false);

  if (!onRename) return <>{title}</>;
  if (editing) {
    return <InlineRename
      value={title}
      label={t('renameSession')}
      onSave={async (name) => {
        setEditing(false);
        if (name !== title) await onRename(name);
      }}
      onCancel={() => setEditing(false)}
    />;
  }
  return <button type="button" className={styles.title} title={t('renameSession')} onClick={() => setEditing(true)}>{title}</button>;
}
