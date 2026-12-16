import type { McpUiRef } from './mcp-ui';
import type { ComputerUsePresentation } from './computer-use-presentation';
import { parseAskUserQuestions } from './ask-user-question';
import {
  isTerminalEvent,
  type PendingApprovalShape,
  type SessionStreamApprovalEvent,
  type SessionStreamAuthRequiredEvent,
  type SessionStreamDeltaEvent,
  type SessionStreamDoneEvent,
  type SessionStreamErrorEvent,
  type SessionStreamEvent,
  type SessionStreamGoalEvent,
  type SessionStreamStoppedEvent,
  type SessionStreamSteerErrorEvent,
  type SessionStreamThinkingEvent,
  type SessionStreamToolEvent,
  type SessionStreamToolResultEvent,
  type SessionStreamSubagentEvent,
  type SessionStreamSubagentActivityEvent,
  type SessionStreamTurnEvent,
} from './session-stream-events';

type PendingApproval = PendingApprovalShape;

/**
 * Pure chronological state machine over `SessionStreamEvent`. This is the
 * shared consumer the cortex-chat-hud plan calls for
 * (plans/cortex-chat-hud/03-target-architecture.md §1 "Shared stream type and
 * reducer"): both the direct-owner NDJSON stream inside `SessionsApp.tsx` and
 * a HUD observer replaying the live-turn broker must reach the same state
 * from the same event sequence.
 *
 * The reducer holds no side effects. Anything that touches the DOM, network,
 * toasts, or voice playback is returned as a `SessionStreamCommand` for the
 * caller's thin adapter (`components/useSessionStream.ts`) to execute.
 */

export type ChatRole = 'assistant';

export interface ChatToolUse {
  name: string;
  input?: unknown;
  id?: string;
  ui?: McpUiRef;
  computerUse?: ComputerUsePresentation;
}

export interface ChatTurnMessage {
  role: ChatRole;
  text: string;
  thinking?: string;
  toolUses: ChatToolUse[];
  subagentEvent?: { kind: 'spawned' | 'waiting' | 'completed' | 'failed'; agentId: string; text: string };
}

export type SessionStreamTerminalState =
  | { kind: 'active' }
  | { kind: 'done'; reply: string; sessionId?: string; slug?: string; model?: string }
  | { kind: 'stopped'; reason?: string }
  | { kind: 'error'; error: string; code?: string }
  | { kind: 'auth_required'; provider: string; code?: string; message?: string };

export interface SessionStreamGoalState {
  status: string;
  condition?: string;
  reason?: string;
  turns?: number;
  live?: unknown;
}

export interface SessionStreamState {
  /** Observer-only request boundary; never injected into provider history. */
  userMessage?: { text: string; timestamp: string };
  turnId: string | null;
  messages: ChatTurnMessage[];
  pendingApproval: PendingApproval | null;
  goal: SessionStreamGoalState | null;
  steeringState: 'idle' | 'pending';
  steeringError: string | null;
  terminal: SessionStreamTerminalState;
  /** Monotonic count of events applied; used for divergence/idempotency checks. */
  eventCount: number;
}

export function createInitialSessionStreamState(): SessionStreamState {
  return {
    turnId: null,
    messages: [],
    pendingApproval: null,
    goal: null,
    steeringState: 'idle',
    steeringError: null,
    terminal: { kind: 'active' },
    eventCount: 0,
  };
}

export type SessionStreamCommand =
  | { type: 'voice-delta'; text: string }
  | { type: 'voice-tool'; name: string; input?: unknown }
  | { type: 'voice-thinking' }
  | { type: 'voice-approval'; approval: PendingApproval }
  | { type: 'voice-done'; reply: string; model?: string };

export interface SessionStreamTransition {
  state: SessionStreamState;
  commands: SessionStreamCommand[];
}

function currentMessage(state: SessionStreamState): ChatTurnMessage | null {
  return state.messages.length ? state.messages[state.messages.length - 1] : null;
}

function withLastMessage(
  state: SessionStreamState,
  update: (msg: ChatTurnMessage) => ChatTurnMessage,
): SessionStreamState {
  if (!state.messages.length) {
    return { ...state, messages: [update({ role: 'assistant', text: '', toolUses: [] })] };
  }
  const messages = state.messages.slice();
  const last = messages.length - 1;
  messages[last] = update(messages[last]);
  return { ...state, messages };
}

