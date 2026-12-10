'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Sparkles } from 'lucide-react';
import { SettingSwitch } from '../task-notifications/SettingSwitch';
import styles from './prompt-suggestions-settings.module.css';

/** Settings → Permissions: turns composer prompt suggestions on or off. */
export default function PromptSuggestionsSettingsSection() {
  const t = useTranslations('promptSuggestions');
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const saveSeq = useRef(0);

  useEffect(() => {
    let disposed = false;
    void fetch('/api/settings')
      .then((response) => (response.ok ? response.json() : null))
      .then((settings: { promptSuggestionsEnabled?: unknown } | null) => {
        if (!disposed && settings) setEnabled(settings.promptSuggestionsEnabled !== false);
      })
      .catch(() => { /* The switch stays hidden until settings load. */ });
    return () => { disposed = true; };
  }, []);

  const save = useCallback(async (next: boolean) => {
    const seq = ++saveSeq.current;
    const previous = enabled;
    setEnabled(next);
    setSaving(true);
    setFailed(false);
    try {
      const response = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ promptSuggestionsEnabled: next }),
      });
      if (!response.ok) throw new Error(String(response.status));
      const saved = await response.json() as { promptSuggestionsEnabled?: unknown };
      if (seq === saveSeq.current) setEnabled(saved.promptSuggestionsEnabled !== false);
    } catch {
      if (seq === saveSeq.current) {
        setEnabled(previous);
        setFailed(true);
      }
    } finally {
      if (seq === saveSeq.current) setSaving(false);
    }
  }, [enabled]);

  if (enabled === null) return null;

  return (
    <section className="about-voice-section" aria-label={t('sectionLabel')}>
      <div className={styles.row}>
        <span className={styles.icon} aria-hidden="true"><Sparkles size={14} strokeWidth={2.2} /></span>
        <span className={styles.text}>
          <span className="about-voice-title">{t('title')}</span>
          <span className="about-voice-note">{t('note')}</span>
        </span>
        <SettingSwitch label={t('title')} checked={enabled} disabled={saving} onChange={(checked) => void save(checked)} />
      </div>
      {failed ? <p role="alert" className={styles.error}>{t('saveError')}</p> : null}
    </section>
  );
}
