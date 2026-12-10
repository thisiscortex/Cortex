/**
 * Supported locales and i18n type definitions.
 *
 * This is the single source of truth for the locale union. Add a new locale
 * here, create its `messages/<locale>.json`, and the rest of the i18n stack
 * picks it up automatically.
 */

export const SUPPORTED_LOCALES = ['en', 'vi', 'fr'] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: SupportedLocale = 'en';

/** Display metadata for the locale picker UI. */
export const LOCALE_DISPLAY: ReadonlyArray<{
  value: SupportedLocale;
  /** Native language name shown in the picker. */
  label: string;
  /** Optional flag emoji. */
  flag: string;
}> = [
  { value: 'en', label: 'English', flag: '🇺🇸' },
  { value: 'vi', label: 'Tiếng Việt', flag: '🇻🇳' },
  { value: 'fr', label: 'Français', flag: '🇫🇷' },
];

/** Type guard for runtime validation of locale strings. */
export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/** Normalize an unknown locale value to a supported locale, falling back to the default. */
export function normalizeLocale(value: unknown): SupportedLocale {
  return isSupportedLocale(value) ? value : DEFAULT_LOCALE;
}
