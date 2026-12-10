import type { Engine, EngineGoal, EngineKind, RunTurnResult } from './engines/types';
import { evaluateGoalCondition } from './goal-evaluator';
import { recordChatTurn } from './knowledge-graph';
import { recordTurnMemory } from './memory';
import { publishTurnCompleted } from './appstore/events-dispatcher';
import { slugToCwd } from './sessions';
import {
  clearGoal,
  getGoal,
  parseGoalCommand,
  recordTurnEvaluation,
  setGoal,
  updateGoal,
} from './goals';
import { normalizeTurnModel } from './turn-model';

// Hard safety cap on auto-continuation turns per invocation. The documented
// /goal feature has no built-in limit (a condition can add its own "stop after
// N turns" clause), but every turn here is a real, billable CLI call, so a
// broken or unsatisfiable condition can't be allowed to loop forever.
const MAX_AUTO_TURNS = 30;

type UiGoalStatus = 'active' | 'paused' | 'achieved' | 'cleared';

interface GoalView {
  status: UiGoalStatus;
  condition: string;
  slug: string;
  turns?: number;
  lastReason?: string;
  transcriptExcerpt: string[];
  native: boolean;
}

export interface TurnRunner {
  (prompt: string): Promise<RunTurnResult>;
}

interface GoalAwareTurnParams {
  providerKind: EngineKind;
  // Raw text the user typed, used only to detect a /goal command.
  message: string;
  // The prompt to actually send for a plain message or a `/goal <condition>`
  // turn (already wrapped with attachments/browser memory by the caller).
  initialPrompt: string;
  // Existing session id, if any. Undefined for a brand-new session's first
  // message, where /goal's status/clear/pause/resume subcommands don't apply.
  sessionIdHint?: string;
  engine?: Engine;
  runTurn: TurnRunner;
  send: (obj: unknown) => void;
}

// Runs one turn (or, for a /goal meta-command, none) and then drives the
// evaluate-and-auto-continue loop for as long as an active goal says to keep
// going. This is the single entry point both session API routes call.
function publishCompletedTurn(slug: string): void {
  const cwd = slugToCwd(slug);
  if (!cwd) return;
  void publishTurnCompleted(cwd).catch(() => {});
}

export async function handleGoalAwareTurn(params: GoalAwareTurnParams): Promise<void> {
  const { providerKind, message, initialPrompt, sessionIdHint, engine, runTurn, send } = params;
  const command = parseGoalCommand(message);

  if (providerKind === 'claude' && command) {
    await handleClaudeNativeGoalTurn(command, sessionIdHint, runTurn, initialPrompt, send);
    return;
  }

  if (command && command.kind !== 'set') {
    await handleGoalMetaCommand(providerKind, command.kind, sessionIdHint, engine, runTurn, send);
    return;
  }

  const result = await runTurn(initialPrompt);
  sendTurnDone(send, result);
  recordChatTurn({
    providerKind, slug: result.slug, sessionId: result.sessionId, label: result.slug, mtime: Date.now(),
  }).catch(() => {});
  // Same hook point, different consumer: the graph indexes what was discussed,
  // long-term memory records what was decided. Debounced internally, so this
  // is not one extraction per turn.
  recordTurnMemory({
    providerKind, slug: result.slug, sessionId: result.sessionId, mtime: Date.now(),
  });

  if (command?.kind === 'set') {
    await setGoalForSession(providerKind, result.sessionId, result.slug, command.condition, engine);
    send({ type: 'goal', status: 'active', condition: command.condition, reason: 'Goal set' });
  }

  const goal = await getGoalForSession(providerKind, result.sessionId, engine);
  if (goal?.status === 'active') {
    await evaluateAndAdvance(providerKind, result.sessionId, result, engine, runTurn, send, 0);
  }
}

