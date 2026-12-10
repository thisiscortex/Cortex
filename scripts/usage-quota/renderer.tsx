import React from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import QuotaStrip from '../../components/usage/QuotaStrip';
import type { UsageQuotaResponse } from '../../lib/usage/quota';
import en from '../../messages/en.json';
import vi from '../../messages/vi.json';
import fr from '../../messages/fr.json';

const root = createRoot(document.getElementById('fixture')!);
Object.assign(window, { usageQuotaFixture: {
  render(quota: UsageQuotaResponse | null, locale: 'en' | 'vi' | 'fr' = 'en') {
    root.render(<NextIntlClientProvider locale={locale} messages={{ en, vi, fr }[locale]}>
      <QuotaStrip quota={quota} now={Date.now()} />
    </NextIntlClientProvider>);
  },
} });
