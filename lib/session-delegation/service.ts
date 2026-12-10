import { createHash, randomUUID } from 'node:crypto';
import { getEngine } from '@/lib/engines';
import type { ApprovalRequest, EngineKind, PermissionMode } from '@/lib/engines/types';
import { resolveAgentTurnConfig } from '@/lib/agent-models';
import { loadSettings } from '@/lib/settings';
import { requestActiveTurnStop } from '@/lib/turn-control-registry';
import { ChildTurnError, runChildTurn } from '@/lib/child-turn/run';
import { registerDelegatedApprovalTurn, unregisterApprovalTurn } from '@/lib/approval-registry';
import { registerDelegatedChild, unregisterDelegatedChild } from './children';
import { createReceiptPersister, loadReceiptRecords, type ReceiptPersister } from '@/lib/child-turn/receipts';
import { DELEGATION_LIMITS as LIMITS } from './limits';
import { acquireDelegationSlot, SlotAbortedError } from './slots';
import type {
  DelegationAccess, DelegationBatchState, DelegationBatchView, DelegationTaskInput, DelegationTaskState, DelegationTaskView,
} from './types';

const ANSWER_MAX_CHARS = LIMITS.maxAnswerChars;
const ERROR_MAX_CHARS = 600;
const RECEIPT_NAME = 'delegation-batches';
const RECEIPT_VERSION = 1;

export class SessionDelegationError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}
export interface SessionDelegationAuthority {
  sessionId: string;
  turnId: string;
  origin: string;
  cwd: string;
  permissionMode: PermissionMode;
  isActive: () => boolean;
  approve: (request: ApprovalRequest, signal?: AbortSignal) => Promise<'allow' | 'deny'>;
  /** 0 for a parent turn; N for a subagent that is itself N levels below the parent. */
  depth?: number;
  /** The parent turn every level of this tree answers to. Defaults to `turnId`. */
  rootTurnId?: string;
}

interface TaskRecord extends DelegationTaskInput {
  state: DelegationTaskState;
  startedAt: string | null;
  finishedAt: string | null;
  session?: { slug: string; sessionId: string };
  answer?: string;
  code?: string;
  error?: string;
  controller: AbortController;
  childTurnId: string;
}

interface BatchRecord {
  id: string;
  owner: string;
  requestId: string;
  fingerprint: string;
  state: DelegationBatchState;
  createdAt: string;
  updatedAt: string;
  tasks: TaskRecord[];
  code?: string;
  error?: string;
  controller: AbortController;
  revision: number;
  /** Level of the authority that started it (0 = parent turn); its tasks run on level depth + 1. */
  depth: number;
  rootTurnId: string;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexSessionDelegationBatches: Map<string, BatchRecord> | undefined;
  // eslint-disable-next-line no-var
  var __cortexSessionDelegationRestored: boolean | undefined;
  // eslint-disable-next-line no-var
  var __cortexSessionDelegationPersister: ReceiptPersister | undefined;
}
const batches = globalThis.__cortexSessionDelegationBatches ??= new Map<string, BatchRecord>();
const terminalBatch = (state: DelegationBatchState) => ['succeeded', 'partial', 'failed', 'cancelled'].includes(state);
const terminalTask = (state: DelegationTaskState) => ['succeeded', 'failed', 'cancelled'].includes(state);
const now = () => new Date().toISOString();

type TestRunner = (task: DelegationTaskInput, options: { cwd: string; signal: AbortSignal }) => Promise<{ slug: string; sessionId: string; reply: string }>;
declare global {
  // eslint-disable-next-line no-var
  var __cortexSessionDelegationTestRunner: TestRunner | undefined;
}

function canonicalFingerprint(value: unknown): string {
  const canonical = (item: any): any => Array.isArray(item) ? item.map(canonical) : item && typeof item === 'object'
    ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, canonical(item[key])])) : item;
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

const TASK_STATES: readonly DelegationTaskState[] = ['queued', 'running', 'awaiting_approval', 'succeeded', 'failed', 'cancelled'];
const BATCH_STATES: readonly DelegationBatchState[] = ['awaiting_approval', 'running', 'succeeded', 'partial', 'failed', 'cancelling', 'cancelled'];

