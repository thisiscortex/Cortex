'use client';

import { createContext, useContext } from 'react';

interface SessionDebugContextValue {
  /** Registers one avatar click; returns its position in the current burst (1-based). */
  registerClick: () => number;
}

export const SessionDebugContext = createContext<SessionDebugContextValue | null>(null);

export function useSessionDebugTrigger() {
  return useContext(SessionDebugContext);
}
