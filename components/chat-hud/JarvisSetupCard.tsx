'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useCuaDriverInstall } from './useCuaDriverInstall';
import type { JarvisLive } from './useJarvisLive';
import styles from './JarvisHud.module.css';

const STOP_SHORTCUT = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘ ⌥ .' : 'Ctrl Alt .';

/**
 * The first-run permission question. Either answer sets everything up, the
 * computer control driver included, and the call then starts by itself.
 */
export default function JarvisSetupCard({ live }: { live: JarvisLive }) {
  const t = useTranslations('chatHud');
  const driver = useCuaDriverInstall();
  /** The answer, kept while the driver installs. */
  const [answer, setAnswer] = useState<boolean | null>(null);
  const { enable } = live;

  const choose = (allowAll: boolean) => {
    setAnswer(allowAll);
    if (driver.state === 'not_installed') void driver.install();
    else if (driver.state === 'error') void driver.repair();
  };

  useEffect(() => {
    if (answer === null || driver.state !== 'ready') return;
    setAnswer(null);
    void enable(answer);
  }, [answer, driver.state, enable]);

  const failure = live.notice?.kind === 'error' ? live.notice.message : driver.error || (driver.state === 'error' ? driver.operation?.safeMessage : null);
  const installing = driver.state === 'installing';
  const working = live.phase === 'settingUp' || installing || (answer !== null && !failure);
  const percent = driver.operation?.percent ?? 0;

  return (
    <div className={styles.setup} role="group" aria-label={t('liveSetupTitle')} data-jarvis-drag>
      <strong>{t('liveSetupTitle')}</strong>
      {working ? (
        <>
          <p role="status">{installing ? t('liveInstallingDriver', { percent }) : t('liveSettingUp')}</p>
          {/* The download reports how far it is; the account steps do not, so that bar only keeps moving. */}
          <div className={styles.progress} role="progressbar" aria-label={t('liveSetupTitle')} aria-valuenow={installing ? percent : undefined}>
            <span className={installing ? undefined : styles.busy} style={installing ? { width: `${percent}%` } : undefined} />
          </div>
        </>
      ) : (
        <>
          <p>{t.rich('liveSetupText', { key: () => <kbd>{STOP_SHORTCUT}</kbd> })}</p>
          {failure && <p className={styles.error} role="alert">{failure}</p>}
          <div className={styles.setupActions}>
            <button type="button" onClick={() => choose(true)} disabled={driver.state === 'loading'}>{t('liveAllowAll')}</button>
            <button type="button" onClick={() => choose(false)} disabled={driver.state === 'loading'}>{t('liveVoiceOnly')}</button>
          </div>
        </>
      )}
    </div>
  );
}
