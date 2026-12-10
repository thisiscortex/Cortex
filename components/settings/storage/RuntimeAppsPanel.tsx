'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { ChevronRight, Package } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { formatBytes } from './format';
import { useAppUninstall } from './useAppUninstall';
import styles from './storage.module.css';

/**
 * The App Store apps behind the Runtime total, one row each, with an Uninstall
 * that says what is lost before it does anything.
 */
export default function RuntimeAppsPanel({ apps, onChanged }: { apps: Array<{ id: string; bytes: number }>; onChanged: () => void }) {
  const t = useTranslations('settings');
  const locale = useLocale();
  const { state, names, resolve, ask, cancel, confirm } = useAppUninstall(onChanged);
  const key = apps.map((app) => app.id).join(',');
  const busy = state.phase === 'running';
  const [open, setOpen] = useState(false);
  const listId = useId();
  const total = apps.reduce((sum, app) => sum + app.bytes, 0);

  /** Stable, so it scrolls the card into view once when it appears, not on every render. */
  const revealCard = useCallback((node: HTMLDivElement | null) => {
    node?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, []);

  useEffect(() => { if (key) void resolve(key.split(',')); }, [key, resolve]);
  if (apps.length === 0 && state.phase === 'idle') return null;

  /** Asked right under the row it applies to, so it is never off-screen below a long list. */
  const renderConfirm = () => {
    if (state.phase !== 'confirm' && state.phase !== 'running') return null;
    return (
      <div ref={revealCard} className={`${styles.cleanupCard} ${styles.appConfirm}`} role="group" aria-label={t('storageAppsConfirmLabel')}>
        <p className={styles.cleanupSummary}>{t('storageAppsConfirmTitle', { name: state.target.name })}</p>
        <p>{t('storageAppsConfirmDetail', { size: formatBytes(state.bytes, locale) })}</p>
        <p className={styles.warn}>{t('storageAppsConfirmWarning')}</p>
        {state.phase === 'running' && <p role="status">{state.step || t('storageAppsRemoving')}</p>}
        <div className={styles.cleanupActions}>
          <button type="button" className={styles.secondaryButton} disabled={busy} onClick={cancel}>{t('storageCancel')}</button>
          <button type="button" className={styles.dangerButton} disabled={busy} onClick={() => void confirm()}>
            {busy ? t('storageAppsRemoving') : t('storageAppsConfirm', { name: state.target.name })}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className={styles.cleanup}>
      <button
        type="button"
        className={styles.appsToggle}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronRight size={14} aria-hidden="true" className={open ? styles.chevronOpen : undefined} />
        <span>{t('storageAppsToggle', { count: apps.length })}</span>
        <span className={styles.legendBytes}>{formatBytes(total, locale)}</span>
      </button>
      {open && (
        <div id={listId}>
          <p className={styles.cleanupLead}>{t('storageAppsLead')}</p>
          <ul className={styles.appList}>
            {apps.map((app) => {
              const target = names.get(app.id);
              const name = target?.name ?? app.id;
              return (
                <li key={app.id} className={styles.appItem}>
                  <span className={styles.appLogo} aria-hidden="true">
                    {target?.logo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={target.logo} alt="" loading="lazy" />
                    ) : <Package size={18} strokeWidth={1.8} />}
                  </span>
                  <span className={styles.appText}>
                    <span className={styles.appName}>{name}</span>
                    <span className={styles.appMeta}>
                      <span className={styles.appBar} aria-hidden="true">
                        <span style={{ width: `${Math.max(2, Math.round((app.bytes / Math.max(1, apps[0].bytes)) * 100))}%` }} />
                      </span>
                      <span className={styles.appSize}>{formatBytes(app.bytes, locale)}</span>
                    </span>
                  </span>
                  {target?.route !== 'none' && (
                    <button type="button" className={`${styles.secondaryButton} ${styles.compactButton}`} disabled={busy} onClick={() => ask(app.id, app.bytes)}>
                      {t('storageAppsUninstall')}
                    </button>
                  )}
                  {(state.phase === 'confirm' || state.phase === 'running') && state.target.id === app.id && (
                    renderConfirm()
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {state.phase === 'done' && (
        <p className={styles.notice} role="status">{t('storageAppsDone', { name: state.name, size: formatBytes(state.bytes, locale) })}</p>
      )}
      {state.phase === 'error' && (
        <p className={styles.warn} role="alert">{t('storageAppsFailed', { name: state.name, message: state.message })}</p>
      )}
    </div>
  );
}
