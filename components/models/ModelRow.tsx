'use client';

import { FEATURE_MODEL_CLAIMS } from '@/lib/models/feature-consumers';
import type { ModelConsumer, ModelInventoryEntry, ModelStoreKind } from '@/lib/models/types';
import ModelDeleteControl from './ModelDeleteControl';
import { formatBytes } from './formatBytes';
import type { ModelDeleteOutcome } from './useModels';
import styles from './models.module.css';
import { useTranslations } from 'next-intl';

export const STORE_LABELS: Record<ModelStoreKind, string> = {
  hf: 'Hugging Face',
  ollama: 'Ollama',
  'whisper-pt': 'Whisper',
  gguf: 'GGUF',
  ggml: 'GGML',
};

export function consumerLabel(consumer: ModelConsumer): string {
  if (consumer.kind === 'feature') return FEATURE_MODEL_CLAIMS[consumer.id]?.label ?? consumer.id;
  return consumer.id;
}

export default function ModelRow({
  model,
  onDelete,
}: {
  model: ModelInventoryEntry;
  onDelete: (key: string, force: boolean) => Promise<ModelDeleteOutcome>;
}) {
  const t = useTranslations('models');
  const privateOwners = [...new Set(model.locations.flatMap((location) => location.ownerAppId ?? []))];
  const locations = model.locations.map((location) => location.path).join('\n');
  const unfinished = model.locations.reduce((sum, location) => sum + (location.incompleteBytes ?? 0), 0);
  return (
    <div className={styles.row}>
      <span className={styles.rowName} title={`${model.key}\n${locations}`}>{model.displayName}</span>
      <span className={styles.rowSize}>
        {model.totalBytes === 0 && model.locations.every((location) => location.linked)
          ? `${formatBytes(model.locations[0].sizeBytes)} linked`
          : formatBytes(model.totalBytes)}
        {unfinished > 0 ? t('unfinishedBytes', { bytes: formatBytes(unfinished) }) : ''}
      </span>
      <span className={styles.rowMeta}>
        <span className={styles.badge}>{STORE_LABELS[model.store]}</span>
        {model.locations.some((location) => location.linked) && (
          <span className={styles.badge} title={t('badgeSharedHint')}>
            {t('badgeShared')}
          </span>
        )}
        {model.duplicateBytes > 0 && (
          <span className={`${styles.badge} ${styles.badgeWarn}`}>
            {t('badgeDuplicated', { count: model.locations.length, bytes: formatBytes(model.duplicateBytes) })}
          </span>
        )}
        {privateOwners.length > 0 && (
          <span className={`${styles.badge} ${styles.badgeWarn}`} title={t('badgePrivateHint')}>
            {t('badgePrivate', { owners: privateOwners.join(', ') })}
          </span>
        )}
        {model.claim === 'claimed' && (
          <span className={styles.consumers}>{t('consumersUsedBy', { consumers: model.consumers.map(consumerLabel).join(', ') })}</span>
        )}
      </span>
      <ModelDeleteControl model={model} consumerLabel={consumerLabel} onDelete={onDelete} />
    </div>
  );
}
