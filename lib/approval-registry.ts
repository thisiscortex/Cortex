import {
  adoptRememberedApprovals,
  clearRememberedApprovals,
  isAllowed,
  remember,
} from './approvals';
import type {
  ApprovalDecision,
  ApprovalRequest,
  ApprovalUiDecision,
  PermissionMode,
} from './engines/types';
import type { AskQuestion } from './types';
import type { SessionStreamApprovalEvent } from './session-stream-events';
import { permissionModeSkipsApprovals } from './permission-mode';
import {
  adoptSessionSettings,
  setScopedSessionSettings,
  setSessionSettings,
  type SessionSettingsIdentity,
} from './session-settings';
import { adoptInternalBrowserCapabilities } from './internal-browser-capability';

interface PendingApproval {
  promise: Promise<ApprovalDecision>;
  resolve: (decision: ApprovalDecision) => void;
  turnId?: string;
  createdAt: number;
  generation: number;
  questions?: AskQuestion[];
  prompt?: SessionStreamApprovalEvent;
  injectionScope?: string;
  mandatory?: boolean;
}

/** Answers are indexed by the question's zero-based position, not its text. */
export type QuestionAnswers = Record<string, string[]>;

interface ApprovalTurn {
  sessionId: string;
  browserWorkspaceOwner?: string;
  handoffWindow: boolean | (() => boolean);
  settingsIdentity?: SessionSettingsIdentity;
  send: (obj: unknown) => void;
  pendingIds: Set<string>;
  permissionMode: PermissionMode;
  generation: number;
  /** Session whose remembered "always allow" decisions apply and receive new ones (default: `sessionId`). */
  grantSessionId?: string;
}

// Electron page IDs are process-local. Never persist these grants to disk.
type BrowserSessionGrants = Map<string, Map<string, Set<string>>>;

declare global {
  // eslint-disable-next-line no-var
  var __cortexBrowserSessionGrants: BrowserSessionGrants | undefined;
  // eslint-disable-next-line no-var
  var __claudeSessionApprovals: Map<string, PendingApproval> | undefined;
  // eslint-disable-next-line no-var
  var __claudeSessionApprovalTurns: Map<string, ApprovalTurn> | undefined;
  // eslint-disable-next-line no-var
  var __claudeSessionApprovalIndex: Map<string, Set<string>> | undefined;
  // eslint-disable-next-line no-var
  var __claudeSessionQuestionAnswers: Map<string, QuestionAnswers> | undefined;
}

const browserGrants: BrowserSessionGrants = globalThis.__cortexBrowserSessionGrants ??= new Map();

function injectionGrants(turn: ApprovalTurn, create = false) {
  const { sessionId, browserWorkspaceOwner: owner } = turn;
  if (!owner) return undefined;
  let workspaces = browserGrants.get(sessionId);
  if (!workspaces) {
    if (!create) return undefined;
    workspaces = new Map();
    browserGrants.set(sessionId, workspaces);
  }
  let grants = workspaces.get(owner);
  if (!grants && create) {
    grants = new Set<string>();
    workspaces.set(owner, grants);
  }
  return grants;
}

const registry = globalThis.__claudeSessionApprovals || new Map<string, PendingApproval>();
globalThis.__claudeSessionApprovals = registry;
const turns = globalThis.__claudeSessionApprovalTurns || new Map<string, ApprovalTurn>();
globalThis.__claudeSessionApprovalTurns = turns;
const sessionTurns = globalThis.__claudeSessionApprovalIndex || new Map<string, Set<string>>();
globalThis.__claudeSessionApprovalIndex = sessionTurns;
const questionAnswers = globalThis.__claudeSessionQuestionAnswers || new Map<string, QuestionAnswers>();
globalThis.__claudeSessionQuestionAnswers = questionAnswers;
for (const [turnId, turn] of turns) addTurnToSessionIndex(turn.sessionId, turnId);

let approvalGeneration = 0;

