'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import type { GitReviewData, TurnBaseline } from './types';
import { fileStatusClass, fileStatusLabel, mergeTurnBaselines, parseUnifiedDiff, shortPath } from './helpers';
import InlineDiff from './InlineDiff';
import SplitDiff from './SplitDiff';
import TurnHistorySelect from './TurnHistorySelect';
import { clearLiveGitReviewCache, useGitReviewData } from './useGitReviewData';
import BranchControls from './BranchControls';
import { X } from 'lucide-react';

type ReviewOwnerDocument = Pick<Document, 'querySelector'>;

/** Close through the existing workspace toggle so persistence/native menu state stay owner-controlled. */
export function requestCloseGitReviewPanel(root: ReviewOwnerDocument = document): boolean {
  const owner = root.querySelector('button[data-git-review-contract]');
  if (!owner || typeof (owner as HTMLElement).click !== 'function') return false;
  (owner as HTMLElement).click();
  return true;
}

export default function ChangeReviewPanel({
  reviewUrl,
  turnBaseline,
  refreshToken,
  focusBaselineId,
  focusFile,
  focusToken,
}: {
  reviewUrl: string;
  turnBaseline?: TurnBaseline;
  refreshToken: number;
  focusBaselineId?: string;
  focusFile?: string;
  focusToken?: number;
}) {
  const ui = useTranslations('interfaceLabels');
  const [scope, setScope] = useState<'git' | 'turn'>('git');
  const [view, setView] = useState<'inline' | 'split'>('split');
  const [selectedFile, setSelectedFile] = useState<string | undefined>();
  const [selectedTurnId, setSelectedTurnId] = useState<string | undefined>(turnBaseline?.baselineId);
  const [turnOptions, setTurnOptions] = useState<TurnBaseline[]>(() => turnBaseline ? [turnBaseline] : []);
  const [historyOffset, setHistoryOffset] = useState(0);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [branchBusy, setBranchBusy] = useState(false);
  const [branchError, setBranchError] = useState<string | null>(null);
  const [branchActionToken, setBranchActionToken] = useState(0);
  const activeTurnId = scope === 'turn'
    ? selectedTurnId || turnBaseline?.baselineId || turnOptions[0]?.baselineId
    : undefined;
  const canSelectTurn = !!(selectedTurnId || turnBaseline || turnOptions.length);
  const { data, loading, error } = useGitReviewData({
    reviewUrl,
    scope,
    baselineId: activeTurnId,
    file: selectedFile,
    freshnessToken: `${refreshToken}:${branchActionToken}`,
    enabled: scope === 'git' || !!activeTurnId,
  });

  useEffect(() => {
    setTurnOptions(turnBaseline ? [turnBaseline] : []);
    setSelectedTurnId(turnBaseline?.baselineId);
    setScope('git');
    setSelectedFile(undefined);
    setBranchError(null);
    setHistoryOffset(0);
    setHistoryHasMore(false);
    setHistoryError(null);
  }, [reviewUrl]);

  useEffect(() => {
    if (!turnBaseline) return;
    setTurnOptions((prev) => mergeTurnBaselines([turnBaseline, ...prev]));
    setSelectedTurnId((current) => current || turnBaseline.baselineId);
  }, [turnBaseline]);

  useEffect(() => {
    if (!focusBaselineId) return;
    if (focusBaselineId === 'git') {
      setScope('git');
      setSelectedTurnId(undefined);
      setSelectedFile(undefined);
      return;
    }
    setSelectedTurnId(focusBaselineId);
    setScope('turn');
    setSelectedFile(focusFile);
  }, [focusBaselineId, focusFile, focusToken, reviewUrl]);

  useEffect(() => {
    if (!data || !Array.isArray(data.turnBaselines)) return;
    setTurnOptions((prev) => mergeTurnBaselines([...(turnBaseline ? [turnBaseline] : []), ...data.turnBaselines, ...prev]));
    const pageEnd = (data.turnBaselinesOffset || 0) + data.turnBaselines.length;
    if (pageEnd >= historyOffset) {
      setHistoryOffset(pageEnd);
      setHistoryHasMore(data.turnBaselinesHasMore === true);
    }
  }, [data, historyOffset, turnBaseline]);

  const loadOlderTurns = async () => {
    if (historyLoading || !historyHasMore) return;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const params = new URLSearchParams({
        historyOffset: String(historyOffset),
        historyLimit: '50',
        diff: '0',
      });
      if (activeTurnId) params.set('baselineId', activeTurnId);
      const res = await fetch(`${reviewUrl}${reviewUrl.includes('?') ? '&' : '?'}${params}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.error) throw new Error(body.error || 'Could not load older turns');
      const next = body as GitReviewData;
      setTurnOptions((prev) => mergeTurnBaselines([...prev, ...(next.turnBaselines || [])]));
      setHistoryOffset((next.turnBaselinesOffset || historyOffset) + (next.turnBaselines?.length || 0));
      setHistoryHasMore(next.turnBaselinesHasMore === true);
    } catch (value: any) {
      setHistoryError(value?.message || 'Could not load older turns');
    } finally {
      setHistoryLoading(false);
    }
  };

  const diffLines = useMemo(() => parseUnifiedDiff(data?.diff || ''), [data?.diff]);
  const selected = data?.selectedFile || selectedFile;
  const selectedChange = data?.files.find((file) => file.path === selected);
  const checkoutBranch = async (branch: string, create = false) => {
    const nextBranch = branch.trim();
    if (!nextBranch) return false;
    setBranchBusy(true);
    setBranchError(null);
    try {
      const res = await fetch(reviewUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'checkout', branch: nextBranch, create }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.error) throw new Error(body.error || 'Could not update branch');
      clearLiveGitReviewCache(reviewUrl);
      setScope('git');
      setSelectedFile(undefined);
      setBranchActionToken((tick) => tick + 1);
      return true;
    } catch (e: any) {
      setBranchError(e?.message || 'Could not update branch');
      return false;
    } finally {
      setBranchBusy(false);
    }
  };

  return (
    <section className="change-review-panel" aria-label={ui('changesReview')}>
      <div className="change-review-topbar">
        <div className="change-review-tabs" role="tablist" aria-label={ui('changeScope')}>
          <button
            type="button"
            className={scope === 'git' ? 'active' : ''}
            onClick={() => {
              if (scope !== 'git') setSelectedFile(undefined);
              setScope('git');
            }}
          >
            Git
          </button>
          <button
            type="button"
            className={scope === 'turn' ? 'active' : ''}
            onClick={() => {
              if (!selectedTurnId && turnOptions[0]) setSelectedTurnId(turnOptions[0].baselineId);
              if (scope !== 'turn') setSelectedFile(undefined);
              setScope('turn');
            }}
            disabled={!canSelectTurn}
            title={canSelectTurn ? ui('changesSinceASelectedTurnStarted') : ui('sendALocalTurnToCaptureTurnChanges')}
          >
            {ui('turn')}
          </button>
        </div>
        {scope === 'turn' && turnOptions.length > 0 && (
          <TurnHistorySelect
            turns={turnOptions}
            value={activeTurnId || ''}
            hasMore={historyHasMore}
            loadingMore={historyLoading}
            onChange={(baselineId) => {
              setSelectedTurnId(baselineId);
              setSelectedFile(undefined);
            }}
            onLoadMore={loadOlderTurns}
          />
        )}
        {scope === 'git' && data?.branches.length ? (
          <BranchControls branches={data.branches} branch={data.branch} busy={branchBusy} onCheckout={checkoutBranch} />
        ) : null}
        <div className="change-review-meta">
          {data ? (
            <>
              <span title={data.repoRoot}>{shortPath(data.repoRoot)}</span>
              <span>{data.branch}</span>
              {data.head && <span>{data.head}</span>}
            </>
          ) : scope === 'turn' && activeTurnId ? (
            <span>Loading selected turn...</span>
          ) : null}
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
        <button
          type="button"
          className="change-review-close"
          onClick={() => requestCloseGitReviewPanel()}
          aria-label={ui('closeChanges')}
          title={ui('closeChanges')}
          data-git-review-close
        >
          <X size={16} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>

      {scope === 'turn' && !activeTurnId ? (
        <div className="change-review-empty">
          Turn changes will appear after the next local agent turn starts.
        </div>
      ) : error || branchError ? (
        <div className="change-review-empty">{error || branchError}</div>
      ) : (
        <div className="change-review-body">
          <aside className="change-file-list" aria-label={ui('changedFiles')}>
            <div className="change-summary">
              {loading && !data
                ? 'Loading changes...'
                : data
                  ? (
                    <>
                      <span>{data.summary.files} {ui('file')}{data.summary.files === 1 ? '' : 's'} changed</span>
                      <span className="change-summary-add">+{data.summary.additions}</span>
                      <span className="change-summary-del">-{data.summary.deletions}</span>
                    </>
                  )
                  : 'No changes'}
            </div>
            {data?.files.length ? (
              data.files.map((file) => (
                <button
                  key={`${file.status}:${file.path}`}
                  type="button"
                  className={`change-file-item status-${fileStatusClass(file.status)}${selected === file.path ? ' active' : ''}`}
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
              ))
            ) : (
              <div className="change-review-empty small">
                {loading ? 'Loading files...' : 'No changed files.'}
              </div>
            )}
          </aside>
          <div key={`${view}:${selected || ''}:${activeTurnId || scope}`} className={`diff-review ${view}-view`}>
            {historyError ? <div className="diff-loading">{historyError}</div> : null}
            {loading && data ? <div className="diff-loading">Refreshing...</div> : null}
            {data?.files.length && data.diff ? (
              view === 'inline'
                ? <InlineDiff lines={diffLines} />
                : <SplitDiff lines={diffLines} />
            ) : (
              <div className="change-diff-placeholder">
                <div className="change-diff-placeholder-title">
                  {selectedChange ? selectedChange.path : 'No file selected'}
                </div>
                <div className="change-diff-placeholder-subtitle">
                  {selectedChange
                    ? selectedChange.binary
                      ? 'Binary or large file. Text diff is not available.'
                      : 'Select a changed file to review its diff.'
                    : data?.files.length
                      ? 'Select a changed file to review its diff.'
                      : 'No changed files in this scope.'}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
