'use client';

import { useTranslations } from 'next-intl';
import type { BrowserActionRecordingContext } from '../InternalBrowser';
import ActionRecordingCard from './ActionRecordingCard';
import styles from './browser-recordings.module.css';

interface BrowserActionsPanelProps {
  recordings: BrowserActionRecordingContext[];
  savedIds: Set<string>;
  onSave: (item: BrowserActionRecordingContext) => void | Promise<void>;
  onRemove: (item: BrowserActionRecordingContext) => void | Promise<void>;
  onPlay: (item: BrowserActionRecordingContext) => void | Promise<void>;
  replayingRecordingId: string | null;
  disabled: boolean;
}

export default function BrowserActionsPanel({
  recordings,
  savedIds,
  onSave,
  onRemove,
  onPlay,
  replayingRecordingId,
  disabled,
}: BrowserActionsPanelProps) {
  const t = useTranslations('browser');
  const hasDrafts = recordings.some((item) => !savedIds.has(item.id));

  return (
    <div className="browser-context-list">
      {hasDrafts && <p className={styles.hint}>{t('unsavedActionsHint')}</p>}
      {recordings.length === 0 ? (
        <div className="browser-context-empty">{t('noSavedActions')}</div>
      ) : recordings.map((item) => {
        const saved = savedIds.has(item.id);
        return (
          <ActionRecordingCard
            key={item.id}
            item={item}
            saved={saved}
            stored={saved}
            onSave={saved ? undefined : () => { void onSave(item); }}
            onRemove={() => { void onRemove(item); }}
            onPlay={() => { void onPlay(item); }}
            playing={replayingRecordingId === item.id}
            disabled={disabled}
          />
        );
      })}
    </div>
  );
}
