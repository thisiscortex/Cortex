import type { EngineKind } from '@/lib/engines/types';
import type { SideChatHistory } from './history';
import type { SessionSideChatRunner } from './types';

export interface SideChatHandle {
  readonly id: string;
  readonly provider: EngineKind;
  readonly sessionId: string;
  readonly cwd: string;
  model?: string;
  effort?: string;
  /** Model or effort changed: respawn the fork (with replay) before the next message. */
  settingsChanged: boolean;
  readonly history: SideChatHistory;
  runner: SessionSideChatRunner | null;
  busy: boolean;
  closed: boolean;
  idleTimer?: NodeJS.Timeout;
}

declare global {
  // Route bundles duplicate module state; side chats must be process-wide.
  // eslint-disable-next-line no-var
  var __cortexSessionSideChats: Map<string, SideChatHandle> | undefined;
}

export const SIDE_CHATS: Map<string, SideChatHandle> = globalThis.__cortexSessionSideChats ??= new Map();

export function sideChatKey(provider: EngineKind, sessionId: string): string {
  return `${provider}:${sessionId}`;
}
