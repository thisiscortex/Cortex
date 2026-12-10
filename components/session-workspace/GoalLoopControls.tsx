import type { GoalUiState } from './goalUiState';
import { Target } from 'lucide-react';

export interface GoalLoopControlsProps {
  goal: GoalUiState | null;
}

export function GoalLoopControls({ goal }: GoalLoopControlsProps) {
  if (!goal) return null;

  return (
    <span
      className={`goal-badge goal-badge-${goal.status}`}
      title={[
        goal.condition ? `Condition: ${goal.condition}` : null,
        goal.reason ? `Last check: ${goal.reason}` : null,
        typeof goal.turns === 'number' ? `Turns evaluated: ${goal.turns}` : null,
      ].filter(Boolean).join('\n')}
    >
      <Target className="quick-icon" size={13} strokeWidth={2.3} aria-hidden="true" />
      {goal.status === 'achieved'
        ? 'Goal achieved'
        : goal.status === 'paused'
          ? 'Goal paused'
          : 'Goal active'}
    </span>
  );
}

export default GoalLoopControls;