/** What survives a restart. Prompts are deliberately not stored: the fingerprint is enough for idempotency. */
interface PersistedTask {
  id: string; provider: EngineKind; access: DelegationAccess; state: DelegationTaskState;
  startedAt: string | null; finishedAt: string | null;
  session?: { slug: string; sessionId: string }; answer?: string; code?: string; error?: string;
}
interface PersistedBatch {
  id: string; owner: string; requestId: string; fingerprint: string; state: DelegationBatchState;
  createdAt: string; updatedAt: string; depth: number; rootTurnId: string;
  tasks: PersistedTask[]; code?: string; error?: string;
}

function persister(): ReceiptPersister {
  return globalThis.__cortexSessionDelegationPersister ??= createReceiptPersister<PersistedBatch>(RECEIPT_NAME, RECEIPT_VERSION, () => [...batches.values()].map((batch) => ({
    id: batch.id, owner: batch.owner, requestId: batch.requestId, fingerprint: batch.fingerprint, state: batch.state,
    createdAt: batch.createdAt, updatedAt: batch.updatedAt, depth: batch.depth, rootTurnId: batch.rootTurnId,
    tasks: batch.tasks.map((task) => ({
      id: task.id, provider: task.provider, access: task.access, state: task.state, startedAt: task.startedAt, finishedAt: task.finishedAt,
      ...(task.session ? { session: task.session } : {}), ...(task.answer !== undefined ? { answer: task.answer } : {}),
      ...(task.code ? { code: task.code } : {}), ...(task.error ? { error: task.error } : {}),
    })),
    ...(batch.code ? { code: batch.code } : {}), ...(batch.error ? { error: batch.error } : {}),
  })));
}

const RESTART_MESSAGE = 'Cortex restarted while this task was running, so its result was not recorded. Open the child session to see what it did before retrying.';

/**
 * Loads receipts once per process. A batch or task that was still in flight
 * when the previous host stopped becomes a failed `host_restarted` task: it is
 * never resumed and never reported as succeeded.
 */
function ensureRestored(): void {
  if (globalThis.__cortexSessionDelegationRestored) return;
  globalThis.__cortexSessionDelegationRestored = true;
  const records = loadReceiptRecords<PersistedBatch>(RECEIPT_NAME, RECEIPT_VERSION) ?? [];
  for (const record of records) {
    if (!record || typeof record.id !== 'string' || typeof record.owner !== 'string' || typeof record.requestId !== 'string'
      || typeof record.fingerprint !== 'string' || !Array.isArray(record.tasks) || !BATCH_STATES.includes(record.state)
      || batches.has(record.id)) continue;
    if (!record.tasks.every((task) => task && typeof task.id === 'string' && typeof task.provider === 'string' && TASK_STATES.includes(task.state))) continue;
    const batch: BatchRecord = {
      id: record.id, owner: record.owner, requestId: record.requestId, fingerprint: record.fingerprint, state: record.state,
      createdAt: record.createdAt, updatedAt: record.updatedAt, controller: new AbortController(), revision: 0,
      depth: Number.isInteger(record.depth) ? record.depth : 0, rootTurnId: typeof record.rootTurnId === 'string' ? record.rootTurnId : '',
      ...(record.code ? { code: record.code } : {}), ...(record.error ? { error: record.error } : {}),
      tasks: record.tasks.map((task) => ({
        id: task.id, provider: task.provider, access: task.access, prompt: '', state: task.state,
        startedAt: task.startedAt ?? null, finishedAt: task.finishedAt ?? null, controller: new AbortController(),
        childTurnId: `delegation:${record.id}:${task.id}`,
        ...(task.session ? { session: task.session } : {}), ...(task.answer !== undefined ? { answer: task.answer } : {}),
        ...(task.code ? { code: task.code } : {}), ...(task.error ? { error: task.error } : {}),
      })),
    };
    if (!terminalBatch(batch.state) || batch.tasks.some((task) => !terminalTask(task.state))) {
      for (const task of batch.tasks) if (!terminalTask(task.state)) {
        task.state = 'failed'; task.code = 'host_restarted'; task.error = RESTART_MESSAGE; task.finishedAt = task.finishedAt ?? now();
      }
      updateBatchState(batch);
      batch.updatedAt = now();
      if (batch.state === 'cancelled') { batch.state = 'failed'; }
      batch.code = batch.code ?? 'host_restarted';
      batch.error = batch.error ?? RESTART_MESSAGE;
    }
    batches.set(batch.id, batch);
  }
}

