'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import styles from './sweet-onboarding.module.css';

interface SweetWalletSettingsBridge {
  open?: () => Promise<unknown>;
  reset?: () => Promise<unknown>;
}

function sweetWalletBridge(): SweetWalletSettingsBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { claudeSessions?: { sweetWalletDashboard?: SweetWalletSettingsBridge } })
    .claudeSessions?.sweetWalletDashboard;
}

/** W3I-only Settings row: open Web3Intelligence Earning Dashboard or erase its private state (native confirm). */
export default function SweetWalletSettingsSection() {
  const t = useTranslations('sweetOnboarding');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bridge = sweetWalletBridge();
  if (!bridge?.reset) return null;

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await action(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  };

  return (
    <section className="about-voice-section" aria-label={t('settingsTitle')}>
      <div className="about-voice-head">
        <div>
          <div className="about-voice-title">{t('settingsTitle')}</div>
          <div className="about-voice-note">{t('settingsNote')}</div>
        </div>
      </div>
      <div className={styles.settingsActions}>
        {bridge.open ? <button type="button" className="about-voice-remove" disabled={busy} onClick={() => void run(bridge.open!)}>{t('settingsOpen')}</button> : null}
        <button type="button" className="about-voice-remove" disabled={busy} onClick={() => void run(bridge.reset!)}>{t('settingsReset')}</button>
      </div>
      {error ? <p className={styles.settingsError} role="alert">{error}</p> : null}
    </section>
  );
}
