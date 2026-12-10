import type { StateCreator } from 'zustand';
import type { GoalUiState } from '@/components/session-workspace/goalUiState';
import type { PendingApproval } from '@/components/session-workspace/types';

export interface TurnControlSlice {
  isStreaming: boolean;
  activeTurnId: string | null;
  activeGoal: GoalUiState | null;
  pendingApproval: PendingApproval | null;
  setIsStreaming: (streaming: boolean) => void;
  setActiveTurnId: (turnId: string | null) => void;
  setActiveGoal: (goal: GoalUiState | null) => void;
  setPendingApproval: (approval: PendingApproval | null) => void;
}

export const createTurnControlSlice: StateCreator<
  TurnControlSlice,
  [],
  [],
  TurnControlSlice
> = (set) => ({
  isStreaming: false,
  activeTurnId: null,
  activeGoal: null,
  pendingApproval: null,
  setIsStreaming: (isStreaming) => set({ isStreaming }),
  setActiveTurnId: (activeTurnId) => set({ activeTurnId }),
  setActiveGoal: (activeGoal) => set({ activeGoal }),
  setPendingApproval: (pendingApproval) => set({ pendingApproval }),
});