function prune(): void {
  const cutoff = Date.now() - LIMITS.retentionMs;
  for (const [id, batch] of batches) if (terminalBatch(batch.state) && Date.parse(batch.updatedAt) < cutoff) batches.delete(id);
}

/** Frees room for a new batch by dropping the oldest finished receipts. False when nothing can go. */
function makeRoom(): boolean {
  while (batches.size >= LIMITS.maxBatches) {
    let oldest: BatchRecord | null = null;
    for (const batch of batches.values()) if (terminalBatch(batch.state) && (!oldest || batch.updatedAt < oldest.updatedAt)) oldest = batch;
    if (!oldest) return false;
    batches.delete(oldest.id);
  }
  return true;
}

function touch(batch: BatchRecord): void { batch.updatedAt = now(); batch.revision += 1; persister().schedule(); }

function clipBytes(text: string, maxBytes: number): { text: string; truncated: boolean } {
  const buffer = Buffer.from(text, 'utf8');
  if (buffer.byteLength <= maxBytes) return { text, truncated: false };
  return { text: buffer.subarray(0, maxBytes).toString('utf8').replace(/\uFFFD+$/, ''), truncated: true };
}

/** Each answer's share of one response when a whole batch is read at once. */
function answerShareBytes(taskCount: number): number {
  return Math.max(LIMITS.minAnswerBytes, Math.floor(LIMITS.answerBudgetBytes / Math.max(1, taskCount)));
}

function taskView(task: TaskRecord, answerBytes: number | null): DelegationTaskView {
  const answer = answerBytes !== null && task.answer !== undefined ? clipBytes(task.answer, answerBytes) : null;
  return {
    id: task.id, provider: task.provider, access: task.access, state: task.state,
    startedAt: task.startedAt, finishedAt: task.finishedAt,
    ...(task.session ? { session: task.session } : {}),
    ...(answer ? { answer: answer.text, ...(answer.truncated ? { answerTruncated: true } : {}) } : {}),
    ...(task.code ? { code: task.code } : {}), ...(task.error ? { error: task.error } : {}),
  };
}

/**
 * `answers`: false = no answers (status polls); true = every answer, each cut to
 * its share of one response; a task id = only that task, whole.
 */
function publicBatch(batch: BatchRecord, answers: boolean | string = false): DelegationBatchView {
  const share = answerShareBytes(batch.tasks.length);
  return { id: batch.id, state: batch.state, createdAt: batch.createdAt, updatedAt: batch.updatedAt,
    tasks: batch.tasks.map((task) => taskView(task, answers === true ? share : answers === task.id ? Number.MAX_SAFE_INTEGER : null)),
    ...(batch.code ? { code: batch.code } : {}), ...(batch.error ? { error: batch.error } : {}) };
}

function owned(authority: SessionDelegationAuthority, id: unknown): BatchRecord {
  ensureRestored();
  const batch = typeof id === 'string' ? batches.get(id) : null;
  if (!batch || batch.owner !== authority.sessionId) {
    throw new SessionDelegationError('operation_unavailable', 'This session has no delegation receipt (never started here, or expired). A missing receipt is not success.', 404);
  }
  return batch;
}

function updateBatchState(batch: BatchRecord): void {
  if (batch.tasks.some((task) => !terminalTask(task.state))) {
    batch.state = batch.state === 'cancelling' ? 'cancelling' : 'running'; touch(batch); return;
  }
  const succeeded = batch.tasks.filter((task) => task.state === 'succeeded').length;
  const cancelled = batch.tasks.filter((task) => task.state === 'cancelled').length;
  batch.state = succeeded === batch.tasks.length ? 'succeeded'
    : succeeded > 0 ? 'partial'
      : cancelled === batch.tasks.length ? 'cancelled' : 'failed';
  touch(batch);
}

