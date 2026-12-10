'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FONT_SCALE_OPTIONS } from '../font-scale';
import { LanguagePickerDropdown } from '../LanguagePickerDropdown';
import { normalizeLocale, type SupportedLocale } from '@/lib/i18n/config';

export default function AppearanceSection({
  fontScale,
  onChangeFontScale,
}: {
  fontScale: number;
  onChangeFontScale: (next: number) => void;
}) {
  const t = useTranslations('settings');
  const [currentLocale, setCurrentLocale] = useState<SupportedLocale>(() => {
    if (typeof document !== 'undefined' && document.documentElement.lang) {
      return normalizeLocale(document.documentElement.lang);
    }
    return 'en';
  });
  const [localeSaving, setLocaleSaving] = useState(false);

  useEffect(() => {
    fetch('/api/locale')
      .then((r) => r.json())
      .then((data) => {
        if (data?.locale) {
          setCurrentLocale(normalizeLocale(data.locale));
        }
      })
      .catch(() => {});
  }, []);

  const switchLocale = async (nextLocale: SupportedLocale) => {
    if (currentLocale === nextLocale || localeSaving) return;
    setLocaleSaving(true);
    setCurrentLocale(nextLocale);
    try {
      await fetch('/api/locale', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locale: nextLocale }),
      });
      window.location.reload();
    } catch {
      setLocaleSaving(false);
    }
  };

  return (
    <section className="about-voice-section" aria-label={t('appearanceSectionLabel')}>
      <div className="about-voice-note">{t('appearanceNote')}</div>

      <div className="about-fontscale" role="group" aria-label={t('fontSizeLabel')}>
        <span className="about-fontscale-label">{t('fontSizeLabel')}</span>
        <div className="about-fontscale-options">
          {FONT_SCALE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`about-fontscale-btn${fontScale === option.value ? ' active' : ''}`}
              aria-pressed={fontScale === option.value}
              onClick={() => onChangeFontScale(option.value)}
            >
              {t(`fontSize_${String(option.value).replace('.', '_')}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="about-fontscale" role="group" aria-label={t('displayLanguageLabel')}>
        <span className="about-fontscale-label">{t('displayLanguageLabel')}</span>
        <LanguagePickerDropdown
          currentLocale={currentLocale}
          onSelectLocale={(next) => void switchLocale(next)}
          disabled={localeSaving}
          label={t('displayLanguageLabel')}
        />
      </div>
    </section>
  );
}
