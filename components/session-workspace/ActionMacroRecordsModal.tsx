'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { Clock, Footprints, Trash2, X } from 'lucide-react';
import { AppOverlay } from '@/components/NativeViewOcclusion';
import type { ActionMacroRecording, ActionMacroStep, ActionMacroSummary } from './types';
import styles from './action-macro-records-modal.module.css';

const MAX_STEPS_SHOWN = 400;

function formatDuration(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  return minutes > 0 ? `${minutes}m ${total % 60}s` : `${total}s`;
}

function formatDate(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function formatArgs(step: ActionMacroStep): string {
  if (!step.args || typeof step.args !== 'object') return '';
  try {
    const text = JSON.stringify(step.args);
    return text === '{}' ? '' : text;
  } catch {
    return String(step.args);
  }
}

const plural = (count: number) => `${count} step${count === 1 ? '' : 's'}`;

/** History of saved desktop macros: list on the left, full step detail on the right. Presentational. */
export function ActionMacroRecordsModal({
  recordings, selectedName, selected, loading, attachedName, renaming, renameDraft, renameBusy, deleteBusy,
  onSelect, onRenameDraft, onBeginRename, onCancelRename, onSaveRename, onAttach, onClearAttached, onDelete, onClose,
}: {
  recordings: ActionMacroSummary[];
  selectedName: string | null;
  selected: ActionMacroRecording | null;
  loading: boolean;
  attachedName?: string | null;
  renaming: boolean;
  renameDraft: string;
  renameBusy: boolean;
  deleteBusy: boolean;
  onSelect: (name: string) => void;
  onRenameDraft: (value: string) => void;
  onBeginRename: () => void;
  onCancelRename: () => void;
  onSaveRename: () => void;
  onAttach: () => void;
  onClearAttached: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('sessionWorkspace');
  const frameRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const renameRef = useRef<HTMLInputElement>(null);
  const closeCallback = useRef(onClose);
  closeCallback.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if ((event.target as HTMLElement | null)?.tagName === 'INPUT') return;
        event.preventDefault();
        closeCallback.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const controls = Array.from(frameRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)') ?? []);
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, []);

  useEffect(() => {
    if (!renaming) return;
    renameRef.current?.focus();
    renameRef.current?.select();
  }, [renaming]);

  if (typeof document === 'undefined') return null;
  const isAttached = !!attachedName && attachedName === selectedName;
  const steps = selected?.steps ?? [];
  const shown = steps.slice(0, MAX_STEPS_SHOWN);
  const unchanged = !renameDraft.trim() || renameDraft.trim() === selected?.name;

  return createPortal(
    <AppOverlay className={styles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={frameRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="macro-records-title">
        <header className={styles.header}>
          <div className={styles.headText}>
            <h2 id="macro-records-title">{t('desktopMacros')}</h2>
            <p>{recordings.length ? `${recordings.length} saved` : t('noSavedMacros')}</p>
          </div>
          <button ref={closeRef} type="button" className={styles.iconButton} aria-label={t('closeMacroRecords')} onClick={onClose}>
            <X size={16} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </header>

        {recordings.length === 0 ? (
          <div className={styles.empty}>{t('noSavedMacros')}</div>
        ) : (
          <div className={styles.body}>
            <div className={styles.list} role="listbox" aria-label={t('savedDesktopMacros')}>
              {recordings.map((item) => (
                <button key={item.name} type="button" role="option" aria-selected={item.name === selectedName}
                  className={`${styles.row}${item.name === selectedName ? ` ${styles.selected}` : ''}`}
                  title={item.error || item.name} onClick={() => onSelect(item.name)}>
                  <span className={styles.rowName}>
                    {item.name}
                    {item.name === attachedName && <span className={styles.dot} aria-label={t('attached')} />}
                  </span>
                  <span className={styles.rowMeta}>
                    {item.error || [plural(item.stepCount), formatDuration(item.durationMs), formatDate(item.createdAt)].filter(Boolean).join(' · ')}
                  </span>
                </button>
              ))}
            </div>

            <section className={styles.detail}>
              {loading ? <div className={styles.empty}>{t('loadingMacro')}</div>
                : !selected ? <div className={styles.empty}>{t('selectAMacro')}</div>
                : <>
                  <div className={styles.detailHead}>
                    {renaming ? (
                      <form className={styles.renameForm} onSubmit={(event) => { event.preventDefault(); onSaveRename(); }}>
                        <input ref={renameRef} className={styles.renameInput} value={renameDraft} disabled={renameBusy}
                          aria-label={t('macroName')} onChange={(event) => onRenameDraft(event.target.value)}
                          onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onCancelRename(); } }} />
                      </form>
                    ) : <h3 className={styles.detailName}>{selected.name}</h3>}
                    {isAttached && <span className={styles.badge}>{t('attached')}</span>}
                  </div>
                  <div className={styles.chips}>
                    <span><Footprints size={13} aria-hidden="true" />{plural(steps.length)}</span>
                    {formatDuration(selected.durationMs) && <span><Clock size={13} aria-hidden="true" />{formatDuration(selected.durationMs)}</span>}
                    {formatDate(selected.createdAt) && <span>{formatDate(selected.createdAt)}</span>}
                    {selected.platform && <span>{selected.platform}</span>}
                  </div>

                  <ol className={styles.steps} aria-label={t('macroSteps')}>
                    {shown.length ? shown.map((step, index) => (
                      <li key={`${index}-${step.tool || 'step'}`} className={styles.step}>
                        <span className={styles.stepIndex}>{index + 1}</span>
                        <span className={styles.stepBody}>
                          <span className={styles.stepTool}>
                            {step.tool || 'step'}
                            {typeof step.delayMs === 'number' && step.delayMs > 0 && <em>+{Math.round(step.delayMs)}ms</em>}
                          </span>
                          {formatArgs(step) && <code className={styles.stepArgs}>{formatArgs(step)}</code>}
                        </span>
                      </li>
                    )) : <li className={styles.empty}>{t('noStepsRecorded')}</li>}
                    {steps.length > shown.length && <li className={styles.more}>+{steps.length - shown.length} {t('moreSteps')}</li>}
                  </ol>

                  <footer className={styles.actions}>
                    <button type="button" className={styles.primary} onClick={onAttach} disabled={isAttached}>
                      {isAttached ? ui('attached') : ui('attach')}
                    </button>
                    {isAttached && <button type="button" onClick={onClearAttached}>{t('clearContext')}</button>}
                    {renaming ? <>
                      <button type="button" onClick={onSaveRename} disabled={renameBusy || unchanged}>{t('saveName')}</button>
                      <button type="button" onClick={onCancelRename} disabled={renameBusy}>{t('cancel')}</button>
                    </> : <button type="button" onClick={onBeginRename} disabled={renameBusy}>{t('rename')}</button>}
                    <button type="button" className={styles.danger} onClick={onDelete} disabled={deleteBusy}>
                      <Trash2 size={14} strokeWidth={2.2} aria-hidden="true" />{t('delete')}
                    </button>
                  </footer>
                </>}
            </section>
          </div>
        )}
      </div>
    </AppOverlay>,
    document.body,
  );
}
