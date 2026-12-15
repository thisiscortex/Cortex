'use client';

import { memo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { FONT_SCALE_OPTIONS } from '../font-scale';
import { LanguagePickerDropdown } from '../LanguagePickerDropdown';
import { normalizeLocale, type SupportedLocale } from '@/lib/i18n/config';

function AppearanceSection({
  fontScale,
  onChangeFontScale,
}: {
  fontScale: number;
  onChangeFontScale: (next: number) => void;
}) {
  const t = useTranslations('settings');
  const locale = normalizeLocale(useLocale());
  const [pendingLocale, setPendingLocale] = useState<SupportedLocale | null>(null);

  const switchLocale = async (nextLocale: SupportedLocale) => {
    if (locale === nextLocale || pendingLocale) return;
    setPendingLocale(nextLocale);
    try {
      const response = await fetch('/api/locale', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locale: nextLocale }),
      });
      if (!response.ok) throw new Error('Locale update failed');
      try {
        // Native menu/tray follow the same locale; refresh them before the
        // reload. Absent outside Electron (web-only Next).
        const bridge = window as unknown as {
          claudeSessions?: { setLocale?: (locale: string) => Promise<unknown> };
        };
        await bridge.claudeSessions?.setLocale?.(nextLocale);
      } catch {
        // Non-fatal: the reload still applies the renderer locale.
      }
      window.location.reload();
    } catch {
      setPendingLocale(null);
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
          currentLocale={pendingLocale ?? locale}
          onSelectLocale={(next) => void switchLocale(next)}
          disabled={pendingLocale !== null}
          label={t('displayLanguageLabel')}
        />
      </div>
    </section>
  );
}

export default memo(AppearanceSection);
