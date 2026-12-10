import type { useTranslations } from 'next-intl';
import type { CleanupProvider, StorageProvider } from '@/lib/storage/types';

const KEYS: Record<Exclude<StorageProvider | CleanupProvider, 'claude' | 'codex'>, string> = {
  meta: 'storageProviderMeta',
  local: 'storageProviderLocal',
  antigravity: 'storageProviderAntigravity',
  grok: 'storageProviderGrok',
  kimi: 'storageProviderKimi',
};

/** The display name of a provider other than Claude and Codex. */
export function providerLabel(t: ReturnType<typeof useTranslations>, provider: keyof typeof KEYS): string {
  return t(KEYS[provider]);
}
