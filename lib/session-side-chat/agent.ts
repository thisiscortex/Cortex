import { randomUUID } from 'node:crypto';
import { normalizeEngineKind } from '@/lib/engines';
import type { EngineKind } from '@/lib/engines/types';
import { SESSION_SIDE_CHAT } from './capabilities';
import {
  publishSideChatFeed,
  sideChatActiveTarget,
  sideChatShownInWindow,
  type SideChatActiveTarget,
} from './feed';
import {
  currentSideChat,
  interruptSideChat,
  sendSideChatMessage,
  SessionSideChatError,
  SIDE_CHAT_MESSAGE_MAX_CHARS,
  startSideChat,
  stopSideChat,
  type SessionSideChatDeps,
} from './service';
import type { SessionSideChatEvent } from './types';

/**
 * Side chat actions for agents (the Cortex MCP `side_chat_*` tools, which is how
 * Jarvis voice controls the side chat). Every action targets the session shown
 * in the Cortex workspace unless the caller names one, reuses the panel's fork
 * when there is one, and mirrors itself into the panel through the feed.
 */

export const SIDE_CHAT_AGENT_TOOLS = ['side_chat_status', 'side_chat_open', 'side_chat_ask', 'side_chat_interrupt', 'side_chat_stop'] as const;
export type SideChatAgentTool = typeof SIDE_CHAT_AGENT_TOOLS[number];

export const SIDE_CHAT_ASK_WAIT_MS = { default: 30_000, max: 40_000 } as const;
const ANSWER_MAX_CHARS = 24_000;
const PREFILL_MAX_CHARS = 4_000;
const SLUG = /^[^\0]{1,512}$/;
const SESSION_ID = /^[A-Za-z0-9_.:-]{1,200}$/;

const FIELDS: Record<SideChatAgentTool, readonly string[]> = {
  side_chat_status: ['provider', 'slug', 'conversationId'],
  side_chat_open: ['provider', 'slug', 'conversationId', 'prefill'],
  side_chat_ask: ['provider', 'slug', 'conversationId', 'question', 'openPanel', 'waitMs'],
  side_chat_interrupt: ['provider', 'slug', 'conversationId'],
  side_chat_stop: ['provider', 'slug', 'conversationId'],
};

export class SideChatAgentError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

type Args = Record<string, unknown>;

/** The last agent exchange per session, so a reply that outlives `waitMs` can be read later. */
interface AgentExchange {
  turnId: string;
  sideChatId: string;
  question: string;
  answer: string;
  tools: string[];
  state: 'running' | 'completed' | 'interrupted' | 'failed';
  error?: string;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexSessionSideChatAgentExchanges: Map<string, AgentExchange> | undefined;
}

const EXCHANGES: Map<string, AgentExchange> = globalThis.__cortexSessionSideChatAgentExchanges ??= new Map();
const exchangeKey = (provider: EngineKind, sessionId: string) => `${provider}:${sessionId}`;

export function validateSideChatAgentTool(body: unknown): { tool: SideChatAgentTool; args: Args } {
  const value = body as { tool?: unknown; arguments?: unknown } | null;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => key !== 'tool' && key !== 'arguments')
    || typeof value.tool !== 'string' || !(SIDE_CHAT_AGENT_TOOLS as readonly string[]).includes(value.tool)
    || !value.arguments || typeof value.arguments !== 'object' || Array.isArray(value.arguments)) {
    throw new SideChatAgentError('invalid_arguments', 'A known side chat tool and arguments object are required.');
  }
  const tool = value.tool as SideChatAgentTool;
  const args = value.arguments as Args;
  if (Object.keys(args).some((key) => !FIELDS[tool].includes(key))) throw new SideChatAgentError('invalid_arguments', 'Unexpected argument.');
  if (args.question !== undefined && (typeof args.question !== 'string' || !args.question.trim())) {
    throw new SideChatAgentError('invalid_arguments', 'question must be non-empty text.');
  }
  if (typeof args.question === 'string' && args.question.length > SIDE_CHAT_MESSAGE_MAX_CHARS) {
    throw new SideChatAgentError('invalid_arguments', `question is limited to ${SIDE_CHAT_MESSAGE_MAX_CHARS} characters.`);
  }
  if (tool === 'side_chat_ask' && args.question === undefined) throw new SideChatAgentError('invalid_arguments', 'question is required.');
  if (args.prefill !== undefined && (typeof args.prefill !== 'string' || args.prefill.length > PREFILL_MAX_CHARS)) {
    throw new SideChatAgentError('invalid_arguments', `prefill must be text of at most ${PREFILL_MAX_CHARS} characters.`);
  }
  if (args.openPanel !== undefined && typeof args.openPanel !== 'boolean') throw new SideChatAgentError('invalid_arguments', 'openPanel must be a boolean.');
  if (args.waitMs !== undefined && (!Number.isSafeInteger(args.waitMs) || Number(args.waitMs) < 0 || Number(args.waitMs) > SIDE_CHAT_ASK_WAIT_MS.max)) {
    throw new SideChatAgentError('invalid_arguments', `waitMs must be an integer from 0 to ${SIDE_CHAT_ASK_WAIT_MS.max}.`);
  }
  return { tool, args };
}

