import type {
  EngineKind,
  NativeSteerTarget,
  SteeringInput,
} from './engines/types';
import { persistedTurnEndedAt, recordTurnEnded, recordTurnRunning } from './turn-endings';

const RUNNING_TURN_LABEL_MAX_LENGTH = 72;
// An interrupt-resume steer waits for running tool calls instead of killing
// them: a command killed half way is rerun by the resumed turn. The pause lets
// the provider write the tool's result into its transcript before the kill.
const STEER_AFTER_TOOLS_SETTLE_MS = 600;
const STEER_TOOL_WAIT_MAX_MS = 5 * 60_000;

const PROVIDER_DISPLAY_NAMES: Record<EngineKind, string> = {
  claude: 'Claude',
  codex: 'Codex',
  meta: 'Meta',
  local: 'Local',
  antigravity: 'Antigravity',
  grok: 'Grok',
  kimi: 'Kimi',
};

export type TurnControlState =
  | 'starting'
  | 'running'
  | 'steer-pending'
  | 'redirecting'
  | 'stopping'
  | 'completed'
  | 'failed';

export type SteeringDisposition = 'native' | 'interrupt-resume' | 'queued';

export interface SteeringReceipt {
  ok: true;
  turnId: string;
  clientMessageId: string;
  disposition: SteeringDisposition;
  state: TurnControlState;
}

export interface TurnInterruptReason {
  type: 'cortex-turn-interrupt';
  reason: 'stop' | 'steer';
  clientMessageId?: string;
}

interface ActiveTurnEntry {
  turnId: string;
  displayId: string;
  provider: EngineKind;
  slug?: string;
  label: string;
  startedAt: number;
  initiation: 'user' | 'system';
  state: TurnControlState;
  sessionId?: string;
  resumable: boolean;
  stopRequested: boolean;
  currentController: AbortController | null;
  nativeTarget: NativeSteerTarget | null;
  pendingSteer: SteeringInput | null;
  transitionClientId: string | null;
  toolsInFlight: number;
  steerAbortTimer: NodeJS.Timeout | null;
  steerAbortDeadline: number;
  receipts: Map<string, SteeringReceipt>;
  onEvent?: (event: unknown) => void;
  onSteerAccepted?: () => void;
  onStopRequested?: () => void;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexActiveTurnControls: Map<string, ActiveTurnEntry> | undefined;
}

const activeTurns = globalThis.__cortexActiveTurnControls || new Map<string, ActiveTurnEntry>();
globalThis.__cortexActiveTurnControls = activeTurns;

// When each session's last Cortex-owned turn ended, keyed `${provider}:${sessionId}`.
// Bounded: only recent endings matter for telling a turn Cortex itself stopped
// apart from an external client that is still writing the transcript.
const MAX_ENDED_TURN_SESSIONS = 256;
declare global {
  // eslint-disable-next-line no-var
  var __cortexEndedTurnsBySession: Map<string, number> | undefined;
}
const endedTurnsBySession = globalThis.__cortexEndedTurnsBySession || new Map<string, number>();
globalThis.__cortexEndedTurnsBySession = endedTurnsBySession;

function rememberEndedTurn(provider: EngineKind, sessionId: string, endedAt: number): void {
  const key = `${provider}:${sessionId}`;
  endedTurnsBySession.delete(key);
  endedTurnsBySession.set(key, endedAt);
  while (endedTurnsBySession.size > MAX_ENDED_TURN_SESSIONS) {
    endedTurnsBySession.delete(endedTurnsBySession.keys().next().value!);
  }
}

/**
 * Epoch ms at which the most recent Cortex-owned turn for this session ended,
 * or null when this process has not run one. A provider transcript left
 * "mid-turn" and untouched since then is residue of that turn (for example a
 * Stop that killed the CLI before it wrote a reply), not an external client.
 */
