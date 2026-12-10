'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { MessageCircleHeart } from 'lucide-react';
import type { DotsSnapshot } from '@/lib/dots/types';
import { SettingSwitch } from '../task-notifications/SettingSwitch';
import { useShowDotsBubble } from './dotsPreferences';
import { openChatGptApp } from './openChatGpt';
import styles from './dots.module.css';

const APP_POLL_MS = 5_000;

/**
 * Settings → Desktop: show or hide the Dots side-chat item, and see whether the
 * ChatGPT app (where a dot's reminders run) is open. Only for accounts with a dot.
 */
export default function DotsSettingsSection() {
  const t = useTranslations('dots');
  const [showBubble, setShowBubble] = useShowDotsBubble();
  const [snapshot, setSnapshot] = useState<Pick<DotsSnapshot, 'availability' | 'chatgptApp' | 'threads'> | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    let disposed = false;
    let timer: number | null = null;
    const load = async () => {
      try {
        const response = await fetch('/api/dots', { cache: 'no-store' });
        if (response.ok && !disposed) setSnapshot(await response.json() as DotsSnapshot);
      } catch { /* keep the last answer */ }
      if (!disposed) timer = window.setTimeout(() => void load(), APP_POLL_MS);
    };
    void load();
    return () => { disposed = true; if (timer !== null) window.clearTimeout(timer); };
  }, []);

  if (snapshot?.availability !== 'ready') return null;
  const app = snapshot.chatgptApp;
  const name = snapshot.threads[0]?.dot.name ?? 'Dot';

  const openApp = async () => {
    setOpening(true);
    await openChatGptApp();
    window.setTimeout(() => setOpening(false), 4_000);
  };

  const content = <>
    <div className={styles.settingsRow}>
      <span className={styles.settingsIcon} aria-hidden="true"><MessageCircleHeart size={14} strokeWidth={2.2} /></span>
      <span className={styles.settingsText}>
        <span className="about-voice-title">{t('settingsShowBubble')}</span>
        <span className="about-voice-note">{t('settingsShowBubbleNote', { name })}</span>
      </span>
      <SettingSwitch label={t('settingsShowBubble')} checked={showBubble} onChange={setShowBubble} />
    </div>
    {app?.installed ? (
      <div className={styles.settingsState}>
        <span className={`${styles.settingsDot}${app.running ? ` ${styles.settingsDotOn}` : ''}`} aria-hidden="true" />
        <span className={styles.settingsStateText}>{app.running ? t('settingsAppRunning') : t('settingsAppClosed', { name })}</span>
        {!app.running ? (
          <button type="button" className={styles.appHintButton} disabled={opening} onClick={() => void openApp()}>
            {opening ? t('appOpening') : t('openApp')}
          </button>
        ) : null}
      </div>
    ) : null}
  </>;

  return <div className={styles.settingsGroup} role="group" aria-label={t('settingsTitle')}>{content}</div>;
}