async function handleClaudeNativeGoalTurn(
  command: NonNullable<ReturnType<typeof parseGoalCommand>>,
  sessionIdHint: string | undefined,
  runTurn: TurnRunner,
  prompt: string,
  send: (obj: unknown) => void,
): Promise<void> {
  if (command.kind === 'set') {
    if (sessionIdHint) setGoal('claude', sessionIdHint, '', command.condition);
    send({ type: 'goal', status: 'active', condition: command.condition, reason: 'Goal set', live: true });
  } else if (command.kind === 'resume') {
    const existing = sessionIdHint ? getGoal('claude', sessionIdHint) : null;
    if (existing?.condition) {
      updateGoal('claude', sessionIdHint!, { status: 'active' });
      send({ type: 'goal', status: 'active', condition: existing.condition, reason: 'Resumed', live: true });
    }
  }

  const result = await runTurn(prompt);
  sendTurnDone(send, result);

  if (command.kind === 'set') {
    setGoal('claude', result.sessionId, result.slug, command.condition);
    updateGoal('claude', result.sessionId, { status: 'achieved', achievedAt: new Date().toISOString(), lastReason: 'Claude Code reported the goal completed.' });
    send({ type: 'goal', status: 'achieved', condition: command.condition, reason: 'Claude Code reported the goal completed.', live: true });
    return;
  }

  if (command.kind === 'clear') {
    clearGoal('claude', result.sessionId);
    send({ type: 'goal', status: 'cleared' });
    return;
  }

  if (command.kind === 'pause') {
    const existing = getGoal('claude', result.sessionId);
    if (existing) {
      updateGoal('claude', result.sessionId, { status: 'paused' });
      send({ type: 'goal', status: 'paused', condition: existing.condition, reason: 'Paused', live: true });
    }
    return;
  }

  if (command.kind === 'resume') {
    const existing = getGoal('claude', result.sessionId);
    if (existing) {
      updateGoal('claude', result.sessionId, { status: 'achieved', achievedAt: new Date().toISOString(), lastReason: 'Claude Code reported the goal completed.' });
      send({ type: 'goal', status: 'achieved', condition: existing.condition, reason: 'Claude Code reported the goal completed.', live: true });
    }
    return;
  }

  const existing = getGoal('claude', result.sessionId);
  if (existing && existing.status !== 'cleared') {
    send({ type: 'goal', status: existing.status, condition: existing.condition, reason: existing.lastReason, turns: existing.turns });
  }
}

async function handleGoalMetaCommand(
  providerKind: EngineKind,
  kind: 'status' | 'clear' | 'pause' | 'resume',
  sessionIdHint: string | undefined,
  engine: Engine | undefined,
  runTurn: TurnRunner,
  send: (obj: unknown) => void,
): Promise<void> {
  if (!sessionIdHint) {
    // No session exists yet (this is the very first message of a brand-new
    // session), so there is nothing for status/clear/pause/resume to act on.
    // Report this as an error rather than a fake `done` — a `done` with an
    // empty sessionId/slug would look like a successful session creation to
    // the caller, which then tries to open a malformed `/api/session//` URL.
    send({ type: 'error', error: `/goal ${kind} needs an existing session — send a first message to start one.` });
    return;
  }

  const goal = await getGoalForSession(providerKind, sessionIdHint, engine);
  const slug = goal?.slug || '';

  if (kind === 'status') {
    replyDirect(send, formatGoalStatusView(goal), sessionIdHint, slug);
    if (goal) sendGoalEvent(send, goal);
    return;
  }

  if (kind === 'clear') {
    const wasActive = !!goal && (goal.status === 'active' || goal.status === 'paused');
    if (wasActive) await clearGoalForSession(providerKind, sessionIdHint, engine);
    replyDirect(send, wasActive ? `Goal cleared: "${goal!.condition}"` : 'No active goal to clear.', sessionIdHint, slug);
    if (wasActive) send({ type: 'goal', status: 'cleared' });
    return;
  }

  if (kind === 'pause') {
    const wasActive = goal?.status === 'active';
    if (wasActive) await updateGoalStatusForSession(providerKind, sessionIdHint, 'paused', engine);
    replyDirect(send, wasActive ? 'Goal paused.' : 'No active goal to pause.', sessionIdHint, slug);
    if (wasActive) send({ type: 'goal', status: 'paused', condition: goal!.condition });
    return;
  }

  // resume
  if (goal?.status !== 'paused') {
    replyDirect(send, 'No paused goal to resume.', sessionIdHint, slug);
    return;
  }
  await updateGoalStatusForSession(providerKind, sessionIdHint, 'active', engine);
  send({ type: 'goal', status: 'active', condition: goal.condition, reason: 'Resumed' });
  const seedResult = await runTurn(goal.lastReason || goal.condition);
  sendTurnDone(send, seedResult);
  await evaluateAndAdvance(providerKind, sessionIdHint, seedResult, engine, runTurn, send, 0);
}