export function cortexTurnEndedAtForSession(provider: EngineKind, sessionId: string): number | null {
  // Memory covers this process even if the durable store is unavailable; the
  // store covers restarts, crashes and other Cortex processes.
  const inMemory = endedTurnsBySession.get(`${provider}:${sessionId}`) ?? null;
  const persisted = persistedTurnEndedAt(provider, sessionId);
  if (inMemory === null) return persisted;
  return persisted === null ? inMemory : Math.max(inMemory, persisted);
}

function adoptSessionId(entry: ActiveTurnEntry, sessionId: string): void {
  if (entry.sessionId === sessionId) return;
  entry.sessionId = sessionId;
  recordTurnRunning(entry.provider, sessionId);
}

export class TurnControlRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'TurnControlRequestError';
  }
}

export function isSteerableProvider(provider: EngineKind): provider is Exclude<EngineKind, 'local'> {
  return provider !== 'local';
}

function interruptReason(reason: 'stop' | 'steer', clientMessageId?: string): TurnInterruptReason {
  return { type: 'cortex-turn-interrupt', reason, clientMessageId };
}

function clearSteerAbortTimer(entry: ActiveTurnEntry): void {
  if (entry.steerAbortTimer) clearTimeout(entry.steerAbortTimer);
  entry.steerAbortTimer = null;
}

/**
 * Ends the current provider run so a steering message can resume the session.
 * While the provider has tool calls running it waits for them, so a command is
 * not killed part way and then repeated by the resumed turn. Stop never waits.
 */
function abortRunForSteer(entry: ActiveTurnEntry, clientMessageId: string): void {
  clearSteerAbortTimer(entry);
  const controller = entry.currentController;
  if (!controller || controller.signal.aborted || entry.stopRequested) return;
  if (entry.toolsInFlight > 0 && Date.now() < entry.steerAbortDeadline) {
    // setToolsInFlight re-enters here when the last tool answers; the timer is
    // only the bound for a provider that never reports it.
    entry.steerAbortTimer = setTimeout(() => abortRunForSteer(entry, clientMessageId), entry.steerAbortDeadline - Date.now());
    entry.steerAbortTimer.unref?.();
    return;
  }
  controller.abort(interruptReason('steer', clientMessageId));
}

function emit(entry: ActiveTurnEntry, event: unknown): void {
  try {
    entry.onEvent?.(event);
  } catch {
    // A disconnected response stream must not break provider control.
  }
}

function receipt(
  entry: ActiveTurnEntry,
  input: SteeringInput,
  disposition: SteeringDisposition,
): SteeringReceipt {
  const value: SteeringReceipt = {
    ok: true,
    turnId: entry.turnId,
    clientMessageId: input.clientMessageId,
    disposition,
    state: entry.state,
  };
  entry.receipts.set(input.clientMessageId, value);
  return value;
}

function updateReceipt(
  entry: ActiveTurnEntry,
  clientMessageId: string,
  disposition: SteeringDisposition,
): SteeringReceipt {
  const value: SteeringReceipt = {
    ok: true,
    turnId: entry.turnId,
    clientMessageId,
    disposition,
    state: entry.state,
  };
  entry.receipts.set(clientMessageId, value);
  return value;
}

async function applyNativeSteer(entry: ActiveTurnEntry, input: SteeringInput): Promise<SteeringReceipt> {
  const target = entry.nativeTarget;
  if (!target) throw new TurnControlRequestError('The provider turn is not ready to steer.', 409, 'turn_not_ready');

  entry.state = 'redirecting';
  try {
    await target.steer(input);
  } catch (error: any) {
    if (entry.pendingSteer?.clientMessageId === input.clientMessageId) entry.pendingSteer = null;
    if (entry.transitionClientId === input.clientMessageId) entry.transitionClientId = null;
    entry.state = entry.stopRequested ? 'stopping' : 'running';
    const message = error?.message || 'Codex could not steer the active turn.';
    const notSteerable = /not steerable|ActiveTurnNotSteerable|review|compact/i.test(message);
    emit(entry, {
      type: 'steer_error',
      clientMessageId: input.clientMessageId,
      code: notSteerable ? 'turn_not_steerable' : 'steer_failed',
      error: message,
    });
    throw new TurnControlRequestError(
      message,
      notSteerable ? 409 : 500,
      notSteerable ? 'turn_not_steerable' : 'steer_failed',
    );
  }

  if (entry.pendingSteer?.clientMessageId === input.clientMessageId) entry.pendingSteer = null;
  if (entry.transitionClientId === input.clientMessageId) entry.transitionClientId = null;
  entry.state = entry.stopRequested ? 'stopping' : 'running';
  const applied = updateReceipt(entry, input.clientMessageId, 'native');
  emit(entry, { type: 'steer_applied', clientMessageId: input.clientMessageId, disposition: 'native' });
  return applied;
}

