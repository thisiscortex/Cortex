'use client';

import { useTranslations } from 'next-intl';
import type { TurnBaseline } from './types';
import { formatReviewDateTime } from './helpers';

function turnLabel(turn: TurnBaseline, ui: ReturnType<typeof useTranslations<'interfaceLabels'>>): string {
  const parts = [formatReviewDateTime(turn.createdAt)];
  if (turn.state) parts.push(turn.undoneAt ? ui('undone') : turn.state);
  if (turn.summary) parts.push(ui('fileCount', { n: turn.summary.files }));
  if (turn.promptExcerpt?.trim()) parts.push(turn.promptExcerpt.trim().replace(/\s+/g, ' ').slice(0, 72));
  else if (turn.legacy) parts.push(ui('legacyComparison'));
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
  const ui = useTranslations('interfaceLabels');
  return (
    <div className="change-branch-controls">
      <select
        className="change-turn-select"
        aria-label={ui('selectImmutableTurnSnapshot')}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {turns.map((turn) => (
          <option key={turn.baselineId} value={turn.baselineId}>{turnLabel(turn, ui)}</option>
        ))}
      </select>
      {hasMore ? (
        <button type="button" className="change-branch-new" disabled={loadingMore} onClick={onLoadMore}>
          {loadingMore ? ui('loading') : ui('olderTurns')}
        </button>
      ) : null}
    </div>
  );
}