// Sends a synthetic assistant reply with no CLI turn involved, for /goal
// subcommands that only read or mutate local state.
function replyDirect(send: (obj: unknown) => void, text: string, sessionId: string, slug: string): void {
  send({ type: 'message' });
  send({ type: 'delta', text });
  send({ type: 'done', reply: text, sessionId, slug });
}

// Only real provider invocations flow through this helper. Route-local goal
// status/pause/clear replies use replyDirect above and intentionally carry no
// model because no provider model produced them.
function sendTurnDone(send: (obj: unknown) => void, result: RunTurnResult): void {
  send(turnDoneEvent(result));
  publishCompletedTurn(result.slug);
}

export function turnDoneEvent(result: RunTurnResult) {
  const model = normalizeTurnModel(result.model);
  return {
    type: 'done',
    reply: result.reply,
    sessionId: result.sessionId,
    slug: result.slug,
    ...(model ? { model } : {}),
  };
}

async function evaluateAndAdvance(
  providerKind: EngineKind,
  sessionId: string,
  result: { reply: string },
  engine: Engine | undefined,
  runTurn: TurnRunner,
  send: (obj: unknown) => void,
  turnsSoFar: number,
): Promise<void> {
  if (turnsSoFar >= MAX_AUTO_TURNS) {
    await updateGoalStatusForSession(providerKind, sessionId, 'paused', engine);
    send({
      type: 'goal',
      status: 'paused',
      reason: `Paused after ${MAX_AUTO_TURNS} turns without the evaluator confirming completion. Run /goal resume to continue, or /goal clear to stop.`,
      live: true,
    });
    return;
  }

  const goal = await getGoalForSession(providerKind, sessionId, engine);
  if (!goal || goal.status !== 'active') return;

  // `live: true` marks events from the running loop itself (as opposed to the
  // one-off "goal set"/clear/pause/resume confirmations above), which the
  // client surfaces as a visible status indicator — this is what lets a user
  // see the evaluator is checking progress instead of the app looking stuck
  // during the gap between one turn ending and the next one starting.
  send({ type: 'goal', status: 'checking', condition: goal.condition, live: true });

  const evaluation = await evaluateGoalCondition({
    providerKind,
    condition: goal.condition,
    transcriptExcerpt: goal.transcriptExcerpt,
    latestReply: result.reply,
  });
  const updated = goal.native
    ? null
    : recordTurnEvaluation(providerKind, sessionId, result.reply, evaluation);
  if (evaluation.met) await updateGoalStatusForSession(providerKind, sessionId, 'complete', engine);
  send({
    type: 'goal',
    status: evaluation.met ? 'achieved' : 'active',
    condition: goal.condition,
    reason: evaluation.reason,
    turns: updated?.turns ?? turnsSoFar + 1,
    live: true,
  });
  if (evaluation.met) return;

  const nextPrompt = `Goal not yet met — ${evaluation.reason}\n\nKeep working until: ${goal.condition}`;
  const nextResult = await runTurn(nextPrompt);
  sendTurnDone(send, nextResult);
  recordChatTurn({
    providerKind, slug: nextResult.slug, sessionId: nextResult.sessionId, label: nextResult.slug, mtime: Date.now(),
  }).catch(() => {});
  recordTurnMemory({
    providerKind, slug: nextResult.slug, sessionId: nextResult.sessionId, mtime: Date.now(),
  });
  await evaluateAndAdvance(providerKind, sessionId, nextResult, engine, runTurn, send, turnsSoFar + 1);
}