export function createPending(
  turnId?: string,
  generation = 0,
  questions?: AskQuestion[],
): { id: string; promise: Promise<ApprovalDecision> } {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let resolve!: (decision: ApprovalDecision) => void;
  const promise = new Promise<ApprovalDecision>((res) => {
    resolve = (decision) => {
      registry.delete(id);
      res(decision);
    };
  });
  registry.set(id, { promise, resolve, turnId, createdAt: Date.now(), generation, questions });
  return { id, promise };
}

export function resolvePending(id: string, decision: ApprovalDecision): boolean {
  const pending = registry.get(id);
  if (!pending) return false;
  pending.resolve(decision);
  return true;
}

/** The live registry, rather than a transcript or bounded replay, owns pending prompts. */
export function pendingApprovalForTurn(turnId: string | null): SessionStreamApprovalEvent | null {
  if (!turnId) return null;
  for (const id of turns.get(turnId)?.pendingIds ?? []) {
    const prompt = registry.get(id)?.prompt;
    if (prompt) return prompt;
  }
  return null;
}

function sendApproval(turn: ApprovalTurn, prompt: SessionStreamApprovalEvent & Partial<Pick<ApprovalRequest, 'source' | 'scopeKey' | 'networkTarget' | 'availableDecisions'>>): void {
  const pending = registry.get(prompt.id);
  if (pending) pending.prompt = prompt;
  turn.send(prompt);
}

export function registerApprovalTurn({
  turnId,
  sessionId,
  settingsIdentity,
  send,
  permissionMode = 'default',
  handoffWindow = false,
  browserWorkspaceOwner,
}: {
  turnId: string;
  sessionId: string;
  settingsIdentity?: SessionSettingsIdentity;
  send: (obj: unknown) => void;
  permissionMode?: PermissionMode;
  handoffWindow?: boolean | (() => boolean);
  browserWorkspaceOwner?: string;
}): void {
  const previous = turns.get(turnId);
  if (previous) {
    resolveTurnApprovals(turnId, 'deny');
    removeTurnFromSessionIndex(previous.sessionId, turnId);
  }
  turns.set(turnId, { sessionId, browserWorkspaceOwner, settingsIdentity, send, handoffWindow, pendingIds: new Set(), permissionMode, generation: ++approvalGeneration });
  addTurnToSessionIndex(sessionId, turnId);
}

/**
 * Approval turn for a delegated subagent. Its own id identifies it to host
 * routes, but its approval cards appear on the parent turn that owns the tree,
 * and "always allow" decisions are shared with the parent's session.
 */
export function registerDelegatedApprovalTurn({ turnId, rootTurnId, permissionMode }: {
  turnId: string; rootTurnId: string; permissionMode: PermissionMode;
}): void {
  registerApprovalTurn({
    turnId, sessionId: turnId, permissionMode,
    send: (event) => { try { turns.get(rootTurnId)?.send(event); } catch { /* The parent's stream is gone; the approval is withdrawn with it. */ } },
  });
  const rootSession = turns.get(rootTurnId)?.sessionId;
  const registered = turns.get(turnId);
  if (registered && rootSession) registered.grantSessionId = rootSession;
}

export function approvalTurnSessionId(turnId: string): string | null {
  return turns.get(turnId)?.sessionId || null;
}

/** Host-only policy snapshot for work delegated by this exact active turn. */
export function approvalTurnPermissionMode(turnId: string): PermissionMode | null {
  return turns.get(turnId)?.permissionMode ?? null;
}

export function handoffWindowForTurn(turnId: string): boolean {
  const attached = turns.get(turnId)?.handoffWindow;
  return typeof attached === 'function' ? attached() : attached === true;
}

export function sendTurnHandoffEvent(turnId: string, event: unknown): boolean {
  const turn = turns.get(turnId);
  if (!turn || !handoffWindowForTurn(turnId)) return false;
  turn.send(event);
  return true;
}