export interface ActiveTurnControlHandle {
  readonly turnId: string;
  readonly provider: EngineKind;
  beginRun(controller: AbortController, sessionId?: string): void;
  endRun(controller: AbortController): void;
  markSessionIdentified(sessionId: string): void;
  markSessionResumable(sessionId: string): void;
  installNativeSteer(target: NativeSteerTarget): void;
  setToolsInFlight(count: number): void;
  clearNativeSteer(target?: NativeSteerTarget): void;
  takePendingSteer(clientMessageId?: string): SteeringInput | null;
  markSteerApplied(input: SteeringInput, disposition?: SteeringDisposition): void;
  isStopRequested(): boolean;
  finish(state: 'completed' | 'failed'): void;
}

export type RunningTurnDisplayState = 'starting' | 'running' | 'steering' | 'stopping';

export interface RunningTurnDisplayItem {
  id: string;
  provider: EngineKind;
  label: string;
  state: RunningTurnDisplayState;
  startedAt: number;
}

function sanitizeRunningTurnLabel(value: unknown, provider: EngineKind): string {
  const normalized = typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
    : '';
  return (normalized || `${PROVIDER_DISPLAY_NAMES[provider]} task`).slice(0, RUNNING_TURN_LABEL_MAX_LENGTH);
}

function runningTurnDisplayState(state: TurnControlState): RunningTurnDisplayState {
  if (state === 'starting') return 'starting';
  if (state === 'stopping') return 'stopping';
  if (state === 'steer-pending' || state === 'redirecting') return 'steering';
  return 'running';
}

