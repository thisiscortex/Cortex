'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { AppConfirmDialog } from './AppConfirmDialog';
import { miniAppFolderName, newMiniAppLocation, type NewMiniAppRuntime } from './newMiniAppPrompt';
import styles from './appDialog.module.css';
import type { NewAppMode } from './useAppNavigation';

interface NewAppDialogProps {
  /** The app this session works on, which stays as it is. */
  currentName: string | null;
  mode: NewAppMode;
  /** The session's folder. */
  cwd: string | undefined;
  /** The conversation already has something to build from. */
  hasConversation: boolean;
  canSend: boolean;
  busy: boolean;
  failed: boolean;
  onCreate: (idea: string, suffix: string, runtime: NewMiniAppRuntime) => void;
  onCancel: () => void;
}

export function NewAppDialog({ currentName, mode, cwd, hasConversation, canSend, busy, failed, onCreate, onCancel }: NewAppDialogProps) {
  const t = useTranslations('sessionApps');
  const [idea, setIdea] = useState('');
  const [runtime, setRuntime] = useState<NewMiniAppRuntime>('web');
  // Chosen once, so the folder shown is the folder asked for.
  const [suffix] = useState(() => Math.random().toString(16).slice(2, 6).padEnd(4, '0'));
  const location = newMiniAppLocation(mode, cwd, miniAppFolderName(idea, suffix));
  const here = mode === 'conversation';
  const fromConversation = here && hasConversation;
  const blocked = here && !canSend;
  const body = here ? t('createBody')
    : !currentName ? t('createProjectBody')
      : mode === 'project' ? t('createSeparateBody', { name: currentName }) : t('createSessionBody', { name: currentName });
  return (
    <AppConfirmDialog
      title={here ? t('createTitle') : t('newApp')}
      body={body}
      confirmLabel={t('createConfirm')}
      busy={busy}
      confirmDisabled={blocked || (!fromConversation && !idea.trim())}
      error={failed ? t('createFailed') : blocked ? t('createBlocked') : null}
      onConfirm={() => onCreate(idea, suffix, runtime)}
      onCancel={onCancel}
    >
      <label className={styles.field}>
        <span>{fromConversation ? t('ideaOptional') : t('idea')}</span>
        <textarea autoFocus rows={3} maxLength={2000} value={idea} placeholder={t('ideaPlaceholder')} onChange={(event) => setIdea(event.target.value)} />
      </label>
      <fieldset className={styles.runtimes}>
        <legend>{t('runtime')}</legend>
        {(['web', 'electron', 'tauri'] as const).map((value) => <label key={value} className={styles.runtime} data-selected={runtime === value || undefined}>
          <input type="radio" name="new-app-runtime" value={value} checked={runtime === value} onChange={() => setRuntime(value)} />
          <strong>{t(`runtimes.${value}.label`)}</strong>
          <small>{t(`runtimes.${value}.hint`)}</small>
        </label>)}
      </fieldset>
      <div className={styles.field}>
        <span>{t('savedIn')}</span>
        <code className={styles.path}>{location}</code>
      </div>
    </AppConfirmDialog>
  );
}