/** Attach bounded result presentation to the tool call it came from, wherever in the turn
 * that call is. Returns the state unchanged when no call matches — a result
 * for an unknown id is not worth inventing a tool row for. */
function attachToolResult(
  state: SessionStreamState,
  toolUseId: string,
  result: { ui?: McpUiRef; computerUse?: ComputerUsePresentation },
): SessionStreamState {
  if (!toolUseId) return state;
  let changed = false;
  const messages = state.messages.map((msg) => {
    if (!msg.toolUses.some((tool) => tool.id === toolUseId)) return msg;
    changed = true;
    return {
      ...msg,
      toolUses: msg.toolUses.map((tool) => (tool.id === toolUseId ? { ...tool, ...result } : tool)),
    };
  });
  return changed ? { ...state, messages } : state;
}

function approvalFromEvent(event: SessionStreamApprovalEvent, url: string): PendingApproval {
  const questions = event.kind === 'question'
    ? parseAskUserQuestions({ questions: event.questions }) ?? undefined
    : undefined;
  return {
    id: String(event.id || ''),
    url,
    kind: event.kind === 'question' && questions ? 'question' : event.kind === 'file' ? 'file' : event.kind === 'tool' ? 'tool' : event.kind === 'plan' ? 'plan' : 'command',
    title: String(event.title || 'Approval requested'),
    command: typeof event.command === 'string' ? event.command : undefined,
    cwd: typeof event.cwd === 'string' ? event.cwd : undefined,
    reason: typeof event.reason === 'string' ? event.reason : undefined,
    body: typeof event.body === 'string' ? event.body : undefined,
    questions,
    availableDecisions: Array.isArray(event.availableDecisions)
      ? event.availableDecisions.filter((decision): decision is import('./engines/types').ApprovalUiDecision => (
        decision === 'allow' || decision === 'allow_always' || decision === 'approve_all' || decision === 'allow_session_injections'
        || decision === 'deny' || decision === 'reply_in_chat'
      ))
      : undefined,
  };
}

/**
 * Applies exactly one event to state. Never throws on an unrecognized
 * `type` — per docs/INTERFACES.md, unknown event types and additive fields
 * must be forward-compatible, so an event this reducer doesn't recognize is a
 * no-op rather than a crash.
 *
 * `approvalUrl` is the control-endpoint URL the resulting `PendingApproval`
 * should be routed against (mirrors the existing inline behavior in
 * `SessionsApp.tsx`, which stamps `sendUrl` onto the approval so Approve/Deny
 * knows where to POST).
 */