/** Move a still-running draft turn onto the provider's canonical session id. */
export function rebindApprovalTurnSession(
  turnId: string,
  sessionId: string,
  options: { settingsIdentity?: SessionSettingsIdentity; adoptLegacySettings?: boolean; browserWorkspaceOwner?: string } = {},
): boolean {
  const turn = turns.get(turnId);
  if (!turn || !sessionId) return false;
  const previousSessionId = turn.sessionId;
  // A new chat's first tab moves from its draft workspace into the durable
  // workspace. Never copy permissions between two existing conversations.
  const draftGrants = previousSessionId === turnId && previousSessionId !== sessionId
    ? injectionGrants(turn) : undefined;
  turn.sessionId = sessionId;
  if (options.browserWorkspaceOwner) turn.browserWorkspaceOwner = options.browserWorkspaceOwner;
  if (draftGrants) {
    const destination = injectionGrants(turn, true);
    for (const scope of draftGrants) destination?.add(scope);
    browserGrants.delete(previousSessionId);
  }
  if (options.settingsIdentity) turn.settingsIdentity = options.settingsIdentity;
  removeTurnFromSessionIndex(previousSessionId, turnId);
  addTurnToSessionIndex(sessionId, turnId);
  adoptRememberedApprovals(previousSessionId, sessionId);
  if (options.adoptLegacySettings !== false) adoptSessionSettings(previousSessionId, sessionId);
  // Rebind host-tool authority immediately, but keep Browser on the draft
  // workspace through the rest of this turn. Renderer resource adoption occurs
  // at completion; the next durable turn spawns a provider-qualified Browser spec.
  adoptInternalBrowserCapabilities(previousSessionId, sessionId);
  return true;
}

export interface ApprovalWaitOptions {
  /**
   * The requester's own lifetime, usually the HTTP request that is waiting for
   * the decision. When it ends first (the agent's tool call timed out or was
   * cancelled), the card is withdrawn and the request resolves as deny, so the
   * user is never left with a card whose answer nobody will read.
   */
  signal?: AbortSignal;
}

export async function requestApproval(
  turnId: string,
  approval: ApprovalRequest,
  options: ApprovalWaitOptions = {},
): Promise<ApprovalDecision> {
  const turn = turns.get(turnId);
  if (!turn || options.signal?.aborted) return 'deny';

  if (approval.source === 'cortex-browser' || permissionModeSkipsApprovals(turn.permissionMode)) {
    return 'allow_always';
  }
  if (isAllowed(turn.grantSessionId ?? turn.sessionId, approval.signature)) return 'allow';

  const { id, promise } = createPending(turnId, turn.generation);
  turn.pendingIds.add(id);
  sendApproval(turn, {
    type: 'approval',
    id,
    kind: approval.kind,
    title: approval.title,
    command: approval.command,
    cwd: approval.cwd,
    reason: approval.reason,
    body: approval.body,
    source: approval.source,
    scopeKey: approval.scopeKey,
    networkTarget: approval.networkTarget,
    availableDecisions: approval.availableDecisions,
  });

  const decision = await withdrawOnAbort(id, promise, options.signal);
  turn.pendingIds.delete(id);
  try { turn.send({ type: 'approval_resolved', id }); } catch { /* Observer transport never changes the decision. */ }
  if (decision === 'allow_always') remember(turn.grantSessionId ?? turn.sessionId, approval.signature);
  return decision;
}

/**
 * A host-enforced approval for a capability that intentionally remains
 * sensitive even when the provider session runs in Full/approve-all mode.
 * It neither consults remembered grants nor persists an allow-always decision.
 */
