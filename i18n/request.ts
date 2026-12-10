/**
 * next-intl server-side request configuration.
 *
 * This file is automatically discovered by the `createNextIntlPlugin` wrapper
 * in `next.config.mjs`. It runs on every server request and provides the
 * current locale + message bundle to both Server Components and the
 * `NextIntlClientProvider` in `layout.tsx`.
 *
 * Locale is read from `settings.json` (the same persistent settings file used
 * by the rest of Cortex) rather than from URL segments, because Cortex is a
 * local Electron app with no public-facing URLs.
 */

import { getRequestConfig } from 'next-intl/server';
import { loadSettings } from '@/lib/settings';
import { normalizeLocale } from '@/lib/i18n/config';
import { reportingMessages } from '@/components/observability/messages';

export default getRequestConfig(async () => {
  const { locale: rawLocale } = loadSettings();
  const locale = normalizeLocale(rawLocale);

  const messages = locale === 'vi'
    ? (await import('../messages/vi.json')).default
    : locale === 'fr'
    ? (await import('../messages/fr.json')).default
    : (await import('../messages/en.json')).default;

  return {
    locale,
    messages: { ...messages, observability: locale === 'vi' ? (messages as unknown as { observability: typeof reportingMessages.en }).observability : reportingMessages[locale] },
    onError(error) {
      if (process.env.NODE_ENV === 'development') {
        console.warn('[next-intl]', error.message);
      }
    },
    getMessageFallback({ key }) {
      return key;
    },
  };
});
