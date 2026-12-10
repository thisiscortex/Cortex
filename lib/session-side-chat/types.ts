import type { EngineKind } from '@/lib/engines/types';

/**
 * A session side chat is an ephemeral, read-only fork of a local session. It
 * answers questions next to the main chat and never writes to the provider's
 * history, the sidebar or the main transcript. All state is in memory.
 */

export type SessionSideChatEvent =
  | { readonly type: 'ready'; readonly sideChatId: string }
  /** Streamed assistant text for the current turn. */
  | { readonly type: 'delta'; readonly text: string }
  /** The complete assistant text of the turn, replacing the streamed deltas. */
  | { readonly type: 'assistant'; readonly text: string }
  /** A read-only tool the fork ran, summarised for a chip ("Read SessionsApp.tsx"). */
  | { readonly type: 'tool_use'; readonly tool: string; readonly detail: string }
  | { readonly type: 'turn_end'; readonly interrupted?: boolean; readonly error?: string }
  | { readonly type: 'error'; readonly message: string; readonly code?: SessionSideChatErrorCode }
  | { readonly type: 'closed'; readonly reason: SessionSideChatCloseReason };

export type SessionSideChatCloseReason = 'stopped' | 'replaced' | 'idle' | 'parent_deleted' | 'guard_breach' | 'shutdown';

export type SessionSideChatErrorCode =
  | 'unsupported'
  | 'invalid'
  | 'no_history'
  | 'not_running'
  | 'busy'
  | 'too_long'
  /** The provider needs sign-in or setup (Claude login, Meta key). */
  | 'setup_required'
  | 'failed';

export interface SessionSideChatStartInput {
  readonly provider: EngineKind;
  readonly slug: string;
  readonly sessionId: string;
  /** The parent's selected model and effort; the fork follows them. */
  readonly model?: string;
  readonly effort?: string;
}

export interface SessionSideChatTarget {
  readonly provider: EngineKind;
  readonly sessionId: string;
  readonly sideChatId: string;
}

/**
 * One provider fork. A runner handles one turn at a time; the service owns
 * history, replay and the one-per-session rule.
 */
export interface SessionSideChatRunner {
  /** Runs one user message to its end. Resolves on turn end, never rejects. */
  sendTurn(text: string, emit: (event: SessionSideChatEvent) => void): Promise<SessionSideChatTurnOutcome>;
  interrupt(): Promise<void>;
  close(): void;
  isAlive(): boolean;
}

export interface SessionSideChatTurnOutcome {
  readonly text: string;
  readonly interrupted: boolean;
  readonly error?: string;
  /** The fork can no longer be trusted (poisoned history, crash); respawn with replay. */
  readonly respawn?: boolean;
  /** A non-whitelisted tool produced a result; the side chat must stop. */
  readonly guardBreach?: boolean;
}

export interface SessionSideChatRunnerInput {
  readonly provider: EngineKind;
  readonly sessionId: string;
  readonly cwd: string;
  readonly model?: string;
  readonly effort?: string;
  /** Earlier side chat messages to replay into a respawned fork. */
  readonly replay?: string;
}

export type SessionSideChatRunnerFactory = (input: SessionSideChatRunnerInput) => Promise<SessionSideChatRunner>;
