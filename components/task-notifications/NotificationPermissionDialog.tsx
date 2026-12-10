'use client';

import { Bell, ExternalLink } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '../NativeViewOcclusion';
import styles from './notification-permission.module.css';

export type NotificationPermissionPrompt = 'request' | 'settings' | 'unsupported';

export function NotificationPermissionDialog({
  prompt,
  busy,
  error,
  onAllow,
  onNotNow,
  onOpenSettings,
}: {
  prompt: NotificationPermissionPrompt;
  busy: boolean;
  error: string | null;
  onAllow: () => void;
  onNotNow: () => void;
  onOpenSettings: () => void;
}) {
  const t = useTranslations('taskNotifications');
  const denied = prompt === 'settings';
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const buttons = Array.from(dialog.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
      if (!buttons.length) return;
      if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons.at(-1)?.focus(); }
      if (!event.shiftKey && document.activeElement === buttons.at(-1)) { event.preventDefault(); buttons[0]?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, []);
  const unsupported = prompt === 'unsupported';
  return (
    <AppOverlay className={styles.backdrop} role="presentation">
      <section ref={dialog} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="notification-permission-title" aria-describedby="notification-permission-description">
        <Bell size={22} aria-hidden="true" className={styles.icon} />
        <h2 id="notification-permission-title">{t('dialogTitle')}</h2>
        <p id="notification-permission-description">
          {t('dialogDescription')}
        </p>
        {unsupported ? <p className={styles.notice}>{t('unsupportedNotice')}</p> : null}
        {denied ? <p className={styles.notice}>{t('deniedNotice')}</p> : null}
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        <div className={styles.actions}>
          {!unsupported && !denied ? <button type="button" className={styles.primary} onClick={onAllow} disabled={busy}>{busy ? t('checkingPermission') : t('allow')}</button> : null}
          {denied ? <button type="button" className={styles.primary} onClick={onOpenSettings} disabled={busy}>{t('openSettings')} <ExternalLink size={14} aria-hidden="true" /></button> : null}
          <button type="button" className={styles.secondary} onClick={onNotNow} disabled={busy}>{unsupported ? t('close') : t('notNow')}</button>
        </div>
      </section>
    </AppOverlay>
  );
}
