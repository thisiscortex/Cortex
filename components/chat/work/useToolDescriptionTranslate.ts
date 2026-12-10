import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import type { ToolDescriptionTranslate } from '@/lib/tool-descriptions';

/** Formats `lib/tool-descriptions.ts` keys in the user's language. */
export function useToolDescriptionTranslate(): ToolDescriptionTranslate {
  const t = useTranslations('toolDescriptions');
  return useCallback((key, values) => (t.has(key as never) ? t(key as never, values as never) : key), [t]);
}
