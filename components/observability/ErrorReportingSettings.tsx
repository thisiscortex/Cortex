'use client';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { reportingBridge, type ReportingStatus } from '@/lib/observability/types';
import styles from './observability.module.css';

export default function ErrorReportingSettings() {
  const t = useTranslations('observability');
  const [status, setStatus] = useState<ReportingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    const bridge = reportingBridge();
    if (!bridge) { setLoading(false); return; }
    bridge.status().then(value => { if (active) setStatus(value); })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const change = async () => {
    const bridge = reportingBridge();
    if (!bridge || !status || saving) return;
    setSaving(true); setError(false);
    try { setStatus(await bridge.setEnabled(!status.enabled)); }
    catch { setError(true); }
    finally { setSaving(false); }
  };
  return <section className={`about-voice-section ${styles.section}`} aria-labelledby="error-reporting-title" aria-busy={saving}>
    <div className={styles.header}>
      <div>
        <h3 id="error-reporting-title" className="about-voice-title">{t('title')}</h3>
        <p className={`about-voice-note ${styles.note}`}>{t('description')}</p>
      </div>
      <button type="button" role="switch" aria-checked={status?.enabled === true}
        aria-label={t('toggle')} className={`about-fontscale-btn ${styles.toggle}`}
        disabled={loading || saving || !status?.configured} onClick={() => void change()}>
        {saving ? t('saving') : status?.enabled && status.configured ? t('on') : t('off')}
      </button>
    </div>
    <p className={`about-voice-note ${styles.note}`} role="status">
      {loading ? t('loading') : !status ? t('desktopOnly') : !status.configured ? t('notConfigured')
        : status.active ? t('active') : t('disabled')}
    </p>
    <p className={`about-voice-note ${styles.note}`}>{t('privacy')}</p>
    {error && <p className="about-update-err" role="alert">{t('error')}</p>}
  </section>;
}
