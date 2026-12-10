import type { McpUiRef } from './mcp-ui';
import type { ComputerUsePresentation } from './computer-use-presentation';

import type { ApprovalUiDecision, EngineKind } from './engines/types';
import type { SteeringDisposition } from './turn-control-registry';
import type { AskQuestion, MessageChangeSummary, SubagentRef } from './types';

/**
 * Provider-neutral NDJSON event union for the local session streaming
 * protocol documented in docs/INTERFACES.md ("Local session streaming
 * protocol"). This is the total set of discriminants observed on
 * `POST /api/session/new` and `POST /api/session/[slug]/[sessionId]` as of
 * the cortex-chat-hud plan's Stage 0 inventory
 * (plans/cortex-chat-hud/04-implementation-sequence.md).
 *
 * Both the direct-owner NDJSON stream and the live-turn broker's replayed
 * envelopes carry this same event shape, so a single reducer
 * (session-stream-reducer.ts) can consume either source.
 */

export interface SessionStreamTurnEvent {
  type: 'turn';
  turnId: string;
}

export interface SessionStreamMessageEvent {
  type: 'message';
}

export interface SessionStreamDeltaEvent {
  type: 'delta';
  text: string;
}

export interface SessionStreamThinkingEvent {
  type: 'thinking';
  text: string;
  /** Chunks with the same id in one message belong to one reasoning block. */
  blockId?: string;
}

export interface SessionStreamToolEvent {
  type: 'tool';
  name: string;
  input?: unknown;
  /** Provider tool-use id, so a later `tool_result` can find this call. */
  id?: string;
  computerUse?: ComputerUsePresentation;
}

/**
 * A tool call finished and returned something the renderer can show. Only
 * emitted when there is such a thing — an MCP-UI resource or bounded Computer
 * Use presentation reference. Tool output at large is deliberately not
 * streamed into chat state: it is unbounded, and the transcript already holds it.
 */
export interface SessionStreamToolResultEvent {
  type: 'tool_result';
  /** Matches the `id` of the `tool` event this result belongs to. */
  toolUseId: string;
  ui?: McpUiRef;
  computerUse?: ComputerUsePresentation;
}

export interface SessionStreamSubagentEvent {
  type: 'subagent';
  agent: SubagentRef;
}

export interface SessionStreamSubagentActivityEvent {
  type: 'subagent_activity';
  agentId: string;
  tool?: string;
  text?: string;
}

export interface SessionStreamProgressEvent {
  type: 'progress';
  message?: string;
  [key: string]: unknown;
}

/**
 * Shape of a pending approval derived from an `approval` event, shared with
 * the renderer's own `PendingApproval` (components/SessionsApp.tsx) so the
 * reducer and the existing inline handling agree on the normalized form.
 */
export interface PendingApprovalShape {
  id: string;
  url: string;
  kind: 'command' | 'file' | 'tool' | 'plan' | 'question';
  title: string;
  command?: string;
  cwd?: string;
  reason?: string;
  body?: string;
  questions?: AskQuestion[];
  availableDecisions?: ApprovalUiDecision[];
}

export interface SessionStreamApprovalEvent {
  type: 'approval';
  id: string;
  kind: string;
  title: string;
  command?: string;
  cwd?: string;
  reason?: string;
  body?: unknown;
  questions?: AskQuestion[];
  availableDecisions?: string[];
}

export type GoalStatus = 'started' | 'continuing' | 'satisfied' | 'paused' | 'cleared' | 'failed' | string;

export interface SessionStreamGoalEvent {
  type: 'goal';
  status: GoalStatus;
  condition?: string;
  reason?: string;
  turns?: number;
  live?: unknown;
}

export interface SessionStreamSteerAcceptedEvent {
  type: 'steer_accepted';
  clientMessageId: string;
  disposition: SteeringDisposition;
}

