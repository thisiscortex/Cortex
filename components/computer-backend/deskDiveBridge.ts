import type { DeskDiveSessionState, DeskDiveSetup } from './deskDiveModel';

export interface DeskDiveIdentity {
  provider: string;
  sessionId: string;
}

/** The preload's `claudeSessions.deskdive` surface (electron/deskdive-ipc.js). */
export interface DeskDiveBridge {
  setup: () => Promise<DeskDiveSetup>;
  status: (identity: DeskDiveIdentity) => Promise<DeskDiveSessionState>;
  stop: (identity: DeskDiveIdentity) => Promise<unknown>;
  resume: (identity: DeskDiveIdentity) => Promise<unknown>;
  revealInputMonitoring: () => Promise<boolean>;
}

/** Null outside Electron or in a window whose preload does not carry DeskDive. */
export function getDeskDiveBridge(): DeskDiveBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { claudeSessions?: { deskdive?: DeskDiveBridge } }).claudeSessions?.deskdive;
  return bridge && typeof bridge.status === 'function' ? bridge : null;
}
