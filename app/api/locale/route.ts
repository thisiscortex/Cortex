import { NextResponse } from 'next/server';
import { loadSettings, saveSettings } from '@/lib/settings';
import { normalizeLocale, type SupportedLocale } from '@/lib/i18n/config';

/**
 * GET /api/locale — return the current locale from settings.
 */
export async function GET() {
  const settings = loadSettings();
  return NextResponse.json({ locale: normalizeLocale(settings.locale) });
}

/**
 * PUT /api/locale — update the locale in settings.json.
 *
 * Body: `{ "locale": "vi" }`
 */
export async function PUT(request: Request) {
  const body = await request.json() as { locale?: unknown };
  const locale: SupportedLocale = normalizeLocale(body?.locale);
  const settings = loadSettings();
  const next = saveSettings({ ...settings, locale });
  return NextResponse.json({ locale: normalizeLocale(next.locale) });
}
