'use client';

import { useContext, useEffect, useId, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { openLocalFile, showFileContextMenu } from '@/lib/file-viewer/client';
import { resolveFileTarget } from '@/lib/file-viewer/targets';
import { TURN_CHANGE_CARD_CONTRACT } from '@/lib/git-review-contract';
import type { MessageChangeSummary } from '@/lib/types';
import {
  changeStatusClass,
  changeStatusLabel,
  dominantChangeStatus,
} from './changeCardStatus';
import { ChangeReviewActionsContext } from './ChangeReviewActionsContext';

export default function MessageChangesCard({
  changes,
  onReview,
  onUndo,
}: {
  changes: MessageChangeSummary;
  onReview?: (baselineId: string, filePath?: string) => void;
  onUndo?: (baselineId: string) => Promise<void> | void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('chat');
  const tCommon = useTranslations('common');
  const { undoDisabled } = useContext(ChangeReviewActionsContext);
  const [expanded, setExpanded] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [undoError, setUndoError] = useState('');
  const filesId = useId();
  useEffect(() => {
    setExpanded(false);
    setDismissed(false);
    setUndoError('');
  }, [changes.baselineId]);
  useEffect(() => {
    if (changes.undone) setUndoError('');
  }, [changes.undone]);
  const visibleFiles = expanded ? changes.files : changes.files.slice(0, 3);
  const hiddenCount = Math.max(0, changes.files.length - visibleFiles.length);
  const fileCount = changes.files.length;
  const action = changes.undone
    ? 'Undid'
    : changes.state === 'stopped'
      ? 'Stopped after editing'
      : changes.state === 'error'
        ? 'Failed after editing'
        : 'Edited';
  const title = `${action} ${fileCount} ${fileCount === 1 ? 'file' : 'files'}`;
  const dominantStatus = dominantChangeStatus(changes);

  const fileTarget = (filePath: string) => {
    const target = resolveFileTarget(filePath, changes.repoRoot, { projectRoot: changes.repoRoot });
    return target ? { ...target, exactPath: true } : null;
  };
  const openFileContextMenu = (event: MouseEvent<HTMLButtonElement>, filePath: string) => {
    const target = fileTarget(filePath);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    showFileContextMenu(target, { x: event.clientX, y: event.clientY }, { openLabel: 'Preview' });
  };
  const openFileContextMenuFromKeyboard = (event: KeyboardEvent<HTMLButtonElement>, filePath: string) => {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    const target = fileTarget(filePath);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    showFileContextMenu(target, { x: rect.left, y: rect.bottom }, { openLabel: 'Preview' });
  };
  const previewFile = (filePath: string) => {
    const target = fileTarget(filePath);
    if (target) openLocalFile(target);
  };

  const undo = async () => {
    if (!onUndo || changes.undone || undoing || undoDisabled) return;
    setUndoError('');
    setUndoing(true);
    try {
      await onUndo(changes.baselineId);
    } catch (error) {
      setUndoError(error instanceof Error ? error.message : 'Could not undo changes');
    } finally {
      setUndoing(false);
    }
  };

  if (!fileCount || dismissed) return null;
  return (
    <div
      className={`message-change-card${changes.undone ? ' undone' : ''}`}
      role="group"
      aria-label={t('turnChanges')}
      data-turn-change-card-contract={TURN_CHANGE_CARD_CONTRACT}
      data-change-baseline-id={changes.baselineId}
    >
      <div className="message-change-head">
        <div className={`message-change-icon status-${dominantStatus}`} aria-hidden="true" />
        <div className="message-change-title-wrap">
          <div className="message-change-title">{title}</div>
          <div className="message-change-stats">
            <span className="message-change-add">+{changes.summary.additions}</span>
            <span className="message-change-del">-{changes.summary.deletions}</span>
          </div>
        </div>
        <div className="message-change-actions">
          {onUndo && (changes.scope === 'turn' || !changes.scope) && (
            <button
              type="button"
              onClick={undo}
              disabled={changes.undone || undoDisabled}
              aria-disabled={changes.undone || undoing || undoDisabled}
              aria-busy={undoing || undefined}
              data-change-action="undo"
            >
              {undoing ? ui('undoing') : changes.undone ? ui('undone') : ui('undo')}
            </button>
          )}
          {onReview && (
            <button
              type="button"
              className="primary"
              onClick={() => onReview(changes.baselineId)}
              data-change-action="review"
            >
              {t('review')}
            </button>
          )}
          <button
            type="button"
            className="message-change-close"
            onClick={() => setDismissed(true)}
            aria-label={tCommon('close')}
            title={tCommon('close')}
            data-change-action="close"
          >
            <X size={15} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      </div>
      {undoError ? <div className="message-change-error" role="alert">{undoError}</div> : null}
      <div className="message-change-files" id={filesId}>
        {visibleFiles.map((file) => {
          const deleted = changeStatusClass(file.status) === 'd';
          return (
            <button
              key={`${file.status}:${file.path}`}
              type="button"
              className={`message-change-file status-${changeStatusClass(file.status)}`}
              title={file.oldPath ? `${file.oldPath} -> ${file.path}` : file.path}
              disabled={deleted && !onReview}
              onClick={() => deleted ? onReview?.(changes.baselineId, file.path) : previewFile(file.path)}
              onContextMenu={!deleted ? (event) => openFileContextMenu(event, file.path) : undefined}
              onKeyDown={!deleted ? (event) => openFileContextMenuFromKeyboard(event, file.path) : undefined}
              aria-haspopup={!deleted ? 'menu' : undefined}
              data-change-action={`file:${file.status}:${file.path}`}
            >
              <span className={`message-change-file-status status-${changeStatusClass(file.status)}`}>
                {changeStatusLabel(file.status)}
              </span>
              <span className="message-change-path">{file.path}</span>
              <span className="message-change-file-stat">
                {file.binary ? ui('bin') : (
                  <>
                    <span className="message-change-add">+{file.additions}</span>
                    <span className="message-change-del">-{file.deletions}</span>
                  </>
                )}
              </span>
            </button>
          );
        })}
        {hiddenCount > 0 && (
          <button
            type="button"
            className="message-change-more"
            onClick={() => setExpanded(true)}
            aria-expanded="false"
            aria-controls={filesId}
            data-change-action="expand"
          >
            {t('show')} {hiddenCount} {t('more')} {hiddenCount === 1 ? ui('file') : ui('files')}
            <ChevronDown size={13} strokeWidth={2.3} aria-hidden="true" />
          </button>
        )}
        {expanded && changes.files.length > 3 && (
          <button
            type="button"
            className="message-change-more"
            onClick={() => setExpanded(false)}
            aria-expanded="true"
            aria-controls={filesId}
            data-change-action="collapse"
          >
            {t('showFewerFiles')}
            <ChevronUp size={13} strokeWidth={2.3} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