export function registerActiveTurn({
  turnId,
  provider,
  slug,
  sessionId,
  initiation = 'system',
  label,
  onEvent,
  onSteerAccepted,
  onStopRequested,
}: {
  turnId: string;
  provider: EngineKind;
  slug?: string;
  sessionId?: string;
  /** Only trusted user-message entry routes pass `user`; internal child/automation callers default to `system`. */
  initiation?: 'user' | 'system';
  label?: string;
  onEvent?: (event: unknown) => void;
  onSteerAccepted?: () => void;
  onStopRequested?: () => void;
}): ActiveTurnControlHandle {
  const stale = activeTurns.get(turnId);
  if (stale?.currentController && !stale.currentController.signal.aborted) {
    stale.currentController.abort(interruptReason('stop'));
  }

  const entry: ActiveTurnEntry = {
    turnId,
    displayId: crypto.randomUUID(),
    provider,
    slug,
    label: sanitizeRunningTurnLabel(label, provider),
    startedAt: Date.now(),
    initiation,
    state: 'starting',
    sessionId,
    resumable: !!sessionId,
    stopRequested: false,
    currentController: null,
    nativeTarget: null,
    pendingSteer: null,
    transitionClientId: null,
    toolsInFlight: 0,
    steerAbortTimer: null,
    steerAbortDeadline: 0,
    receipts: new Map(),
    onEvent,
    onSteerAccepted,
    onStopRequested,
  };
  activeTurns.set(turnId, entry);
  if (sessionId) recordTurnRunning(provider, sessionId);

  return {
    turnId,
    provider,
    beginRun(controller, runSessionId) {
      if (runSessionId) {
        adoptSessionId(entry, runSessionId);
        entry.resumable = true;
      }
      clearSteerAbortTimer(entry);
      entry.toolsInFlight = 0;
      entry.currentController = controller;
      entry.nativeTarget = null;
      entry.state = entry.stopRequested ? 'stopping' : entry.pendingSteer ? 'steer-pending' : 'running';
      if (entry.stopRequested && !controller.signal.aborted) controller.abort(interruptReason('stop'));
    },
    endRun(controller) {
      if (entry.currentController === controller) {
        entry.currentController = null;
        clearSteerAbortTimer(entry);
      }
      entry.nativeTarget = null;
    },
    setToolsInFlight(count) {
      entry.toolsInFlight = Math.max(0, Math.floor(count));
      const pending = entry.pendingSteer;
      if (!pending || entry.nativeTarget || entry.state !== 'redirecting') return;
      // Let the finished tool's result reach the transcript, and let a model
      // that chains another call start it, before deciding to interrupt.
      clearSteerAbortTimer(entry);
      if (entry.toolsInFlight > 0) return;
      entry.steerAbortTimer = setTimeout(
        () => abortRunForSteer(entry, pending.clientMessageId),
        STEER_AFTER_TOOLS_SETTLE_MS,
      );
      entry.steerAbortTimer.unref?.();
    },
    markSessionIdentified(nextSessionId) {
      if (nextSessionId) adoptSessionId(entry, nextSessionId);
    },
    markSessionResumable(nextSessionId) {
      if (!nextSessionId) return;
      adoptSessionId(entry, nextSessionId);
      entry.resumable = true;
      if (
        entry.pendingSteer
        && entry.provider !== 'codex'
        && entry.provider !== 'grok'
        && entry.provider !== 'kimi'
        && !entry.nativeTarget
        && entry.currentController
        && !entry.currentController.signal.aborted
        && !entry.stopRequested
      ) {
        entry.state = 'redirecting';
        const pending = entry.pendingSteer;
        updateReceipt(entry, pending.clientMessageId, 'interrupt-resume');
        entry.steerAbortDeadline = Date.now() + STEER_TOOL_WAIT_MAX_MS;
        abortRunForSteer(entry, pending.clientMessageId);
      }
    },
    installNativeSteer(target) {
      if (entry.stopRequested) return;
      entry.nativeTarget = target;
      const pending = entry.pendingSteer;
      if (pending) {
        void applyNativeSteer(entry, pending).catch(() => {
          // The stream event carries the failure; the original queued endpoint
          // already returned and has no request to reject anymore.
        });
      }
    },
    clearNativeSteer(target) {
      if (!target || entry.nativeTarget === target) entry.nativeTarget = null;
    },
    takePendingSteer(clientMessageId) {
      const pending = entry.pendingSteer;
      if (!pending) return null;
      if (clientMessageId && pending.clientMessageId !== clientMessageId) return null;
      entry.pendingSteer = null;
      return pending;
    },
    markSteerApplied(input, disposition = 'interrupt-resume') {
      if (entry.transitionClientId === input.clientMessageId) entry.transitionClientId = null;
      entry.state = entry.stopRequested ? 'stopping' : 'running';
      updateReceipt(entry, input.clientMessageId, disposition);
      emit(entry, { type: 'steer_applied', clientMessageId: input.clientMessageId, disposition });
    },
    isStopRequested() {
      return entry.stopRequested;
    },
    finish(state) {
      clearSteerAbortTimer(entry);
      entry.state = state;
      entry.currentController = null;
      entry.nativeTarget = null;
      entry.pendingSteer = null;
      entry.transitionClientId = null;
    },
  };
}

