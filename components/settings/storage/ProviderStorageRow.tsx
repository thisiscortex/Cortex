'use client';

import type { ReactNode } from 'react';
import { providerMark } from '@/components/session-workspace/providerInfo';
import { useLocale, useTranslations } from 'next-intl';
import { isCleanupProvider, type CleanupProvider, type ProviderUsage } from '@/lib/storage/types';
import { formatBytes } from './format';
import { providerLabel } from './providerLabel';
import SessionCleanupPanel from './SessionCleanupPanel';
import StorageRow from './StorageRow';
import { useSessionCleanup } from './useSessionCleanup';

function CleanupPanel({ provider, onFinished }: { provider: CleanupProvider; onFinished: () => void }) {
  const cleanup = useSessionCleanup(provider, onFinished);
  return (
    <SessionCleanupPanel
      provider={provider}
      state={cleanup.state}
      onPreview={cleanup.preview}
      onRun={() => { if (cleanup.state.phase === 'preview') void cleanup.run(cleanup.state.preview); }}
      onClose={cleanup.close}
    />
  );
}

/** One provider's sessions row, shown only for providers whose sessions Cortex can delete. */
export default function ProviderStorageRow({ usage, onFinished, actions, share }: { usage: ProviderUsage; onFinished: () => void; actions?: ReactNode; share?: number }) {
  const t = useTranslations('settings');
  const locale = useLocale();
  const name = providerLabel(t, usage.provider);
  if (!isCleanupProvider(usage.provider)) return null;
  return (
    <StorageRow
      label={t('storageGroupProvider', { provider: name })}
      description={t('storageProviderDescription', { count: usage.sessionCount, provider: name })}
      size={formatBytes(usage.sessionsBytes, locale)}
      detailsLabel={t('storageDetails')}
      mark={providerMark(usage.provider)}
      tone="providers"
      share={share}
      actions={actions}
    >
      <CleanupPanel provider={usage.provider} onFinished={onFinished} />
    </StorageRow>
  );
}