export async function runSideChatAgentTool(tool: SideChatAgentTool, args: Args, deps: SessionSideChatDeps = {}): Promise<Record<string, unknown>> {
  const target = resolveTarget(args);
  switch (tool) {
    case 'side_chat_status': return status(target);
    case 'side_chat_open': return open(target, typeof args.prefill === 'string' ? args.prefill : undefined);
    case 'side_chat_ask': return ask(target, String(args.question).trim(), args.openPanel !== false, Number(args.waitMs ?? SIDE_CHAT_ASK_WAIT_MS.default), deps);
    case 'side_chat_interrupt': return interrupt(target);
    case 'side_chat_stop': return stop(target);
  }
}

/** An explicit provider/slug/conversationId, or the session the workspace shows. */
function resolveTarget(args: Args): SideChatActiveTarget {
  const named = ['provider', 'slug', 'conversationId'].filter((key) => args[key] !== undefined);
  if (named.length > 0 && named.length < 3) {
    throw new SideChatAgentError('invalid_arguments', 'Pass provider, slug and conversationId together, or none of them to use the session shown in Cortex.');
  }
  const active = sideChatActiveTarget();
  if (named.length === 0) {
    if (!active) throw new SideChatAgentError('no_active_session', 'No local session is open in the Cortex workspace. Open one, or name provider, slug and conversationId.', 409);
    return active;
  }
  const provider = normalizeEngineKind(String(args.provider));
  const slug = String(args.slug);
  const sessionId = String(args.conversationId);
  if (!provider || !SLUG.test(slug) || !SESSION_ID.test(sessionId)) throw new SideChatAgentError('invalid_arguments', 'Invalid session target.');
  // Follow the composer's model/effort only for the session it belongs to.
  const same = active && active.provider === provider && active.sessionId === sessionId;
  return { provider, slug, sessionId, ...(same ? { model: active.model, effort: active.effort } : {}) };
}

function requireSupported(target: SideChatActiveTarget): void {
  if (!SESSION_SIDE_CHAT[target.provider]) {
    throw new SideChatAgentError('unsupported', 'Side chats are available only for Claude, Codex and Meta sessions.');
  }
}

function targetView(target: SideChatActiveTarget) {
  return { provider: target.provider, slug: target.slug, conversationId: target.sessionId };
}

/** Whether a Cortex window will show the panel for this target. */
function panelState(target: SideChatActiveTarget): 'shown' | 'not_shown' {
  return sideChatShownInWindow(target.provider, target.sessionId) ? 'shown' : 'not_shown';
}

function status(target: SideChatActiveTarget): Record<string, unknown> {
  const supported = !!SESSION_SIDE_CHAT[target.provider];
  const current = supported ? currentSideChat(target.provider, target.sessionId) : null;
  const last = EXCHANGES.get(exchangeKey(target.provider, target.sessionId));
  return {
    target: targetView(target),
    supported,
    running: !!current,
    busy: !!current?.busy,
    ...(last && current?.sideChatId === last.sideChatId ? { lastExchange: exchangeView(last) } : {}),
  };
}

function open(target: SideChatActiveTarget, prefill?: string): Record<string, unknown> {
  requireSupported(target);
  const current = currentSideChat(target.provider, target.sessionId);
  publishSideChatFeed({
    kind: 'open', provider: target.provider, sessionId: target.sessionId,
    ...(current ? { sideChatId: current.sideChatId } : {}), ...(prefill ? { prefill } : {}),
  });
  return { target: targetView(target), panel: panelState(target) };
}

