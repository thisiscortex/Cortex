'use client';

import { CircleDot, ScrollText, Square } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './action-macro-controls.module.css';

/** Recording and saved records form one block; the parent retains all I/O. */
export function ActionMacroControls({ recording, busy, recordingLabel, attachedName, recordsCount, open, onToggleRecording, onToggleRecords }: {
  recording: boolean;
  busy: boolean;
  recordingLabel: string;
  attachedName?: string | null;
  recordsCount: number;
  open: boolean;
  onToggleRecording: () => void;
  onToggleRecords: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('composerMore');
  return <div className={`action-macro-block ${styles.block}`} role="group" aria-label={t('actionsRecords')}>
    <span className={styles.heading}>{t('actionsRecords')}</span>
    <div className={styles.buttons}>
      <button type="button" className={`computer-control-pill action-macro-pill ${styles.button}${recording ? ' recording' : ''}`}
        disabled={busy} aria-label={recording ? ui('stopAndSaveActionMacroRecording') : ui('recordAnActionMacro')} aria-pressed={recording}
        title={recording ? ui('recordingMacroHint') : ui('recordMacroHint')}
        onClick={onToggleRecording}>
        {recording ? <Square size={14} strokeWidth={2.2} aria-hidden="true" /> : <CircleDot size={16} strokeWidth={2.2} aria-hidden="true" />}
        <span>{recording ? recordingLabel : ui('actionMacro')}</span>
      </button>
      <button type="button" className={`computer-control-pill action-macro-list-pill ${styles.button}${attachedName ? ' enabled' : ''}`}
        aria-haspopup="dialog" aria-expanded={open} data-composer-menu-close aria-label={attachedName ? ui('viewAttachedMacroValue', { value: attachedName }) : ui('viewSavedActionMacros')}
        title={attachedName ? ui('macroAttachedValue', { value: attachedName }) : ui('viewSavedDesktopMacros')} onClick={onToggleRecords}>
        <ScrollText size={15} strokeWidth={2.2} aria-hidden="true" />
        <span>{attachedName ? ui('macroAttached') : recordsCount ? ui('recordsValue', { value: recordsCount }) : ui('records')}</span>
      </button>
    </div>
  </div>;
}