export function applySessionStreamEvent(
  state: SessionStreamState,
  event: SessionStreamEvent,
  approvalUrl: string,
): SessionStreamTransition {
  const commands: SessionStreamCommand[] = [];
  const base: SessionStreamState = { ...state, eventCount: state.eventCount + 1 };

  // The union includes a permissive `SessionStreamUnknownEvent` catch-all
  // (`type: string`) so genuinely unrecognized/forward-compatible events are
  // representable — but that same permissiveness defeats TypeScript's
  // discriminated-union narrowing on `event.type`, since the unknown member's
  // `type` is a plain `string` rather than a literal. Each known case casts
  // to its specific event type; the cast is safe because the runtime
  // discriminant already proved which shape this is.
  switch (event.type) {
    case 'turn': {
      const e = event as SessionStreamTurnEvent;
      return { state: { ...base, turnId: e.turnId }, commands };
    }

    case 'message':
      return {
        state: { ...base, messages: [...base.messages, { role: 'assistant', text: '', toolUses: [] }] },
        commands,
      };

    case 'delta': {
      const e = event as SessionStreamDeltaEvent;
      commands.push({ type: 'voice-delta', text: e.text });
      return {
        state: withLastMessage(base, (msg) => ({ ...msg, text: msg.text + e.text })),
        commands,
      };
    }

    case 'thinking': {
      const e = event as SessionStreamThinkingEvent;
      commands.push({ type: 'voice-thinking' });
      return {
        state: withLastMessage(base, (msg) => ({ ...msg, thinking: (msg.thinking ?? '') + e.text })),
        commands,
      };
    }

    case 'tool': {
      const e = event as SessionStreamToolEvent;
      commands.push({ type: 'voice-tool', name: e.name, input: e.input });
      return {
        state: withLastMessage(base, (msg) => ({
          ...msg,
          toolUses: [...msg.toolUses, { name: e.name, input: e.input, id: e.id, computerUse: e.computerUse }],
        })),
        commands,
      };
    }

    case 'tool_result': {
      const e = event as SessionStreamToolResultEvent;
      if (!e.ui && !e.computerUse) return { state: base, commands };
      // A result can land after the assistant has moved on to a new message,
      // so the matching call is searched for across the turn by id rather
      // than assumed to be on the last message.
      return { state: attachToolResult(base, e.toolUseId, { ui: e.ui, computerUse: e.computerUse }), commands };
    }

    case 'subagent': {
      const e = event as SessionStreamSubagentEvent;
      const kind = e.agent.status === 'completed' ? 'completed' : e.agent.status === 'failed' ? 'failed' : 'spawned';
      return { state: { ...base, messages: [...base.messages, { role: 'assistant', text: '', toolUses: [], subagentEvent: {
        kind, agentId: e.agent.id, text: `${e.agent.name} · ${kind === 'spawned' ? 'started' : kind}`,
      } }] }, commands };
    }

    case 'subagent_activity': {
      const e = event as SessionStreamSubagentActivityEvent;
      return { state: { ...base, messages: [...base.messages, { role: 'assistant', text: '', toolUses: [], subagentEvent: {
        kind: 'waiting', agentId: e.agentId, text: e.text || 'Sub-agent working…',
      } }] }, commands };
    }

    case 'progress':
      // Progress carries no durable transcript state; it is UI-only status.
      return { state: base, commands };

    case 'change_summary':
      // Workspace transcript owns presentation of durable change cards. HUD and
      // replay consumers accept the additive event without changing chat text.
      return { state: base, commands };

    case 'approval': {
      const e = event as SessionStreamApprovalEvent;
      const approval = approvalFromEvent(e, approvalUrl);
      commands.push({ type: 'voice-approval', approval });
      return { state: { ...base, pendingApproval: approval }, commands };
    }

    case 'goal': {
      const e = event as SessionStreamGoalEvent;
      return {
        state: {
          ...base,
          goal: { status: e.status, condition: e.condition, reason: e.reason, turns: e.turns, live: e.live },
        },
        commands,
      };
    }

    case 'steer_accepted':
      return { state: { ...base, steeringState: 'pending', steeringError: null }, commands };

    case 'steer_applied':
      return { state: { ...base, steeringState: 'idle', steeringError: null }, commands };

    case 'steer_error': {
      const e = event as SessionStreamSteerErrorEvent;
      return { state: { ...base, steeringState: 'idle', steeringError: e.error }, commands };
    }

    case 'done': {
      const e = event as SessionStreamDoneEvent;
      commands.push({ type: 'voice-done', reply: e.reply, model: e.model });
      return {
        state: {
          ...base,
          terminal: { kind: 'done', reply: e.reply, sessionId: e.sessionId, slug: e.slug, model: e.model },
        },
        commands,
      };
    }

    case 'stopped': {
      const e = event as SessionStreamStoppedEvent;
      return { state: { ...base, terminal: { kind: 'stopped', reason: e.reason } }, commands };
    }

    case 'auth_required': {
      const e = event as SessionStreamAuthRequiredEvent;
      return {
        state: {
          ...base,
          terminal: { kind: 'auth_required', provider: e.provider, code: e.code, message: e.message },
        },
        commands,
      };
    }

    case 'error': {
      const e = event as SessionStreamErrorEvent;
      return { state: { ...base, terminal: { kind: 'error', error: e.error, code: e.code } }, commands };
    }

    default:
      // Unknown/forward-compatible discriminant: count the event, change nothing else.
      return { state: base, commands };
  }
}

export function isSessionStreamTerminal(state: SessionStreamState): boolean {
  return state.terminal.kind !== 'active';
}

export function assertNoUnhandledTerminalDrift(
  before: SessionStreamState,
  after: SessionStreamTransition,
  event: SessionStreamEvent,
): void {
  // A disconnected/aborted response must never be reinterpreted by the
  // reducer as an explicit `stopped` event — that distinction belongs to the
  // caller (readNdjson resolving without a terminal event vs. the server
  // explicitly emitting one). This helper exists so tests can assert the
  // reducer itself never manufactures a terminal state that wasn't present
  // in the event stream.
  if (before.terminal.kind === 'active' && after.state.terminal.kind !== 'active' && !isTerminalEvent(event) && event.type !== 'stopped') {
    throw new Error(`Reducer produced terminal state ${after.state.terminal.kind} from non-terminal event ${event.type}`);
  }
}
