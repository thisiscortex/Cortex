'use client';

import type { CSSProperties, InputHTMLAttributes } from 'react';
import { useTranslations } from 'next-intl';
import { Play, Plus, Trash2, Volume1, Volume2, VolumeX } from 'lucide-react';
import { playNotificationSound } from './playNotificationSound';
import type { TaskNotificationPreferences, TaskNotificationSoundId } from './types';
import styles from './notification-settings.module.css';

type VolumeHandlers = Pick<InputHTMLAttributes<HTMLInputElement>, 'onPointerDown' | 'onChange' | 'onPointerUp' | 'onKeyUp' | 'onBlur'>;

const BUILTIN_SOUNDS = [
  ['builtin:chime', 'chime'],
  ['builtin:pulse', 'pulse'],
  ['builtin:bell', 'bell'],
] as const;

/** Sound tiles with per-tile preview, a volume slider, and custom-file import. */
export function SoundPicker({
  preferences,
  volumeDraft,
  saving,
  volumeHandlers,
  onSelect,
  onChooseFile,
  onRemoveCustom,
}: {
  preferences: TaskNotificationPreferences;
  volumeDraft: number;
  saving: boolean;
  volumeHandlers: VolumeHandlers;
  onSelect: (id: TaskNotificationSoundId) => void;
  onChooseFile: () => void;
  onRemoveCustom: () => void;
}) {
  const t = useTranslations('taskNotifications');
  const selected = preferences.sound.id;
  const custom = preferences.customSound;
  const muted = selected === 'none';
  const percent = Math.round(volumeDraft * 100);
  const VolumeIcon = muted || volumeDraft === 0 ? VolumeX : volumeDraft < 0.5 ? Volume1 : Volume2;

  const tiles: Array<{ id: TaskNotificationSoundId; label: string }> = [
    { id: 'none', label: t('none') },
    ...BUILTIN_SOUNDS.map(([id, key]) => ({ id, label: t(key) })),
    ...(custom ? [{ id: `custom:${custom.fileId}` as TaskNotificationSoundId, label: custom.displayName }] : []),
  ];

  return (
    <div className={styles.soundBlock}>
      <div className={styles.soundGrid} role="radiogroup" aria-label={t('sound')}>
        {tiles.map((tile) => {
          const active = tile.id === selected;
          const isCustom = tile.id.startsWith('custom:');
          return (
            <div key={tile.id} className={`${styles.soundTile}${isCustom ? ` ${styles.soundTileWide}` : ''}${active ? ` ${styles.soundTileActive}` : ''}`}>
              <button
                type="button"
                role="radio"
                aria-checked={active}
                className={styles.soundSelect}
                disabled={saving}
                title={tile.label}
                onClick={() => { if (!active) onSelect(tile.id); }}
              >
                <span className={styles.soundRadio} aria-hidden="true" />
                {isCustom ? <span className={styles.soundTag}>{t('customTag')}</span> : null}
                <span className={styles.soundName}>{tile.label}</span>
              </button>
              {tile.id !== 'none' ? (
                <button
                  type="button"
                  className={styles.iconButton}
                  aria-label={`${t('preview')}: ${tile.label}`}
                  title={t('preview')}
                  onClick={() => void playNotificationSound({ id: tile.id, volume: volumeDraft > 0 ? volumeDraft : 0.8 })}
                >
                  <Play size={12} strokeWidth={2.4} aria-hidden="true" />
                </button>
              ) : null}
              {isCustom ? (
                <button
                  type="button"
                  className={`${styles.iconButton} ${styles.iconButtonDanger}`}
                  aria-label={t('removeCustomSound')}
                  title={t('removeCustomSound')}
                  disabled={saving}
                  onClick={onRemoveCustom}
                >
                  <Trash2 size={12} strokeWidth={2.2} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          );
        })}
        <button type="button" className={styles.addTile} disabled={saving} onClick={onChooseFile}>
          <Plus size={13} strokeWidth={2.4} aria-hidden="true" />
          <span>{t('chooseFile')}</span>
        </button>
      </div>

      <label className={`${styles.volumeRow}${muted ? ` ${styles.volumeRowMuted}` : ''}`}>
        <VolumeIcon size={15} strokeWidth={2.2} aria-hidden="true" className={styles.volumeIcon} />
        <span className={styles.volumeLabel}>{t('volume')}</span>
        <input
          type="range"
          min="0"
          max="1"
          step="0.1"
          value={volumeDraft}
          disabled={preferences.sound.id === 'none'}
          className={styles.volumeSlider}
          style={{ '--volume-fill': `${percent}%` } as CSSProperties}
          aria-valuetext={`${percent}%`}
          {...volumeHandlers}
        />
        <span className={styles.volumeValue}>{percent}%</span>
      </label>
    </div>
  );
}
