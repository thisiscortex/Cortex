'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { APPLE_SILICON_FEATURES, unsupportedOnThisMacReason, type PlatformHost } from '@/lib/platform-support';

// About already owns immutable runtime platform/architecture metadata.
export function usePlatformSupport(): (feature: string) => string | null {
  const [host, setHost] = useState<PlatformHost | null>(null);
  const t = useTranslations('platformSupport');
  useEffect(() => {
    const abort = new AbortController();
    void fetch('/api/about', { signal: abort.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((about) => {
        if (typeof about?.runtime?.platform === 'string' && typeof about?.runtime?.arch === 'string') setHost(about.runtime);
      }).catch(() => {});
    return () => abort.abort();
  }, []);
  return (feature) => host && unsupportedOnThisMacReason(feature, host)
    ? t('appleSiliconOnly', { feature: APPLE_SILICON_FEATURES[feature as keyof typeof APPLE_SILICON_FEATURES] })
    : null;
}
