'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AndroidEmulatorPanel } from '@/components/android-emulator/AndroidEmulatorPanel';
import { IosSimulatorPanel } from '@/components/ios-simulator/IosSimulatorPanel';
import styles from './mobile-emulator.module.css';

type Backend = 'ios' | 'android';
const STORAGE_KEY = 'cortex.mobile-emulator.backend';

export function MobileEmulatorPanel({ owner, onClose }: { owner: string; onClose: () => void }) {
  const t = useTranslations('mobileEmulator');
  const [available, setAvailable] = useState<Backend[]>([]);
  const [backend, setBackend] = useState<Backend>('ios');
  const [switchError, setSwitchError] = useState<string | null>(null);

  useEffect(() => {
    const next: Backend[] = [
      ...(window.claudeSessions?.iosSimulator ? ['ios' as const] : []),
      ...(window.claudeSessions?.androidEmulator ? ['android' as const] : []),
    ];
    const saved = window.localStorage.getItem(STORAGE_KEY);
    setAvailable(next);
    setBackend(saved === 'android' && next.includes('android') ? 'android' : next[0] || 'ios');
  }, []);

  const select = async (next: Backend) => {
    if (next === backend || !available.includes(next)) return;
    const previous = backend === 'ios' ? window.claudeSessions?.iosSimulator : window.claudeSessions?.androidEmulator;
    setSwitchError(null);
    try {
      if (!previous?.suspend) throw new Error('suspend unavailable');
      await previous.suspend(owner);
    } catch {
      setSwitchError(t('switchFailed'));
      return;
    }
    window.localStorage.setItem(STORAGE_KEY, next);
    setBackend(next);
  };

  if (!available.length) return null;
  return (
    <div className={styles.shell}>
      {available.length > 1 ? (
        <div className={styles.switcher} role="tablist" aria-label={t('platform')}>
          {available.map((value) => (
            <button key={value} type="button" role="tab" aria-selected={backend === value} className={backend === value ? styles.active : undefined} onClick={() => void select(value)}>
              {value === 'ios' ? t('ios') : t('android')}
            </button>
          ))}
        </div>
      ) : null}
      {switchError ? <div className={styles.error} role="alert">{switchError}</div> : null}
      <div className={styles.content}>
        {backend === 'ios'
          ? <IosSimulatorPanel owner={owner} onClose={onClose} />
          : <AndroidEmulatorPanel owner={owner} onClose={onClose} />}
      </div>
    </div>
  );
}

export default MobileEmulatorPanel;
