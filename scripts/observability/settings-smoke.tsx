import React from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import ErrorReportingSettings from '../../components/observability/ErrorReportingSettings';
import { reportingMessages } from '../../components/observability/messages';
import vi from '../../messages/vi.json';
const root = createRoot(document.getElementById('settings')!);
(window as any).renderReportingSettings = (locale: 'en' | 'vi' | 'fr', theme: string, scale: number) => {
  document.documentElement.lang = locale;
  document.documentElement.className = theme === 'light' ? 'theme-light' : '';
  document.documentElement.style.setProperty('--font-scale', String(scale));
  root.render(<NextIntlClientProvider locale={locale} messages={{ observability: locale === 'vi' ? vi.observability : reportingMessages[locale] }}>
    <ErrorReportingSettings />
  </NextIntlClientProvider>);
};
(window as any).renderReportingSettings('en', 'dark', 1);
