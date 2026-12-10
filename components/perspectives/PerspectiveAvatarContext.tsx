'use client';

import { createContext, useContext, type ReactNode } from 'react';

import type { BrainHistoryPlacement } from './brainHistoryPlacement';

interface PerspectiveAvatarContextValue {
  history?: { history: BrainHistoryPlacement; tail: BrainHistoryPlacement };
  historyError?: string | null;
  active: boolean;
  avatarUrl: string | null;
  appearanceAt: (turnStartedAt: string | number) => { active: boolean; avatarUrl: string | null };
  open: (anchor: HTMLElement) => void;
}

const PerspectiveAvatarContext = createContext<PerspectiveAvatarContextValue | null>(null);

export function PerspectiveAvatarProvider({ value, children }: { value: PerspectiveAvatarContextValue | null; children: ReactNode }) {
  return <PerspectiveAvatarContext.Provider value={value}>{children}</PerspectiveAvatarContext.Provider>;
}

export function usePerspectiveAvatar() {
  return useContext(PerspectiveAvatarContext);
}
