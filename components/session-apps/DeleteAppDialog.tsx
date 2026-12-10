'use client';

// The question before an app is deleted: what goes, what stays, and whether the
// sessions about it go too. Presentational only.

import { useTranslations } from 'next-intl';
import { AppConfirmDialog } from './AppConfirmDialog';
import styles from './appDialog.module.css';
import type { AppRemoval } from './useAppRemoval';

interface DeleteAppDialogProps {
  removal: AppRemoval;
  builderInstalled: boolean;
  onWithSessions: (value: boolean) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

export function DeleteAppDialog({ removal, builderInstalled, onWithSessions, onConfirm, onCancel }: DeleteAppDialogProps) {
  const t = useTranslations('sessionApps');
  const { app, plan, withSessions, busy, error, done } = removal;
  const sessions = plan?.sessions.filter((item) => !item.shared) ?? [];
  const shared = (plan?.sessions.length ?? 0) - sessions.length;

  return (
    <AppConfirmDialog
      title={t('deleteTitle', { name: app.name })}
      body={!plan ? (error ? '' : t('deleteLoading')) : plan.installedAppId ? t('deleteInstalled') : t('deleteListed')}
      confirmLabel={done ? t('deleteClose') : t('deleteConfirm')}
      danger={!done}
      busy={busy}
      confirmDisabled={!plan && !done}
      error={error}
      onConfirm={done ? onCancel : onConfirm}
      onCancel={busy ? () => undefined : onCancel}
    >
      {plan && !done ? (
        <>
          <p className={styles.detail}>{plan.removesFolder ? t('deleteFolder') : t('deleteKeepsFiles')}</p>
          <code className={styles.path}>{plan.folder}</code>
          {builderInstalled ? <p className={styles.detail}>{t('deleteRemote')}</p> : null}
          {sessions.length ? (
            <div className={styles.sessions}>
              <label className={styles.check}>
                <input type="checkbox" checked={withSessions} disabled={busy} onChange={(event) => onWithSessions(event.target.checked)} />
                <span>{t('deleteSessions', { count: sessions.length })}</span>
              </label>
              <ul>
                {sessions.map((item) => <li key={`${item.provider}:${item.sessionId}`}>{item.title}</li>)}
              </ul>
              {withSessions ? <p className={styles.warning}>{t('deleteSessionsNote')}</p> : null}
            </div>
          ) : <p className={styles.detail}>{t('deleteNoSessions')}</p>}
          {shared ? <p className={styles.detail}>{t('deleteShared', { count: shared })}</p> : null}
        </>
      ) : null}
    </AppConfirmDialog>
  );
}
