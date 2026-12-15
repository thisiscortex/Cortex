'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { MessageChangeSummary } from '@/lib/types';
import { fileStatusClass, fileStatusLabel, formatReviewTime, parseTranscriptPatch, shortPath } from './helpers';
import InlineDiff from './InlineDiff';
import SplitDiff from './SplitDiff';

export default function ChatChangeReviewPanel({
  summary,
  initialFile,
  onOpenGit,
}: {
  summary: MessageChangeSummary;
  initialFile?: string;
  onOpenGit?: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const [view, setView] = useState<'inline' | 'split'>('split');
  const [selectedFile, setSelectedFile] = useState<string | undefined>(initialFile || summary.files[0]?.path);

  useEffect(() => {
    setSelectedFile(initialFile || summary.files[0]?.path);
  }, [initialFile, summary.baselineId, summary.files]);

  const selectedChange = summary.files.find((file) => file.path === selectedFile) || summary.files[0];
  const diffLines = useMemo(() => parseTranscriptPatch(selectedChange?.diff || ''), [selectedChange?.diff]);

  return (
    <section className="change-review-panel" aria-label={ui('chatTurnChangesReview')}>
      <div className="change-review-topbar">
        <div className="change-review-tabs" role="tablist" aria-label={ui('changeScope')}>
          {onOpenGit ? (
            <button type="button" onClick={onOpenGit}>Git</button>
          ) : null}
          <button type="button" className="active">{ui('chatTurn')}</button>
        </div>
        <div className="change-review-meta">
          {summary.repoRoot ? <span title={summary.repoRoot}>{shortPath(summary.repoRoot)}</span> : null}
          <span>{formatReviewTime(summary.createdAt)}</span>
        </div>
        <div className="change-review-view-toggle" role="tablist" aria-label={ui('diffView')}>
          <button
            type="button"
            className={view === 'inline' ? 'active' : ''}
            onClick={() => setView('inline')}
          >
            {ui('inline')}
          </button>
          <button
            type="button"
            className={view === 'split' ? 'active' : ''}
            onClick={() => setView('split')}
          >
            {ui('split')}
          </button>
        </div>
      </div>

      <div className="change-review-body">
        <aside className="change-file-list" aria-label={ui('changedFiles')}>
          <div className="change-summary">
            <span>{summary.summary.files} {ui('file')}{summary.summary.files === 1 ? '' : 's'} changed</span>
            <span className="change-summary-add">+{summary.summary.additions}</span>
            <span className="change-summary-del">-{summary.summary.deletions}</span>
          </div>
          {summary.files.map((file) => (
            <button
              key={`${file.status}:${file.path}`}
              type="button"
              className={`change-file-item status-${fileStatusClass(file.status)}${selectedChange?.path === file.path ? ' active' : ''}`}
              onClick={() => setSelectedFile(file.path)}
              title={file.oldPath ? `${file.oldPath} -> ${file.path}` : file.path}
            >
              <span className={`change-file-status status-${fileStatusClass(file.status)}`}>
                {fileStatusLabel(file.status)}
              </span>
              <span className="change-file-path">{file.path}</span>
              <span className="change-file-stat">
                {file.binary ? ui('bin') : (
                  <>
                    <span className="change-stat-add">+{file.additions}</span>
                    <span className="change-stat-del">-{file.deletions}</span>
                  </>
                )}
              </span>
            </button>
          ))}
        </aside>
        <div key={`${view}:${selectedChange?.path || ''}:${summary.baselineId}`} className={`diff-review ${view}-view`}>
          {selectedChange?.diff ? (
            view === 'inline'
              ? <InlineDiff lines={diffLines} />
              : <SplitDiff lines={diffLines} />
          ) : (
            <div className="change-diff-placeholder">
              <div className="change-diff-placeholder-title">
                {selectedChange ? selectedChange.path : 'No file selected'}
              </div>
              <div className="change-diff-placeholder-subtitle">
                {selectedChange?.binary ? 'Binary diff preview is unavailable.' : 'No patch text was captured for this change.'}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