function delegatedSystemPrompt(access: DelegationAccess, canDelegate: boolean): string {
  const delegation = canDelegate
    ? 'You may hand a clearly separable part of your assignment to another local provider with the Cortex session_delegate_* tools, but only when it saves real work; each delegation needs the user\'s approval and counts against a shared budget. Wait for the result and fold it into your answer.'
    : 'Do not create subagents or delegate further.';
  return `You are a delegated child task. Complete only the assigned scope and return a concise final answer for the parent agent. ${delegation} You can read Cortex state through the Cortex MCP, but you cannot change the user's sessions, folders or settings. Work in the provided project and stay on its current Git branch; never create or switch branches, worktrees, or clones. ${access === 'read' ? 'This task is read-only: inspect and analyze, but do not modify files or external state.' : 'You may modify files needed for this task, while preserving unrelated changes.'}`;
}

/** Runs one task once a provider slot on its level is free. A task waiting for a slot stays `queued`. */
async function runTask(authority: SessionDelegationAuthority, batch: BatchRecord, task: TaskRecord): Promise<void> {
  // Functions, not comparisons: the state can change while this task waits for a slot.
  const cancelled = () => task.state === 'cancelled' || batch.controller.signal.aborted;
  const parentGone = () => !authority.isActive();
  const settle = (parentInactive: boolean) => {
    task.state = 'cancelled'; task.finishedAt = now();
    task.code = parentInactive ? 'parent_turn_inactive' : 'delegation_cancelled';
    task.error = parentInactive ? 'The parent turn was no longer active when this task was due to start, so it never ran.' : 'The delegated task was cancelled.';
    touch(batch);
  };
  if (cancelled() || parentGone()) { settle(!cancelled()); return; }
  let release: () => void;
  try {
    release = await acquireDelegationSlot(batch.depth + 1, AbortSignal.any([task.controller.signal, batch.controller.signal]));
  } catch (error) {
    if (error instanceof SlotAbortedError) { settle(!cancelled() && parentGone()); return; }
    throw error;
  }
  try {
    if (cancelled() || parentGone()) { settle(!cancelled()); return; }
    await runTaskInSlot(authority, batch, task);
  } finally { release(); }
}