export async function requestTurnSteer(turnId: string, input: SteeringInput): Promise<SteeringReceipt> {
  const entry = activeTurns.get(turnId);
  if (!entry) throw new TurnControlRequestError('The active turn already finished.', 404, 'turn_not_found');
  if (!isSteerableProvider(entry.provider)) {
    throw new TurnControlRequestError('Conversation steering is disabled for Local LLM.', 422, 'provider_not_supported');
  }
  if (entry.stopRequested || entry.state === 'completed' || entry.state === 'failed') {
    throw new TurnControlRequestError('The active turn already finished.', 409, 'turn_finished');
  }

  const existing = entry.receipts.get(input.clientMessageId);
  if (existing) return existing;
  if (entry.pendingSteer || entry.transitionClientId) {
    throw new TurnControlRequestError('A steering message is already being applied.', 409, 'transition_in_progress');
  }

  entry.pendingSteer = input;
  entry.transitionClientId = input.clientMessageId;
  // Resolve any provider approval that is currently holding the turn before
  // trying to redirect it. In particular, Codex's native steer RPC cannot be
  // applied while the active turn is waiting on a Cortex approval response.
  try {
    entry.onSteerAccepted?.();
  } catch {
    // Approval cleanup is best-effort; provider control remains authoritative.
  }

  if (entry.nativeTarget) {
    receipt(entry, input, 'queued');
    emit(entry, { type: 'steer_accepted', clientMessageId: input.clientMessageId, disposition: 'native' });
    return applyNativeSteer(entry, input);
  }

  // Codex and Grok must wait for their native protocol target rather than being
  // killed during the short thread/session startup window.
  if (entry.provider === 'codex' || entry.provider === 'grok') {
    entry.state = 'steer-pending';
    const accepted = receipt(entry, input, 'queued');
    emit(entry, { type: 'steer_accepted', clientMessageId: input.clientMessageId, disposition: 'queued' });
    return accepted;
  }

  if (entry.resumable && entry.currentController && !entry.currentController.signal.aborted) {
    entry.state = 'redirecting';
    const accepted = receipt(entry, input, 'interrupt-resume');
    emit(entry, { type: 'steer_accepted', clientMessageId: input.clientMessageId, disposition: 'interrupt-resume' });
    entry.steerAbortDeadline = Date.now() + STEER_TOOL_WAIT_MAX_MS;
    abortRunForSteer(entry, input.clientMessageId);
    return accepted;
  }

  entry.state = 'steer-pending';
  const accepted = receipt(entry, input, 'queued');
  emit(entry, { type: 'steer_accepted', clientMessageId: input.clientMessageId, disposition: 'queued' });
  return accepted;
}

export function requestActiveTurnStop(turnId: string): boolean {
  const entry = activeTurns.get(turnId);
  if (!entry) return false;
  if (entry.stopRequested) return true;
  entry.stopRequested = true;
  entry.state = 'stopping';
  entry.pendingSteer = null;
  entry.transitionClientId = null;
  entry.nativeTarget = null;
  clearSteerAbortTimer(entry);
  try {
    entry.onStopRequested?.();
  } catch {
    // Approval/question cleanup is observational to provider control.
  }
  if (entry.currentController && !entry.currentController.signal.aborted) {
    entry.currentController.abort(interruptReason('stop'));
  }
  emit(entry, { type: 'stop_requested' });
  return true;
}

export function unregisterActiveTurn(turnId: string, state: 'completed' | 'failed' = 'completed'): void {
  const entry = activeTurns.get(turnId);
  if (!entry) return;
  if (entry.sessionId) {
    const endedAt = Date.now();
    rememberEndedTurn(entry.provider, entry.sessionId, endedAt);
    recordTurnEnded(entry.provider, entry.sessionId, endedAt);
  }
  clearSteerAbortTimer(entry);
  entry.state = state;
  entry.currentController = null;
  entry.nativeTarget = null;
  entry.pendingSteer = null;
  entry.transitionClientId = null;
  activeTurns.delete(turnId);
}

export function activeTurnSnapshot(turnId: string): {
  provider: EngineKind;
  slug?: string;
  startedAt: number;
  initiatedByUser: boolean;
  state: TurnControlState;
  sessionId?: string;
  resumable: boolean;
  stopRequested: boolean;
} | null {
  const entry = activeTurns.get(turnId);
  if (!entry) return null;
  return {
    provider: entry.provider,
    slug: entry.slug,
    startedAt: entry.startedAt,
    initiatedByUser: entry.initiation === 'user',
    state: entry.state,
    sessionId: entry.sessionId,
    resumable: entry.resumable,
    stopRequested: entry.stopRequested,
  };
}