export async function requestMandatoryApproval(
  turnId: string,
  approval: ApprovalRequest,
  options: ApprovalWaitOptions & { injectionScope?: string } = {},
): Promise<ApprovalDecision> {
  const turn = turns.get(turnId);
  if (!turn || options.signal?.aborted) return 'deny';
  const scope = turn.browserWorkspaceOwner ? options.injectionScope : undefined;
  if (scope && injectionGrants(turn)?.has(scope)) return 'allow';
  const { id, promise } = createPending(turnId, turn.generation);
  const pending = registry.get(id)!;
  pending.mandatory = true;
  pending.injectionScope = scope;
  turn.pendingIds.add(id);
  sendApproval(turn, {
    type: 'approval',
    id,
    kind: approval.kind,
    title: approval.title,
    command: approval.command,
    cwd: approval.cwd,
    reason: approval.reason,
    body: approval.body,
    source: approval.source,
    scopeKey: approval.scopeKey,
    networkTarget: approval.networkTarget,
    availableDecisions: scope ? ['allow', 'allow_session_injections', 'deny'] : approval.availableDecisions ?? ['allow', 'deny'],
  });
  const decision = await withdrawOnAbort(id, promise, options.signal);
  turn.pendingIds.delete(id);
  try { turn.send({ type: 'approval_resolved', id }); } catch { /* Observer transport never changes the decision. */ }
  if (decision === 'reply_in_chat') return decision;
  return decision === 'allow' || decision === 'allow_always' ? 'allow' : 'deny';
}

/**
 * Ask for structured user input without consulting remembered grants or the
 * session permission mode. A question is an interaction boundary, not a
 * capability approval, so every request must reach the renderer.
 */
export async function requestUserQuestion(
  turnId: string,
  questions: AskQuestion[],
  signal?: AbortSignal,
): Promise<QuestionAnswers | null> {
  const turn = turns.get(turnId);
  if (!turn || !questions.length || signal?.aborted) return null;
  const { id, promise } = createPending(turnId, turn.generation, questions);
  turn.pendingIds.add(id);
  sendApproval(turn, {
    type: 'approval',
    id,
    kind: 'question',
    title: 'Agent needs your input',
    questions,
    availableDecisions: ['allow', 'deny'],
  });
  const onAbort = () => { resolvePending(id, 'deny'); };
  signal?.addEventListener('abort', onAbort, { once: true });
  // The request can abort between the initial check and listener registration.
  if (signal?.aborted) onAbort();
  const decision = await promise;
  signal?.removeEventListener('abort', onAbort);
  turn.pendingIds.delete(id);
  try { turn.send({ type: 'approval_resolved', id }); } catch { /* Observer transport never changes the decision. */ }
  const answers = questionAnswers.get(id) ?? null;
  questionAnswers.delete(id);
  return decision === 'allow' ? answers : null;
}

/** Resolve a pending question only when every submitted option belongs to it. */
export function resolveQuestionAnswers(id: string, answers: unknown): 'resolved' | 'invalid' | 'missing' {
  const pending = registry.get(id);
  if (!pending?.questions) return 'missing';
  const normalized = normalizeQuestionAnswers(pending.questions, answers);
  if (!normalized) return 'invalid';
  questionAnswers.set(id, normalized);
  if (resolvePending(id, 'allow')) return 'resolved';
  questionAnswers.delete(id);
  return 'missing';
}

export function setSessionApprovalMode(sessionId: string, permissionMode: PermissionMode): void {
  for (const turnId of sessionTurns.get(sessionId) || []) {
    const turn = turns.get(turnId);
    if (turn) turn.permissionMode = permissionMode;
  }
}

export function resolveSessionApprovals(sessionId: string, decision: ApprovalDecision): void {
  for (const turnId of [...(sessionTurns.get(sessionId) || [])]) resolveTurnApprovals(turnId, decision);
}

export function clearSessionApprovalGrants(sessionId: string): void {
  browserGrants.delete(sessionId);
  clearRememberedApprovals(sessionId);
}

export function unregisterSessionApprovals(sessionId: string, decision: ApprovalDecision = 'deny'): void {
  for (const turnId of [...(sessionTurns.get(sessionId) || [])]) unregisterApprovalTurn(turnId, decision);
}

