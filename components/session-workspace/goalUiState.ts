// Mirrors lib/goals.ts's GoalStatus/GoalRecord, trimmed to what the header
// badge needs. Kept in client code because the server module pulls in
// `fs`/`child_process`.
export interface GoalUiState {
  status: 'active' | 'paused' | 'achieved' | 'cleared';
  condition?: string;
  reason?: string;
  turns?: number;
}

export function normalizeGoalUiState(goal: any): GoalUiState | null {
  if (!goal || goal.status === 'cleared') return null;
  return {
    status: goal.status,
    condition: typeof goal.condition === 'string' ? goal.condition : undefined,
    reason: typeof goal.lastReason === 'string' ? goal.lastReason : undefined,
    turns: typeof goal.turns === 'number' ? goal.turns : undefined,
  };
}