async function ask(target: SideChatActiveTarget, question: string, openPanel: boolean, waitMs: number, deps: SessionSideChatDeps): Promise<Record<string, unknown>> {
  requireSupported(target);
  const { provider, sessionId } = target;
  let current = currentSideChat(provider, sessionId);
  if (current?.busy) throw new SideChatAgentError('busy', 'The side chat is still answering. Wait for it, or interrupt it first.', 409);
  if (!current) {
    const started = await startSideChat({ provider, slug: target.slug, sessionId, model: target.model, effort: target.effort }, deps)
      .catch((error) => { throw asAgentError(error); });
    current = { sideChatId: started.sideChatId, busy: false };
    publishSideChatFeed({ kind: 'started', provider, sessionId, sideChatId: started.sideChatId });
  }
  // Open after the fork exists so the panel adopts it rather than starting its own.
  if (openPanel) publishSideChatFeed({ kind: 'open', provider, sessionId, sideChatId: current.sideChatId });

  const exchange: AgentExchange = { turnId: randomUUID(), sideChatId: current.sideChatId, question, answer: '', tools: [], state: 'running' };
  EXCHANGES.set(exchangeKey(provider, sessionId), exchange);
  publishSideChatFeed({ kind: 'user', provider, sessionId, turnId: exchange.turnId, text: question });
  const emit = (event: SessionSideChatEvent) => {
    recordEvent(exchange, event);
    publishSideChatFeed({ kind: 'event', provider, sessionId, turnId: exchange.turnId, event });
  };
  const turn = sendSideChatMessage({ provider, sessionId, sideChatId: current.sideChatId, text: question }, emit, deps)
    .catch((error) => {
      const failure = asAgentError(error);
      emit({ type: 'error', message: failure.message });
      emit({ type: 'turn_end', error: failure.message });
    });

  let timer: NodeJS.Timeout | undefined;
  const settled = await Promise.race([
    turn.then(() => true),
    new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), waitMs); }),
  ]);
  if (timer) clearTimeout(timer);
  if (!settled && exchange.state === 'running') {
    return { target: targetView(target), sideChatId: exchange.sideChatId, panel: openPanel ? panelState(target) : 'not_requested', ...exchangeView(exchange),
      note: 'The side chat is still answering. Call side_chat_status later to read the answer.' };
  }
  return { target: targetView(target), sideChatId: exchange.sideChatId, panel: openPanel ? panelState(target) : 'not_requested', ...exchangeView(exchange) };
}

async function interrupt(target: SideChatActiveTarget): Promise<Record<string, unknown>> {
  requireSupported(target);
  const current = currentSideChat(target.provider, target.sessionId);
  if (!current?.busy) return { target: targetView(target), interrupted: false, reason: current ? 'idle' : 'not_running' };
  await interruptSideChat({ provider: target.provider, sessionId: target.sessionId, sideChatId: current.sideChatId });
  return { target: targetView(target), interrupted: true };
}

function stop(target: SideChatActiveTarget): Record<string, unknown> {
  requireSupported(target);
  const current = currentSideChat(target.provider, target.sessionId);
  if (current) stopSideChat({ provider: target.provider, sessionId: target.sessionId, sideChatId: current.sideChatId });
  EXCHANGES.delete(exchangeKey(target.provider, target.sessionId));
  publishSideChatFeed({ kind: 'stopped', provider: target.provider, sessionId: target.sessionId });
  return { target: targetView(target), stopped: !!current };
}

function recordEvent(exchange: AgentExchange, event: SessionSideChatEvent): void {
  switch (event.type) {
    case 'delta': exchange.answer += event.text; break;
    case 'assistant': exchange.answer = event.text; break;
    case 'tool_use': if (exchange.tools.length < 50) exchange.tools.push(event.detail ? `${event.tool} ${event.detail}` : event.tool); break;
    case 'error': exchange.error = event.message; break;
    case 'turn_end':
      exchange.state = event.error ? 'failed' : event.interrupted ? 'interrupted' : 'completed';
      if (event.error) exchange.error = event.error;
      break;
    case 'closed':
      if (exchange.state === 'running') exchange.state = 'failed';
      exchange.error ??= `The side chat ended (${event.reason}).`;
      break;
    default: break;
  }
}

function exchangeView(exchange: AgentExchange) {
  const answer = exchange.answer.length > ANSWER_MAX_CHARS ? `${exchange.answer.slice(0, ANSWER_MAX_CHARS - 1)}…` : exchange.answer;
  return {
    state: exchange.state,
    question: exchange.question,
    answer,
    ...(exchange.tools.length ? { tools: exchange.tools } : {}),
    ...(exchange.error ? { error: exchange.error } : {}),
  };
}

function asAgentError(error: unknown): SideChatAgentError {
  if (error instanceof SideChatAgentError) return error;
  if (error instanceof SessionSideChatError) return new SideChatAgentError(error.code, error.message, error.status);
  return new SideChatAgentError('failed', error instanceof Error ? error.message : 'The side chat request failed.', 502);
}
