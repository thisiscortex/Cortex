'use client';

import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { ModelConsumer, ModelInventoryEntry } from '@/lib/models/types';
import { formatBytes } from './formatBytes';
import type { ModelDeleteOutcome } from './useModels';
import styles from './models.module.css';
import { useTranslations } from 'next-intl';

type Phase =
  | { step: 'idle' }
  | { step: 'confirm' }
  | { step: 'confirm-force'; consumers: ModelConsumer[] }
  | { step: 'deleting' }
  | { step: 'done'; message: string }
  | { step: 'error'; message: string };

/**
 * Two-click delete. The first click only arms it and states what goes; a
 * model still used by an app or feature needs a third, explicit click naming
 * them. Copies private to an app are never offered — the route skips them.
 */
export default function ModelDeleteControl({
  model,
  consumerLabel,
  onDelete,
}: {
  model: ModelInventoryEntry;
  consumerLabel: (consumer: ModelConsumer) => string;
  onDelete: (key: string, force: boolean) => Promise<ModelDeleteOutcome>;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('models');
  const [phase, setPhase] = useState<Phase>({ step: 'idle' });
  const sharedBytes = model.locations
    .filter((location) => location.scope === 'shared')
    .reduce((sum, location) => sum + location.sizeBytes + (location.incompleteBytes ?? 0), 0);
  if (sharedBytes === 0) return null;

  const run = async (force: boolean) => {
    setPhase({ step: 'deleting' });
    const outcome = await onDelete(model.key, force);
    if (outcome.status === 'in-use') setPhase({ step: 'confirm-force', consumers: outcome.consumers });
    else if (outcome.status === 'error') setPhase({ step: 'error', message: outcome.message });
    else {
      const kept = outcome.skippedPaths.length > 0 ? t('keptNote') : '';
      setPhase({ step: 'done', message: t('freedNote', { bytes: formatBytes(outcome.freedBytes), kept }) });
    }
  };

  if (phase.step === 'done') return <div className={styles.deleteMessage} role="status">{phase.message}</div>;

  return (
    <>
      <div className={styles.deleteActions}>
        {(phase.step === 'confirm' || phase.step === 'confirm-force') && (
          <button type="button" className={styles.ghostButton} onClick={() => setPhase({ step: 'idle' })}>
            {ui('cancel')}
          </button>
        )}
        <button
          type="button"
          className={`${styles.deleteButton} ${phase.step === 'idle' || phase.step === 'error' ? '' : styles.deleteArmed}`}
          disabled={phase.step === 'deleting'}
          onClick={() => {
            if (phase.step === 'idle' || phase.step === 'error') setPhase({ step: 'confirm' });
            else if (phase.step === 'confirm') void run(false);
            else if (phase.step === 'confirm-force') void run(true);
          }}
        >
          <Trash2 size={12} strokeWidth={2.3} aria-hidden="true" />
          {phase.step === 'deleting'
            ? t('btnDeleting')
            : phase.step === 'confirm'
              ? t('btnDeleteBytes', { bytes: formatBytes(sharedBytes) })
              : phase.step === 'confirm-force'
                ? t('btnDeleteAnyway')
                : t('btnDelete')}
        </button>
      </div>
      {phase.step === 'error' && <div className={`${styles.deleteMessage} ${styles.deleteError}`} role="alert">{phase.message}</div>}
      {phase.step === 'confirm-force' && (
        <div className={`${styles.deleteMessage} ${styles.deleteWarn}`}>
          {t('stillUsedNote', { consumers: phase.consumers.map(consumerLabel).join(', ') })}
        </div>
      )}
    </>
  );
}