async function getGoalForSession(
  providerKind: EngineKind,
  sessionId: string,
  engine?: Engine,
): Promise<GoalView | null> {
  if (engine?.getGoal) {
    try {
      const native = await engine.getGoal(sessionId);
      return native ? nativeGoalView(native) : null;
    } catch {
      // If a provider goal API is unavailable, fall back to Cortex's legacy
      // store so older Codex builds and Claude keep working.
    }
  }
  const local = getGoal(providerKind, sessionId);
  if (!local || local.status === 'cleared') return null;
  return {
    status: local.status === 'achieved' ? 'achieved' : local.status,
    condition: local.condition,
    slug: local.slug,
    turns: local.turns,
    lastReason: local.lastReason,
    transcriptExcerpt: local.transcriptExcerpt,
    native: false,
  };
}

async function setGoalForSession(
  providerKind: EngineKind,
  sessionId: string,
  slug: string,
  condition: string,
  engine?: Engine,
): Promise<void> {
  if (engine?.setGoal) {
    try {
      await engine.setGoal(sessionId, condition, 'active');
      return;
    } catch {
      // fall back below
    }
  }
  setGoal(providerKind, sessionId, slug, condition);
}

async function clearGoalForSession(providerKind: EngineKind, sessionId: string, engine?: Engine): Promise<void> {
  if (engine?.clearGoal) {
    try {
      await engine.clearGoal(sessionId);
      return;
    } catch {
      // fall back below
    }
  }
  clearGoal(providerKind, sessionId);
}

async function updateGoalStatusForSession(
  providerKind: EngineKind,
  sessionId: string,
  status: 'active' | 'paused' | 'complete',
  engine?: Engine,
): Promise<void> {
  if (engine?.updateGoalStatus) {
    try {
      await engine.updateGoalStatus(sessionId, status);
      return;
    } catch {
      // fall back below
    }
  }
  updateGoal(providerKind, sessionId, { status: status === 'complete' ? 'achieved' : status });
}

function nativeGoalView(goal: EngineGoal): GoalView {
  return {
    status: goal.status === 'complete'
      ? 'achieved'
      : goal.status === 'active'
        ? 'active'
        : 'paused',
    condition: goal.objective,
    slug: '',
    turns: undefined,
    lastReason: nativeGoalReason(goal),
    transcriptExcerpt: [],
    native: true,
  };
}

function nativeGoalReason(goal: EngineGoal): string | undefined {
  const parts: string[] = [];
  if (typeof goal.tokensUsed === 'number') parts.push(`Tokens used: ${goal.tokensUsed}`);
  if (typeof goal.timeUsedSeconds === 'number') parts.push(`Time used: ${formatDuration(goal.timeUsedSeconds * 1000)}`);
  return parts.length ? parts.join(' · ') : undefined;
}

function sendGoalEvent(send: (obj: unknown) => void, goal: GoalView): void {
  send({
    type: 'goal',
    status: goal.status,
    condition: goal.condition,
    reason: goal.lastReason,
    turns: goal.turns,
  });
}

function formatGoalStatusView(goal: GoalView | null): string {
  if (!goal || goal.status === 'cleared') return 'No goal is active for this session.';
  const headline = goal.status === 'achieved'
    ? `Goal achieved: "${goal.condition}"`
    : goal.status === 'paused'
      ? `Goal paused: "${goal.condition}"`
      : `Goal active: "${goal.condition}"`;
  const lines = [headline];
  if (typeof goal.turns === 'number') lines.push(`Turns evaluated: ${goal.turns}`);
  if (goal.lastReason) lines.push(`Last check: ${goal.lastReason}`);
  return lines.join('\n');
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}
