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
  const t = useTranslations('composerMore');
  return <div className={`action-macro-block ${styles.block}`} role="group" aria-label={t('actionsRecords')}>
    <span className={styles.heading}>{t('actionsRecords')}</span>
    <div className={styles.buttons}>
      <button type="button" className={`computer-control-pill action-macro-pill ${styles.button}${recording ? ' recording' : ''}`}
        disabled={busy} aria-label={recording ? 'Stop and save action macro recording' : 'Record an action macro'} aria-pressed={recording}
        title={recording ? 'Recording your mouse and keyboard — click to stop and save the macro' : 'Record your mouse and keyboard into a replayable macro (ask the agent to "replay <name>" later)'}
        onClick={onToggleRecording}>
        {recording ? <Square size={14} strokeWidth={2.2} aria-hidden="true" /> : <CircleDot size={16} strokeWidth={2.2} aria-hidden="true" />}
        <span>{recording ? recordingLabel : 'Action macro'}</span>
      </button>
      <button type="button" className={`computer-control-pill action-macro-list-pill ${styles.button}${attachedName ? ' enabled' : ''}`}
        aria-haspopup="dialog" aria-expanded={open} data-composer-menu-close aria-label={attachedName ? `View attached macro ${attachedName}` : 'View saved action macros'}
        title={attachedName ? `Macro attached: ${attachedName}` : 'View saved desktop macros'} onClick={onToggleRecords}>
        <ScrollText size={15} strokeWidth={2.2} aria-hidden="true" />
        <span>{attachedName ? 'Macro attached' : recordsCount ? `Records ${recordsCount}` : 'Records'}</span>
      </button>
    </div>
  </div>;
}
