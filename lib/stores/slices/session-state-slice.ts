import type { StateCreator } from 'zustand';
import type { EngineKind } from '@/lib/engines/types';
import type { Provider, Tab, ChatState } from '@/components/session-workspace/types';

export interface SessionStateSlice {
  activeTab: Tab;
  activeProvider: Provider;
  activeSessionId: string | null;
  activeConversationKey: string | null;
  setActiveTab: (tab: Tab) => void;
  setActiveProvider: (provider: Provider) => void;
  setActiveSessionId: (sessionId: string | null) => void;
  setActiveConversationKey: (key: string | null) => void;
}

export const createSessionStateSlice: StateCreator<
  SessionStateSlice,
  [],
  [],
  SessionStateSlice
> = (set) => ({
  activeTab: 'local',
  activeProvider: 'codex',
  activeSessionId: null,
  activeConversationKey: null,
  setActiveTab: (activeTab) => set({ activeTab }),
  setActiveProvider: (activeProvider) => set({ activeProvider }),
  setActiveSessionId: (activeSessionId) => set({ activeSessionId }),
  setActiveConversationKey: (activeConversationKey) => set({ activeConversationKey }),
});
