'use client';

import { HardDrive, RefreshCw } from 'lucide-react';
import ModelRow, { STORE_LABELS } from './ModelRow';
import { formatBytes } from './formatBytes';
import { useModels } from './useModels';
import { useOllamaStatus } from './useOllamaStatus';
import styles from './models.module.css';
import { useTranslations } from 'next-intl';

/**
 * Every local model on this machine: the shared stores (Hugging Face, Ollama,
 * Whisper, GGUF) plus copies private to one App Store app, which are the
 * duplicates the shared store is meant to remove. Shared copies can be
 * deleted after confirmation; nothing is ever deleted automatically.
 */
export default function ModelsPanel({ onChanged }: { onChanged?: () => void } = {}) {
  const t = useTranslations('models');
  const { inventory, loading, error, notice, refresh, remove } = useModels(onChanged);
  const stores = inventory?.stores.filter((store) => store.exists || store.totalBytes > 0) ?? [];
  const ollama = useOllamaStatus(inventory?.scannedAt);
  const ollamaLine = !ollama
    ? null
    : !ollama.installed
      ? null
      : ollama.reachable
        ? t('ollamaRunning', { baseUrl: ollama.baseUrl ?? '', usedBy: ollama.leases.length ? t('ollamaUsedBy', { leases: [...new Set(ollama.leases.map((lease) => lease.id))].join(', ') }) : '' })
        : t('ollamaInstalled');

  return (
    <section className={styles.panel} aria-labelledby="models-panel-title">
      <div className={styles.head}>
        <div>
          <div id="models-panel-title" className={styles.title}>
            <HardDrive size={14} strokeWidth={2.3} aria-hidden="true" />
            {t('modelsOnDisk')}
          </div>
          <div className={styles.subtitle}>
            {inventory
              ? t('modelsSubtitle', { bytes: formatBytes(inventory.totals.bytes), count: inventory.models.length })
              : t('modelsSubtitleDefault')}
          </div>
        </div>
        <button
          type="button"
          className={styles.refresh}
          onClick={() => void refresh()}
          disabled={loading}
          aria-label={t('rescanAria')}
          title={t('rescanTitle')}
        >
          <RefreshCw size={13} strokeWidth={2.3} aria-hidden="true" className={loading ? styles.spin : undefined} />
        </button>
      </div>

      {error && <div className={styles.error} role="alert">{error}</div>}
      {notice && <div className={styles.success} role="status">{notice}</div>}

      {inventory && (inventory.totals.appPrivateBytes > 0 || inventory.totals.duplicateBytes > 0) && (
        <div className={styles.notice}>
          {t('noticePrivate', { bytes: formatBytes(inventory.totals.appPrivateBytes) })}
          {inventory.totals.duplicateBytes > 0 ? t('noticeDuplicated', { bytes: formatBytes(inventory.totals.duplicateBytes) }) : ''}.
          Other apps cannot reuse those copies.
        </div>
      )}

      {ollamaLine && <div className={styles.subtitle}>{ollamaLine}</div>}

      {stores.length > 0 && (
        <ul className={styles.stores}>
          {stores.map((store) => (
            <li key={store.store} title={store.root}>
              <span>{STORE_LABELS[store.store]}</span>
              <strong>{formatBytes(store.totalBytes)}</strong>
            </li>
          ))}
        </ul>
      )}

      {inventory && inventory.models.length === 0 && !loading && (
        <div className={styles.empty}>{t('emptyModels')}</div>
      )}

      {inventory && inventory.models.length > 0 && (
        <div className={styles.list}>
          {inventory.models.map((model) => <ModelRow key={model.key} model={model} onDelete={remove} />)}
        </div>
      )}
    </section>
  );
}