export function resolveApprovalUiDecision(id: string, decision: ApprovalUiDecision): boolean {
  const pending = registry.get(id);
  if (!pending) return false;
  const uiDecisions = pending.prompt?.availableDecisions?.filter((candidate): candidate is ApprovalUiDecision => (
    candidate === 'allow' || candidate === 'allow_always' || candidate === 'approve_all' || candidate === 'allow_session_injections'
    || candidate === 'deny' || candidate === 'reply_in_chat'
  ));
  if (uiDecisions?.length && !uiDecisions.includes(decision)) return false;
  // Questions must carry validated answers. The normal approval endpoint may
  // still dismiss one, but it must never convert allow/approve-all into an
  // answerless response.
  if (pending.questions) return decision === 'deny' ? resolvePending(id, 'deny') : false;
  if (decision === 'allow_session_injections') {
    const scope = pending.injectionScope;
    const turn = pending.turnId && turns.get(pending.turnId);
    if (!scope || !turn || turn.generation !== pending.generation) return false;
    const grants = injectionGrants(turn, true);
    if (!grants) return false;
    grants.add(scope);
    for (const other of turn.pendingIds) {
      if (registry.get(other)?.injectionScope === scope) resolvePending(other, 'allow');
    }
    return true;
  }
  if (decision !== 'approve_all') return resolvePending(id, decision);
  const turn = pending.turnId ? turns.get(pending.turnId) : undefined;
  if (!turn || pending.generation !== turn.generation) return false;
  if (turn.settingsIdentity) {
    setScopedSessionSettings(turn.settingsIdentity, { permissionMode: 'approve-all' });
  } else {
    setSessionSettings(turn.sessionId, { permissionMode: 'approve-all' });
  }
  setSessionApprovalMode(turn.sessionId, 'approve-all');
  resolveSessionApprovals(turn.sessionId, 'allow_always');
  return true;
}

/** Resolve a pending card as deny once its requester has stopped waiting. */
async function withdrawOnAbort(
  id: string,
  promise: Promise<ApprovalDecision>,
  signal: AbortSignal | undefined,
): Promise<ApprovalDecision> {
  if (!signal) return promise;
  const withdraw = () => { resolvePending(id, 'deny'); };
  signal.addEventListener('abort', withdraw, { once: true });
  try {
    return await promise;
  } finally {
    signal.removeEventListener('abort', withdraw);
  }
}

export function resolveTurnApprovals(turnId: string, decision: ApprovalDecision): void {
  const turn = turns.get(turnId);
  if (!turn) return;
  for (const id of turn.pendingIds) {
    // Switching to Full must never answer an independent host confirmation.
    if (decision !== 'deny' && registry.get(id)?.mandatory) continue;
    resolvePending(id, decision);
    turn.pendingIds.delete(id);
  }
}

export function unregisterApprovalTurn(turnId: string, decision: ApprovalDecision = 'deny'): void {
  const turn = turns.get(turnId);
  resolveTurnApprovals(turnId, decision);
  if (decision !== 'deny') resolveTurnApprovals(turnId, 'deny');
  if (turn?.sessionId === turnId) browserGrants.delete(turnId);
  turns.delete(turnId);
  if (turn) removeTurnFromSessionIndex(turn.sessionId, turnId);
}

function addTurnToSessionIndex(sessionId: string, turnId: string): void {
  const indexed = sessionTurns.get(sessionId) || new Set<string>();
  indexed.add(turnId);
  sessionTurns.set(sessionId, indexed);
}

function removeTurnFromSessionIndex(sessionId: string, turnId: string): void {
  const indexed = sessionTurns.get(sessionId);
  if (!indexed) return;
  indexed.delete(turnId);
  if (!indexed.size) sessionTurns.delete(sessionId);
}

function normalizeQuestionAnswers(questions: AskQuestion[], value: unknown): QuestionAnswers | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const expectedKeys = new Set(questions.map((_, index) => String(index)));
  if (Object.keys(raw).some((key) => !expectedKeys.has(key))) return null;

  const answers: QuestionAnswers = {};
  for (let index = 0; index < questions.length; index += 1) {
    const selected = raw[String(index)];
    if (!Array.isArray(selected) || !selected.length || selected.some((label) => typeof label !== 'string')) return null;
    const labels = selected as string[];
    if (!questions[index].multiSelect && labels.length !== 1) return null;
    if (new Set(labels).size !== labels.length) return null;
    const options = new Set(questions[index].options.map((option) => option.label));
    if (labels.some((label) => !options.has(label))) return null;
    answers[String(index)] = [...labels];
  }
  return answers;
}