export interface SessionStreamSteerAppliedEvent {
  type: 'steer_applied';
  clientMessageId: string;
  disposition: SteeringDisposition;
}

export interface SessionStreamSteerErrorEvent {
  type: 'steer_error';
  clientMessageId: string;
  code: string;
  error: string;
}

/** Durable Git changes finalized for this request-level turn. */
export interface SessionStreamChangeSummaryEvent {
  type: 'change_summary';
  changeSummary: MessageChangeSummary;
}

export interface SessionStreamDoneEvent {
  type: 'done';
  reply: string;
  sessionId?: string;
  slug?: string;
  model?: string;
}

export interface SessionStreamStoppedEvent {
  type: 'stopped';
  reason?: string;
}

export interface SessionStreamAuthRequiredEvent {
  type: 'auth_required';
  provider: EngineKind;
  code?: string;
  message?: string;
  [key: string]: unknown;
}

export interface SessionStreamErrorEvent {
  type: 'error';
  error: string;
  code?: string;
  diagnosticContext?: import('@/lib/self-debug/features').FeatureRecord;
}

/**
 * Any discriminant not in the fixed list above. `docs/INTERFACES.md` requires
 * clients to "treat unknown event types and additive fields as
 * forward-compatible" — the reducer must be total over this catch-all rather
 * than throwing, so a new engine-specific event never breaks the HUD or the
 * workspace renderer.
 */
export interface SessionStreamUnknownEvent {
  type: string;
  [key: string]: unknown;
}

export type SessionStreamEvent =
  | SessionStreamTurnEvent
  | SessionStreamMessageEvent
  | SessionStreamDeltaEvent
  | SessionStreamThinkingEvent
  | SessionStreamToolEvent
  | SessionStreamToolResultEvent
  | SessionStreamSubagentEvent
  | SessionStreamSubagentActivityEvent
  | SessionStreamProgressEvent
  | SessionStreamApprovalEvent
  | SessionStreamGoalEvent
  | SessionStreamSteerAcceptedEvent
  | SessionStreamSteerAppliedEvent
  | SessionStreamSteerErrorEvent
  | SessionStreamChangeSummaryEvent
  | SessionStreamDoneEvent
  | SessionStreamStoppedEvent
  | SessionStreamAuthRequiredEvent
  | SessionStreamErrorEvent
  | SessionStreamUnknownEvent;

export const SESSION_STREAM_KNOWN_TYPES = [
  'turn',
  'message',
  'delta',
  'thinking',
  'tool',
  'subagent',
  'subagent_activity',
  'progress',
  'approval',
  'goal',
  'steer_accepted',
  'steer_applied',
  'steer_error',
  'change_summary',
  'done',
  'stopped',
  'auth_required',
  'error',
] as const;

export type SessionStreamKnownType = (typeof SESSION_STREAM_KNOWN_TYPES)[number];

/**
 * Events that anchor chronology and must never be evicted from the live-turn
 * broker's bounded buffer (plans/cortex-chat-hud/03-target-architecture.md
 * "Structural spine"). Kept here, next to the event union, so the broker and
 * the reducer cannot drift on which types count as spine vs. body.
 */
export const SESSION_STREAM_SPINE_TYPES: ReadonlySet<string> = new Set<SessionStreamKnownType>([
  'turn',
  'message',
  'tool',
  'approval',
  'steer_applied',
  'goal',
  'change_summary',
  'auth_required',
  'stopped',
  'error',
  'done',
]);

export function isSpineEvent(event: SessionStreamEvent): boolean {
  return ['turn_finished', 'user_message', 'approval_resolved'].includes(event.type) || SESSION_STREAM_SPINE_TYPES.has(event.type);
}

export function isTerminalEvent(
  event: SessionStreamEvent,
): event is SessionStreamDoneEvent | SessionStreamStoppedEvent | SessionStreamErrorEvent {
  return event.type === 'done' || event.type === 'stopped' || event.type === 'error';
}