async function runTaskInSlot(authority: SessionDelegationAuthority, batch: BatchRecord, task: TaskRecord): Promise<void> {
  task.state = 'running'; task.startedAt = now(); touch(batch);
  const testRunner = globalThis.__cortexSessionDelegationTestRunner;
  if (testRunner) {
    try {
      const result = await testRunner(task, { cwd: authority.cwd, signal: task.controller.signal });
      if (!task.controller.signal.aborted) {
        task.session = { slug: result.slug, sessionId: result.sessionId };
        task.answer = String(result.reply || '').slice(0, ANSWER_MAX_CHARS);
        task.state = 'succeeded';
      }
    } catch (error) {
      if (task.controller.signal.aborted) {
        task.state = 'cancelled'; task.code = 'delegation_cancelled'; task.error = 'The delegated task was cancelled.';
      } else {
        task.state = 'failed'; task.code = (error as { code?: string })?.code || 'delegated_turn_failed';
        task.error = 'The delegated task failed. Open the child session for provider details.'.slice(0, ERROR_MAX_CHARS);
      }
    } finally { task.finishedAt = now(); touch(batch); }
    return;
  }
  const childDepth = batch.depth + 1;
  const canDelegate = childDepth < LIMITS.maxDepth;
  const permissionMode = task.access === 'read' ? 'plan' : authority.permissionMode;
  const rootTurnId = batch.rootTurnId || authority.rootTurnId || authority.turnId;
  // The subagent is known to the host by its own turn id from here until it ends: its Cortex MCP
  // is limited to the subagent allowlist, and its approval cards appear on the parent turn.
  registerDelegatedChild({
    turnId: task.childTurnId, rootTurnId, depth: childDepth, cwd: authority.cwd, origin: authority.origin, permissionMode,
    isActive: () => !task.controller.signal.aborted && !batch.controller.signal.aborted && authority.isActive(),
  });
  registerDelegatedApprovalTurn({ turnId: task.childTurnId, rootTurnId, permissionMode });
  try {
    const result = await runChildTurn({
      provider: task.provider, turnId: task.childTurnId, draftId: `draft:delegation:${batch.id}:${task.id}`,
      label: `Delegated: ${task.id}`, controller: task.controller,
    }, async (child) => {
      const settings = loadSettings();
      const selection = await resolveAgentTurnConfig(task.provider, settings.agentModelByProvider[task.provider], settings.agentReasoningByProvider[task.provider]);
      child.begin();
      return getEngine(task.provider).runTurn({
        prompt: task.prompt,
        systemPrompt: delegatedSystemPrompt(task.access, canDelegate),
        cwd: authority.cwd,
        model: selection.model,
        reasoning: selection.reasoning,
        permissionMode,
        computerControl: false,
        obsidian: false,
        providerBrowserAccess: 'disabled',
        sessionMetadataOrigin: { kind: 'delegation' },
        approvalTurnId: task.childTurnId,
        approvalBaseUrl: authority.origin,
        // The subagent's own Cortex MCP: bound to its turn id, read allowlist (+ delegation while a level remains).
        cortexContext: {
          origin: authority.origin, surface: 'cortex', sessionId: task.childTurnId, approvalTurnId: task.childTurnId,
          workspaceRoot: authority.cwd, subagent: { level: childDepth, canDelegate },
        },
        onApproval: async (request, options) => {
          task.state = 'awaiting_approval'; touch(batch);
          const signal = options?.signal
            ? AbortSignal.any([options.signal, task.controller.signal])
            : task.controller.signal;
          const decision = await authority.approve({ ...request, title: `[${task.provider}:${task.id}] ${request.title}` }, signal);
          if (!terminalTask(task.state)) task.state = 'running'; touch(batch);
          return decision;
        },
        control: child.engineControl,
        signal: task.controller.signal,
      });
    });
    if (!task.controller.signal.aborted) {
      task.session = { slug: result.slug, sessionId: result.sessionId };
      task.answer = String(result.reply || '').slice(0, ANSWER_MAX_CHARS);
      task.state = 'succeeded';
    }
  } catch (error) {
    if (error instanceof ChildTurnError && error.code === 'session_busy') {
      task.state = 'failed'; task.code = 'session_busy'; task.error = 'The delegated provider session identity collided with another active turn.';
    } else if (task.controller.signal.aborted || batch.controller.signal.aborted) {
      task.state = 'cancelled'; task.code = 'delegation_cancelled'; task.error = 'The delegated task was cancelled.';
    } else {
      task.state = 'failed'; task.code = (error as { code?: string })?.code || 'delegated_turn_failed';
      task.error = 'The delegated task failed. Open the child session for provider details.'.slice(0, ERROR_MAX_CHARS);
    }
  } finally {
    unregisterApprovalTurn(task.childTurnId);
    unregisterDelegatedChild(task.childTurnId);
    task.finishedAt = now(); touch(batch);
  }
}

/** Every task is listed; with many tasks each prompt preview is shorter so the card stays readable. */
function approvalBody(tasks: readonly TaskRecord[]): string {
  const preview = tasks.length > 3 ? 280 : 1000;
  const writes = tasks.filter((task) => task.access === 'write').length;
  const byProvider = new Map<string, number>();
  for (const task of tasks) byProvider.set(task.provider, (byProvider.get(task.provider) ?? 0) + 1);
  const header = tasks.length > 3
    ? `${tasks.length} tasks: ${[...byProvider].map(([provider, count]) => `${provider} ×${count}`).join(', ')}. ${writes ? `${writes} may modify the project.` : 'All read-only.'} At most ${LIMITS.maxConcurrentPerLevel} run at once.\n`
    : '';
  return header + tasks.map((task) => `- ${task.id}: ${task.provider} (${task.access})\n  ${task.prompt.slice(0, preview)}${task.prompt.length > preview ? '…' : ''}`).join('\n');
}

