import { useTranslations } from 'next-intl';
import type { GoalUiState } from './goalUiState';
import { Target } from 'lucide-react';

export interface GoalLoopControlsProps {
  goal: GoalUiState | null;
}

export function GoalLoopControls({ goal }: GoalLoopControlsProps) {
  const ui = useTranslations('interfaceLabels');
  if (!goal) return null;

  return (
    <span
      className={`goal-badge goal-badge-${goal.status}`}
      title={[
        goal.condition ? ui('goalCondition', { value: goal.condition }) : null,
        goal.reason ? ui('goalLast', { value: goal.reason }) : null,
        typeof goal.turns === 'number' ? ui('goalTurns', { value: goal.turns }) : null,
      ].filter(Boolean).join('\n')}
    >
      <Target className="quick-icon" size={13} strokeWidth={2.3} aria-hidden="true" />
      {goal.status === 'achieved'
        ? ui('goalAchieved')
        : goal.status === 'paused'
          ? ui('goalPaused')
          : ui('goalActive')}
    </span>
  );
}

export default GoalLoopControls;