/**
 * Metadata-only view used by passive desktop surfaces. It deliberately omits
 * prompts, transcripts, session ids, working-directory paths, and control ids.
 */
export function activeRunningTurnSnapshot(): RunningTurnDisplayItem[] {
  return Array.from(activeTurns.values())
    .filter((entry) => entry.state !== 'completed' && entry.state !== 'failed')
    .sort((left, right) => left.startedAt - right.startedAt)
    .map((entry) => ({
      id: entry.displayId,
      provider: entry.provider,
      label: entry.label,
      state: runningTurnDisplayState(entry.state),
      startedAt: entry.startedAt,
    }));
}

/** True while a provider process may still be using its CLI binary.  Lifecycle
 * operations (such as a CLI replacement) use this instead of guessing from a
 * renderer stream, which can disconnect before the provider process exits. */
export function hasActiveTurnForProvider(provider: EngineKind): boolean {
  for (const entry of activeTurns.values()) {
    if (entry.provider !== provider) continue;
    if (entry.state !== 'completed' && entry.state !== 'failed') return true;
  }
  return false;
}

export function hasActiveTurnForSessions(provider: EngineKind, sessionIds: Set<string>): boolean {
  for (const entry of activeTurns.values()) {
    if (entry.provider !== provider || !entry.sessionId || !sessionIds.has(entry.sessionId)) continue;
    if (entry.state !== 'completed' && entry.state !== 'failed') return true;
  }
  return false;
}

/**
 * Sessions with a running Cortex turn, including a first turn from
 * `/api/session/new` once its provider id is known. The durable-session turn
 * gate never sees those first turns, so the sidebar's activity feed merges
 * this in to keep a just-created session marked as working.
 */
/**
 * Running turns a user started, newest first. Used where a caller is bound to a
 * session's process rather than to one turn (the cortex_builder MCP) and must
 * find the turn that is asking.
 */
export function activeUserTurnsSnapshot(): Array<{ provider: EngineKind; slug?: string; sessionId: string; startedAt: number }> {
  const turns: Array<{ provider: EngineKind; slug?: string; sessionId: string; startedAt: number }> = [];
  for (const entry of activeTurns.values()) {
    if (!entry.sessionId || entry.initiation !== 'user' || entry.stopRequested) continue;
    if (entry.state === 'completed' || entry.state === 'failed') continue;
    turns.push({ provider: entry.provider, slug: entry.slug, sessionId: entry.sessionId, startedAt: entry.startedAt });
  }
  return turns.sort((left, right) => right.startedAt - left.startedAt);
}

export function activeTurnSessionActivitySnapshot(): Array<{ provider: EngineKind; sessionId: string; startedAt: number }> {
  const activity: Array<{ provider: EngineKind; sessionId: string; startedAt: number }> = [];
  for (const entry of activeTurns.values()) {
    if (!entry.sessionId || entry.state === 'completed' || entry.state === 'failed') continue;
    activity.push({ provider: entry.provider, sessionId: entry.sessionId, startedAt: entry.startedAt });
  }
  return activity;
}

/**
 * The turn id a renderer may re-attach Stop/steer controls to after it lost the
 * owning stream (for example by switching conversations mid-turn). A turn that
 * is already stopping is excluded so a reopened view does not re-arm Stop.
 */
export function controllableTurnIdForSession(provider: EngineKind, sessionId: string): string | null {
  for (const entry of activeTurns.values()) {
    if (entry.provider !== provider || entry.sessionId !== sessionId) continue;
    if (entry.stopRequested || entry.state === 'completed' || entry.state === 'failed') continue;
    return entry.turnId;
  }
  return null;
}

export function hasActiveTurnForSession(provider: EngineKind, sessionId: string): boolean {
  for (const entry of activeTurns.values()) {
    if (entry.provider !== provider || entry.sessionId !== sessionId) continue;
    if (entry.state !== 'completed' && entry.state !== 'failed') return true;
  }
  return false;
}