async function execute(authority: SessionDelegationAuthority, batch: BatchRecord): Promise<void> {
  const parentWatcher = setInterval(() => {
    if (!authority.isActive()) cancelRecord(batch);
  }, 250);
  parentWatcher.unref?.();
  try {
    const decision = await authority.approve({
      kind: 'tool',
      title: `${batch.depth > 0 ? `[subagent level ${batch.depth}] ` : ''}Run ${batch.tasks.length} delegated task${batch.tasks.length === 1 ? '' : 's'}?`,
      command: 'cortex.session_delegate_start',
      reason: 'This starts separate local provider sessions and may use provider quota or modify the current project for tasks marked write.',
      body: approvalBody(batch.tasks),
      signature: `session-delegation:${batch.id}`, source: 'provider-mcp',
    }, batch.controller.signal);
    if (decision !== 'allow') {
      batch.code = 'approval_denied'; batch.error = 'Delegation approval was denied.';
      for (const task of batch.tasks) { task.state = 'cancelled'; task.code = 'approval_denied'; task.error = batch.error; task.finishedAt = now(); }
      batch.state = 'failed'; touch(batch); return;
    }
    if (!authority.isActive()) throw new SessionDelegationError('turn_ended', 'The parent turn ended before delegation started.', 403);
    batch.state = 'running'; touch(batch);
    const reads = batch.tasks.filter((task) => task.access === 'read');
    const writes = batch.tasks.filter((task) => task.access === 'write');
    await Promise.all(reads.map((task) => runTask(authority, batch, task)));
    for (const task of writes) await runTask(authority, batch, task);
    updateBatchState(batch);
  } catch (error) {
    if (batch.controller.signal.aborted) {
      for (const task of batch.tasks) if (!terminalTask(task.state)) { task.state = 'cancelled'; task.finishedAt = now(); }
      batch.state = 'cancelled'; batch.code = 'delegation_cancelled'; batch.error = 'The delegation batch was cancelled.';
    } else {
      batch.state = 'failed'; batch.code = error instanceof SessionDelegationError ? error.code : 'delegation_failed';
      batch.error = error instanceof SessionDelegationError
        ? error.message.slice(0, ERROR_MAX_CHARS)
        : 'The delegation batch failed.';
    }
    touch(batch);
  } finally { clearInterval(parentWatcher); }
}

function cancelRecord(batch: BatchRecord, taskId?: string): void {
  if (terminalBatch(batch.state)) return;
  if (taskId) {
    const awaitingApproval = batch.state === 'awaiting_approval';
    const task = batch.tasks.find((item) => item.id === taskId);
    if (!task) throw new SessionDelegationError('task_not_found', 'Delegated task not found.', 404);
    if (!terminalTask(task.state)) {
      if (task.state === 'queued') { task.state = 'cancelled'; task.finishedAt = now(); }
      task.controller.abort('cancelled'); requestActiveTurnStop(task.childTurnId);
    }
    if (batch.tasks.every((item) => terminalTask(item.state))) updateBatchState(batch);
    else { batch.state = awaitingApproval ? 'awaiting_approval' : 'running'; touch(batch); }
    return;
  } else {
    batch.state = 'cancelling';
    batch.controller.abort('cancelled');
    for (const task of batch.tasks) if (!terminalTask(task.state)) {
      if (task.state === 'queued') { task.state = 'cancelled'; task.finishedAt = now(); }
      task.controller.abort('cancelled'); requestActiveTurnStop(task.childTurnId);
    }
  }
  updateBatchState(batch);
}

