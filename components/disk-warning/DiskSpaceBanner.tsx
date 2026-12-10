'use client';

import { useRef } from 'react';
import { ExternalLink, HardDrive, Settings2, X } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { GIB } from '@/lib/disk-space/level';
import { bannerVisible, diskStore } from './disk-store';
import { openStorageSettings, storageSettingsAvailable } from './open-storage';
import { useDiskSpace } from './useDiskSpace';
import styles from './disk-warning.module.css';

/**
 * Warning only (never blocks sending): free disk space is low, so a chat send may fail.
 * `onOpenAppStorage` opens the app's own Settings → Storage, where its caches and old
 * sessions can be cleaned up; the OS storage settings stay available beside it.
 */
export default function DiskSpaceBanner({ enabled = true, responding = false, onOpenAppStorage }: {
  enabled?: boolean;
  responding?: boolean;
  onOpenAppStorage?: () => void;
}) {
  const t = useTranslations('diskWarning');
  const format = useFormatter();
  const host = useRef<HTMLDivElement>(null);
  const state = useDiskSpace(enabled, host, responding);
  const show = enabled && bannerVisible(state);
  const critical = state.level === 'critical';
  const gb = state.freeBytes === null ? null : Math.max(0, state.freeBytes / GIB);
  // A ENOSPC seen while statfs still reports plenty of space: do not quote a misleading figure.
  const quote = gb !== null && gb < 5.5;
  const systemStorage = storageSettingsAvailable();
  const amount = gb === null ? '' : format.number(gb, { maximumFractionDigits: gb < 10 ? 1 : 0 });
  return (
    <div ref={host} data-disk-notice-host>
      {show && (
        <div className={`${styles.banner} ${critical ? styles.critical : ''}`} role={critical ? 'alert' : 'status'} data-disk-warning={state.level}>
          <HardDrive className={styles.icon} size={15} aria-hidden="true" />
          <div className={styles.copy}>
            <span className={styles.title}>{t(critical ? 'criticalTitle' : 'lowTitle')}</span>
            <span>{quote ? t(critical ? 'criticalBody' : 'lowBody', { amount }) : t('unquotedBody')}</span>
          </div>
          {(onOpenAppStorage || systemStorage) && (
            <div className={styles.actions}>
              {onOpenAppStorage && (
                <button type="button" className={`${styles.action} ${styles.primary}`} data-disk-open-app-storage onClick={onOpenAppStorage}>
                  <Settings2 size={13} aria-hidden="true" />
                  {t('openAppStorage')}
                </button>
              )}
              {systemStorage && (
                <button type="button" className={`${styles.action} ${onOpenAppStorage ? styles.ghost : ''}`} data-disk-open-storage onClick={() => void openStorageSettings()}>
                  <ExternalLink size={12} aria-hidden="true" />
                  {t('openStorage')}
                </button>
              )}
            </div>
          )}
          <button type="button" className={styles.dismiss} onClick={() => diskStore.dismiss()} aria-label={t('dismiss')}><X size={14} aria-hidden="true" /></button>
        </div>
      )}
    </div>
  );
}
