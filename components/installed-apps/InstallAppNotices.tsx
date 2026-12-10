'use client';

import { ChevronRight, FolderInput, Globe, KeyRound, OctagonAlert, ShieldAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { InstalledAppInspection } from './types';
import styles from './install-as-app-dialog.module.css';

function Notice({ tone = 'neutral', icon, title, children, role }: { tone?: 'neutral' | 'warning' | 'danger'; icon: ReactNode; title: string; children: ReactNode; role?: 'alert' }) {
  return <div className={styles.notice} data-tone={tone} role={role}>
    <span className={styles.noticeIcon} aria-hidden="true">{icon}</span>
    <div><strong>{title}</strong><span>{children}</span></div>
  </div>;
}

/** Problems that stop the install. Shown above everything else. */
export function InstallAppBlockers({ inspection }: { inspection: InstalledAppInspection }) {
  const t = useTranslations('installApp');
  if (!inspection.llmIntegration.blocked) return null;
  const direct = inspection.llmIntegration.directLlmBlocked;
  return <Notice tone="danger" role="alert" icon={<OctagonAlert size={15} />} title={t(direct ? 'notice.directLlmTitle' : 'notice.notificationTitle')}>
    {t(direct ? 'notice.directLlmBody' : 'notice.notificationBody')}
  </Notice>;
}

/** Things the user should know before installing, each only when it applies. */
export function InstallAppNotices({ inspection }: { inspection: InstalledAppInspection }) {
  const t = useTranslations('installApp');
  return <>
    {inspection.origin === 'downloaded' ? <Notice tone="warning" icon={<ShieldAlert size={15} />} title={t('notice.downloadedTitle')}>
      {t('notice.downloadedBody')}
    </Notice> : null}
    {inspection.location.requiresProjectCopy ? <Notice icon={<FolderInput size={15} />} title={t('notice.projectCopyTitle')}>
      {t('notice.projectCopyBody')}
    </Notice> : null}
    {inspection.llmIntegration.manualCredentialFallback ? <Notice icon={<KeyRound size={15} />} title={t('notice.apiKeyTitle')}>
      {t('notice.apiKeyBody')}
    </Notice> : null}
  </>;
}

/** External origins: collapsed when there are none, open when there are. */
export function InstallAppOrigins({ origins }: { origins: string[] }) {
  const t = useTranslations('installApp');
  if (!origins.length) return <p className={styles.quietLine}><Globe size={13} aria-hidden="true" /> {t('origins.none')}</p>;
  return <details className={styles.disclosure}>
    <summary>
      <Globe size={13} aria-hidden="true" />
      <span>{t('origins.count', { count: origins.length })}</span>
      <ChevronRight className={styles.chevron} size={14} aria-hidden="true" />
    </summary>
    <ul className={styles.originList}>{origins.map((origin) => <li key={origin}>{origin}</li>)}</ul>
    <small>{t('origins.note')}</small>
  </details>;
}