export function startDelegation(authority: SessionDelegationAuthority, clientRequestId: string, inputs: DelegationTaskInput[]) {
  if (!authority.isActive()) throw new SessionDelegationError('turn_ended', 'The authorizing turn ended.', 403);
  ensureRestored();
  prune();
  const hash = canonicalFingerprint(inputs);
  const previous = [...batches.values()].find((item) => item.owner === authority.sessionId && item.requestId === clientRequestId);
  if (previous) {
    if (previous.fingerprint !== hash) throw new SessionDelegationError('idempotency_conflict', 'This request id belongs to different delegation arguments.', 409);
    return { batch: publicBatch(previous), reused: true };
  }
  const depth = authority.depth ?? 0;
  const rootTurnId = authority.rootTurnId ?? authority.turnId;
  if (inputs.length < 1 || inputs.length > LIMITS.maxTasksPerBatch) {
    throw new SessionDelegationError('invalid_arguments', `tasks must contain 1 to ${LIMITS.maxTasksPerBatch} items.`);
  }
  if (depth >= LIMITS.maxDepth) {
    throw new SessionDelegationError('delegation_depth_exceeded', `Subagents ${depth} levels below the parent turn cannot delegate further (limit ${LIMITS.maxDepth}). Do the work in this task instead.`, 403);
  }
  const treeTasks = [...batches.values()].filter((item) => item.rootTurnId === rootTurnId).reduce((sum, item) => sum + item.tasks.length, 0);
  if (treeTasks + inputs.length > LIMITS.maxTasksPerTree) {
    throw new SessionDelegationError('delegation_tree_budget_exceeded', `This parent turn has started ${treeTasks} delegated tasks; ${LIMITS.maxTasksPerTree} is the limit across all levels.`, 429);
  }
  if (!makeRoom()) throw new SessionDelegationError('operations_full', 'The delegation receipt limit is reached.', 503);
  const createdAt = now(); const id = randomUUID();
  const batch: BatchRecord = { id, owner: authority.sessionId, requestId: clientRequestId, fingerprint: hash,
    state: 'awaiting_approval', createdAt, updatedAt: createdAt, controller: new AbortController(), revision: 0, depth, rootTurnId,
    tasks: inputs.map((task) => ({ ...task, state: 'queued', startedAt: null, finishedAt: null, controller: new AbortController(), childTurnId: `delegation:${id}:${task.id}` })) };
  batches.set(id, batch); persister().schedule(); void execute(authority, batch);
  return { batch: publicBatch(batch), message: 'Delegation queued for approval. Use session_delegate_wait, then session_delegate_read.' };
}

export async function waitDelegation(authority: SessionDelegationAuthority, batchId: unknown, waitMs: number) {
  const batch = owned(authority, batchId); const revision = batch.revision; const deadline = Date.now() + waitMs;
  while (!terminalBatch(batch.state) && batch.revision === revision && Date.now() < deadline && authority.isActive()) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(100, deadline - Date.now())));
  }
  return { batch: publicBatch(batch) };
}

export function readDelegation(authority: SessionDelegationAuthority, batchId: unknown, taskId?: string) {
  const batch = owned(authority, batchId);
  if (taskId !== undefined && !batch.tasks.some((task) => task.id === taskId)) throw new SessionDelegationError('task_not_found', 'Delegated task not found.', 404);
  return { batch: publicBatch(batch, taskId ?? true) };
}

export function cancelDelegation(authority: SessionDelegationAuthority, batchId: unknown, taskId?: string) {
  const batch = owned(authority, batchId); cancelRecord(batch, taskId); return { batch: publicBatch(batch) };
}

export function __resetSessionDelegationForTest(): void {
  for (const batch of batches.values()) cancelRecord(batch);
  batches.clear();
  globalThis.__cortexSessionDelegationTestRunner = undefined;
  globalThis.__cortexSessionDelegationRestored = true; // tests start from an empty, already-loaded store
}

/** Writes the receipts, forgets the in-memory ones and reloads them from disk, as a host restart would. */
export function __simulateSessionDelegationRestartForTest(): void {
  persister().flush();
  batches.clear();
  globalThis.__cortexSessionDelegationRestored = false;
}

export function __setSessionDelegationRunnerForTest(runner: TestRunner | undefined): void {
  globalThis.__cortexSessionDelegationTestRunner = runner;
}
