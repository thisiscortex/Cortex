'use client';

import type { TurnBaseline } from './types';
import { formatReviewDateTime } from './helpers';

function turnLabel(turn: TurnBaseline): string {
  const parts = [formatReviewDateTime(turn.createdAt)];
  if (turn.state) parts.push(turn.undoneAt ? 'undone' : turn.state);
  if (turn.summary) parts.push(`${turn.summary.files} file${turn.summary.files === 1 ? '' : 's'}`);
  if (turn.promptExcerpt?.trim()) parts.push(turn.promptExcerpt.trim().replace(/\s+/g, ' ').slice(0, 72));
  else if (turn.legacy) parts.push('legacy live comparison');
  else parts.push(turn.branch);
  return parts.filter(Boolean).join(' · ');
}

export default function TurnHistorySelect({
  turns,
  value,
  hasMore,
  loadingMore,
  onChange,
  onLoadMore,
}: {
  turns: TurnBaseline[];
  value: string;
  hasMore: boolean;
  loadingMore: boolean;
  onChange: (baselineId: string) => void;
  onLoadMore: () => void;
}) {
  return (
    <div className="change-branch-controls">
      <select
        className="change-turn-select"
        aria-label="Select immutable turn snapshot"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {turns.map((turn) => (
          <option key={turn.baselineId} value={turn.baselineId}>{turnLabel(turn)}</option>
        ))}
      </select>
      {hasMore ? (
        <button type="button" className="change-branch-new" disabled={loadingMore} onClick={onLoadMore}>
          {loadingMore ? 'Loading…' : 'Older turns'}
        </button>
      ) : null}
    </div>
  );
}
