'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
export interface NotificationPermissionStatus {
  state: 'granted' | 'denied' | 'default' | 'unknown' | 'unsupported';
  prompt: 'none' | 'request' | 'settings' | 'unsupported';
  /** Whether onboarding may open by itself: no explicit choice yet in this app version. */
  autoPrompt?: boolean;
  version: string;
  enabled: boolean;
  canOpenSettings: boolean;
}

export function useNotificationPermissionState() {
  const t = useTranslations('taskNotifications');
  const [status, setStatus] = useState<NotificationPermissionStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    const next = await window.claudeSessions?.taskNotifications?.status?.();
    if (next) setStatus(next as NotificationPermissionStatus);
  }, []);
  useEffect(() => {
    let disposed = false;
    const sync = () => {
      void window.claudeSessions?.taskNotifications?.status?.().then(next => {
        if (!disposed && next) setStatus(next as NotificationPermissionStatus);
      }).catch(() => { if (!disposed) setError(t('permissionCheckError')); });
    };
    sync();
    const unsubscribe = window.claudeSessions?.taskNotifications?.onPermissionChanged?.(next => {
      if (!disposed) setStatus(next as NotificationPermissionStatus);
    });
    window.addEventListener('focus', sync);
    return () => { disposed = true; unsubscribe?.(); window.removeEventListener('focus', sync); };
  }, [t]);
  const action = useCallback(async (kind: 'allow' | 'notNow' | 'settings') => {
    setBusy(true);
    setError(null);
    try {
      const bridge = window.claudeSessions?.taskNotifications;
      if (kind === 'settings') {
        if (!await bridge?.openSettings?.()) throw new Error(t('openSettingsError'));
      } else {
        const next = await (kind === 'allow' ? bridge?.requestPermission?.() : bridge?.notNow?.());
        if (next) {
          setStatus(next as NotificationPermissionStatus);
          if (kind === 'allow' && (next as NotificationPermissionStatus).state === 'unknown') {
            setError(t('permissionVerifyError'));
          }
        }
      }
    } catch { setError(t('permissionCheckError')); }
    finally { setBusy(false); }
  }, [t]);
  return { status, busy, error, refresh, action };
}
