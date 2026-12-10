'use client';

import { useTranslations } from 'next-intl';
import { Coffee } from 'lucide-react';
import { SettingSwitch } from '../task-notifications/SettingSwitch';
import { useKeepAwakeSetting } from './useKeepAwakeSetting';
import styles from './keep-awake.module.css';

export default function KeepAwakeSettingsSection() {
  const t = useTranslations('keepAwake');
  const { status, saving, failed, setEnabled } = useKeepAwakeSetting();

  if (!status) return null;

  return <section className="about-voice-section" aria-label={t('sectionLabel')}>
    <div className={styles.row}>
      <span className={styles.icon} aria-hidden="true"><Coffee size={14} strokeWidth={2.2} /></span>
      <span className={styles.text}>
        <span className="about-voice-title">{t('title')}</span>
        <span className="about-voice-note">{t('note')}</span>
      </span>
      <SettingSwitch
        label={t('title')}
        checked={status.enabled}
        disabled={saving}
        onChange={(checked) => void setEnabled(checked)}
      />
    </div>
    {status.enabled ? (
      <p role="status" className={styles.state}>
        <span className={`${styles.dot}${status.active ? ` ${styles.dotActive}` : ''}`} aria-hidden="true" />
        {status.active ? t('active') : t('idle')}
      </p>
    ) : null}
    {failed ? <p role="alert" className={styles.error}>{t('saveError')}</p> : null}
  </section>;
}
