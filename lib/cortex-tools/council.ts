import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { requestMandatoryApproval } from '@/lib/approval-registry';
import { resolveCouncilRoster, type CouncilSelection } from '@/lib/council/config';
import { cleanupCouncilSessions, runFullCouncil, type CouncilRunContext } from '@/lib/council/run';
import { createReceiptPersister, loadReceiptRecords, type ReceiptPersister } from '@/lib/child-turn/receipts';
import type { CouncilResult, CouncilStreamEvent } from '@/lib/council/types';
import { buildCouncilUiHtml } from '@/lib/council/ui';
import type { EngineKind } from '@/lib/engines/types';
import { reportServerError } from '@/lib/observability/server';
import { beginFeatureRecord, featureStage, finishFeatureRecord } from '@/lib/self-debug/feature-store';
import type { FeatureRecord } from '@/lib/self-debug/features';
import { CortexToolError, type CortexToolArguments } from './contract';
import type { CortexToolAuthority } from './cli-update';

type State = 'awaiting_approval' | 'running' | 'succeeded' | 'failed' | 'cancelled';
interface Operation {
  id: string; owner: string; requestId?: string; fingerprint?: string; state: State; phase: string; progress: number; createdAt: string; updatedAt: string;
  question?: string; roster?: Array<{ id: string; provider: EngineKind; model: string }>; chairman?: { id: string; provider: EngineKind; model: string };
  result?: ReturnType<typeof boundedResult>; code?: string; error?: string; controller: AbortController; diagnosticContext: FeatureRecord;
}
type Store = { operations: Map<string, Operation> };
declare global {
  var __cortexToolCouncilStore: Store | undefined;
  var __cortexToolCouncilRestored: boolean | undefined;
  var __cortexToolCouncilPersister: ReceiptPersister | undefined;
}
const store = globalThis.__cortexToolCouncilStore ??= { operations: new Map() };
const MAX_OPERATIONS = 32;
const RETENTION_MS = 7 * 24 * 60 * 60_000;
const RECEIPT_NAME = 'council-operations';
const RECEIPT_VERSION = 1;
// The run only dispatches while the authorizing turn is alive, so an agent that ends its turn while it waits for approval loses the run.
const COUNCIL_KEEP_POLLING = 'Not finished. Keep your turn open and call council_operation_status again with waitMs 25000 until the state is succeeded, failed or cancelled. The run is abandoned if your turn ends first, including while it still awaits the user\'s approval.';
const terminal = (state: State) => ['succeeded', 'failed', 'cancelled'].includes(state);
const publicOperation = ({ owner: _owner, requestId: _requestId, fingerprint: _fingerprint, controller: _controller, diagnosticContext, ...operation }: Operation) => ({
  ...operation,
  ...(['failed'].includes(operation.state) ? { diagnosticContext } : {}),
});


/** What survives a restart: no controller, no diagnostics handle. */
interface PersistedOperation {
  id: string; owner: string; requestId?: string; fingerprint?: string; state: State; phase: string; progress: number;
  createdAt: string; updatedAt: string; question?: string; roster?: Operation['roster']; chairman?: Operation['chairman'];
  result?: Operation['result']; code?: string; error?: string;
}
const STATES: readonly State[] = ['awaiting_approval', 'running', 'succeeded', 'failed', 'cancelled'];
const RESTART_MESSAGE = 'Cortex restarted while this Council run was in progress, so its result was not recorded. Start it again if it is still needed.';

function persister(): ReceiptPersister {
  return globalThis.__cortexToolCouncilPersister ??= createReceiptPersister<PersistedOperation>(RECEIPT_NAME, RECEIPT_VERSION, () => [...store.operations.values()].map((operation) => ({
    id: operation.id, owner: operation.owner, state: operation.state, phase: operation.phase, progress: operation.progress,
    createdAt: operation.createdAt, updatedAt: operation.updatedAt,
    ...(operation.requestId ? { requestId: operation.requestId } : {}), ...(operation.fingerprint ? { fingerprint: operation.fingerprint } : {}),
    ...(operation.question ? { question: operation.question } : {}),
    ...(operation.roster ? { roster: operation.roster } : {}), ...(operation.chairman ? { chairman: operation.chairman } : {}),
    ...(operation.result ? { result: operation.result } : {}), ...(operation.code ? { code: operation.code } : {}),
    ...(operation.error ? { error: operation.error } : {}),
  })));
}
const persist = () => persister().schedule();

/** Loads receipts once per process; a run that was in flight is marked failed `host_restarted`, never succeeded. */
function ensureRestored() {
  if (globalThis.__cortexToolCouncilRestored) return;
  globalThis.__cortexToolCouncilRestored = true;
  for (const record of loadReceiptRecords<PersistedOperation>(RECEIPT_NAME, RECEIPT_VERSION) ?? []) {
    if (!record || typeof record.id !== 'string' || typeof record.owner !== 'string' || !STATES.includes(record.state) || store.operations.has(record.id)) continue;
    const diagnosticContext = beginFeatureRecord({ feature: 'council-run', operationId: record.id }, 'council-run');
    const operation: Operation = { ...record, controller: new AbortController(), diagnosticContext };
    if (!terminal(operation.state)) {
      operation.state = 'failed'; operation.phase = 'Failed'; operation.code = 'host_restarted'; operation.error = RESTART_MESSAGE;
      operation.updatedAt = new Date().toISOString();
    }
    if (operation.state === 'failed') finishFeatureRecord(diagnosticContext, 'failed', { operationId: operation.id, code: operation.code ?? 'council_run_failed', progress: operation.progress });
    store.operations.set(operation.id, operation);
  }
}

/** Writes the receipts, forgets the in-memory ones and reloads them, as a host restart would. */
export function __simulateCouncilRestartForTest(): void {
  persister().flush();
  store.operations.clear();
  globalThis.__cortexToolCouncilRestored = false;
}

function selection(args: CortexToolArguments): CouncilSelection | undefined {
  if (!Array.isArray(args.members)) return undefined;
  return {
    members: args.members.map((member) => ({ provider: (member as { provider: EngineKind }).provider,
      ...((member as { model?: string }).model ? { model: (member as { model: string }).model } : {}) })),
    chairman: typeof args.chairman === 'string' ? args.chairman as EngineKind : undefined,
  };
}

// Order-independent digest of the arguments that decide what a run does.
function councilFingerprint(args: CortexToolArguments): string {
  const members = Array.isArray(args.members)
    ? args.members.map((member) => `${(member as { provider: string }).provider}:${(member as { model?: string }).model ?? ''}`).sort()
    : [];
  return createHash('sha256').update(JSON.stringify({ query: String(args.query), members, chairman: args.chairman ?? null })).digest('hex');
}

/** `sessionProvider` is the asking chat's provider: it sits on the council and chairs it unless `chairman` names another. */
export async function previewCouncil(args: CortexToolArguments, sessionProvider?: EngineKind) {
  const roster = await resolveCouncilRoster(selection(args), { sessionProvider });
  return {
    members: roster.members.map(({ id, provider, model }) => ({ id, provider, model })),
    chairman: { id: roster.chairman.id, provider: roster.chairman.provider, model: roster.chairman.model },
  };
}

function prune() {
  const cutoff = Date.now() - RETENTION_MS;
  for (const [id, operation] of store.operations) if (terminal(operation.state) && Date.parse(operation.updatedAt) < cutoff) store.operations.delete(id);
}

/** Frees room by dropping the oldest finished receipt. False when every receipt is still active. */
function makeRoom(): boolean {
  while (store.operations.size >= MAX_OPERATIONS) {
    let oldest: Operation | null = null;
    for (const operation of store.operations.values()) if (terminal(operation.state) && (!oldest || operation.updatedAt < oldest.updatedAt)) oldest = operation;
    if (!oldest) return false;
    store.operations.delete(oldest.id);
  }
  return true;
}

function owned(authority: CortexToolAuthority, id: unknown): Operation {
  ensureRestored();
  const operation = typeof id === 'string' ? store.operations.get(id) : null;
  if (!operation || operation.owner !== authority.sessionId) throw new CortexToolError('operation_unavailable', 'This session has no receipt for that Council run (never started here, or expired). A missing receipt is not success.', 404);
  return operation;
}

export function startCouncil(authority: CortexToolAuthority, args: CortexToolArguments) {
  if (!authority.isActive()) throw new CortexToolError('turn_ended', 'The authorizing turn ended.', 403);
  ensureRestored();
  prune();
  const requestId = typeof args.clientRequestId === 'string' ? args.clientRequestId : undefined;
  const fingerprint = requestId ? councilFingerprint(args) : undefined;
  if (requestId) {
    // A replay must be answered before the busy check: the original run is usually still the busy one.
    const previous = [...store.operations.values()].find((operation) => operation.owner === authority.sessionId && operation.requestId === requestId);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new CortexToolError('idempotency_conflict', 'This clientRequestId belongs to different Council arguments.', 409);
      return { operation: publicOperation(previous), reused: true, message: 'Existing Council run for this clientRequestId. Poll council_operation_status; only succeeded confirms the chairman result.' };
    }
  }
  if ([...store.operations.values()].some((operation) => !terminal(operation.state))) throw new CortexToolError('council_busy', 'Another Council run is awaiting approval or running.', 409);
  if (!makeRoom()) throw new CortexToolError('operations_full', 'Too many Council runs are active at once.', 503);
  const id = randomUUID();
  const operation: Operation = {
    id, owner: authority.sessionId, requestId, fingerprint, state: 'awaiting_approval', phase: 'Resolving roster', progress: 0, question: String(args.query),
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), controller: new AbortController(),
    diagnosticContext: beginFeatureRecord({ feature: 'council-run', operationId: id }, 'council-run'),
  };
  featureStage(operation.diagnosticContext, 'approval_requested', { operationId: id, progress: 0 });
  store.operations.set(id, operation); persist();
  void runCouncilOperation(authority, operation, String(args.query), selection(args));
  return { operation: publicOperation(operation), message: COUNCIL_KEEP_POLLING };
}

async function runCouncilOperation(authority: CortexToolAuthority, operation: Operation, query: string, requested?: CouncilSelection) {
  let ctx: CouncilRunContext | null = null;
  try {
    const roster = await resolveCouncilRoster(requested, { sessionProvider: authority.provider });
    operation.roster = roster.members.map(({ id, provider, model }) => ({ id, provider, model }));
    operation.chairman = { id: roster.chairman.id, provider: roster.chairman.provider, model: roster.chairman.model };
    operation.phase = 'Awaiting approval'; operation.updatedAt = new Date().toISOString(); persist();
    const decision = await requestMandatoryApproval(authority.turnId, {
      kind: 'tool', title: 'Run this AI Council?', command: 'cortex.council_run',
      reason: 'Each selected provider will answer, blind-rank the answers, and the chairman will synthesize a final response. This spends provider quota.',
      body: `Question:\n${query}\n\nMembers:\n${operation.roster.map((member) => `- ${member.provider}: ${member.model}`).join('\n')}\nChairman: ${operation.chairman.provider}: ${operation.chairman.model}`,
      signature: `council:${operation.id}`, source: 'provider-mcp',
    });
    if (operation.state === 'cancelled') return;
    if (decision !== 'allow') throw new CortexToolError('approval_denied', 'Not approved.', 403);
    if (!authority.isActive()) throw new CortexToolError('turn_ended', 'The authorizing turn ended before dispatch.', 403);
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-council-'));
    try { fs.chmodSync(cwd, 0o700); } catch { /* best effort */ }
    ctx = { cwd, signal: operation.controller.signal, emit: (event) => councilProgress(operation, event), createdSessions: [] };
    operation.state = 'running'; operation.phase = 'Collecting member answers'; operation.progress = 5; operation.updatedAt = new Date().toISOString(); persist();
    featureStage(operation.diagnosticContext, 'operation', { operationId: operation.id, progress: 5, status: 'running' });
    operation.result = boundedResult(await runFullCouncil(query, roster, ctx));
    operation.state = 'succeeded'; operation.phase = 'Complete'; operation.progress = 100;
    finishFeatureRecord(operation.diagnosticContext, 'succeeded', { operationId: operation.id, progress: 100, code: 'ok' });
  } catch (error) {
    if (operation.controller.signal.aborted || operation.state === 'cancelled') {
      operation.state = 'cancelled'; operation.phase = 'Cancelled'; operation.code = 'council_cancelled'; operation.error = 'The Council run was cancelled.';
      finishFeatureRecord(operation.diagnosticContext, 'cancelled', { operationId: operation.id, code: operation.code });
    } else {
      operation.state = 'failed'; operation.phase = 'Failed'; operation.code = error instanceof CortexToolError ? error.code : 'council_run_failed';
      operation.error = error instanceof CortexToolError ? error.message : 'The Council run failed.';
      finishFeatureRecord(operation.diagnosticContext, 'failed', { operationId: operation.id, code: operation.code, progress: operation.progress });
      if (operation.code !== 'approval_denied' && operation.code !== 'turn_ended') {
        reportServerError(error, { operation: 'request', route: '/api/cortex-tools', method: 'POST', code: operation.code, category: 'operational' });
      }
    }
  } finally {
    if (ctx) {
      cleanupCouncilSessions(ctx.createdSessions);
      try { fs.rmSync(ctx.cwd, { recursive: true, force: true }); } catch { /* best effort */ }
    }
    operation.updatedAt = new Date().toISOString(); persist();
  }
}

function councilProgress(operation: Operation, event: CouncilStreamEvent) {
  if (event.type === 'stage1_done') { operation.phase = 'Collecting member answers'; operation.progress = Math.max(operation.progress, 35); }
  else if (event.type === 'stage2_done') { operation.phase = 'Ranking answers'; operation.progress = 70; }
  else if (event.type === 'stage3_done') { operation.phase = 'Synthesizing chairman answer'; operation.progress = 95; }
  else return;
  operation.updatedAt = new Date().toISOString(); persist();
  featureStage(operation.diagnosticContext, 'operation', { operationId: operation.id, progress: operation.progress, status: operation.phase });
}

function boundedResult(result: CouncilResult) {
  return {
    stage1: result.stage1.slice(0, 7).map((item) => ({ ...item, response: item.response.slice(0, 8000) })),
    stage2: result.stage2.slice(0, 7).map((item) => ({ ...item, ranking: item.ranking.slice(0, 4000), parsedRanking: item.parsedRanking.slice(0, 7) })),
    stage3: { ...result.stage3, response: result.stage3.response.slice(0, 24000) },
    metadata: { labelToMemberId: result.metadata.labelToMemberId, aggregateRankings: result.metadata.aggregateRankings.slice(0, 7) },
  };
}

export async function readCouncilOperation(authority: CortexToolAuthority, args: CortexToolArguments) {
  const operation = owned(authority, args.operationId);
  const initial = `${operation.state}:${operation.updatedAt}`;
  const deadline = Date.now() + Number(args.waitMs || 0);
  while (!terminal(operation.state) && `${operation.state}:${operation.updatedAt}` === initial && Date.now() < deadline && authority.isActive()) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(100, deadline - Date.now())));
  }
  const pending = !terminal(operation.state);
  const ui = councilUi(operation);
  return {
    operation: publicOperation(operation),
    ...(pending ? { message: COUNCIL_KEEP_POLLING } : {}),
    ...(ui ? { ui } : {}),
  };
}

/**
 * The Council page for a succeeded run (answers, rankings, flow). The Cortex MCP server lifts `ui` out of
 * the JSON into a `ui://` resource block, which the chat renders in place.
 */
function councilUi(operation: Operation): { uri: string; html: string } | null {
  if (operation.state !== 'succeeded' || !operation.result || !operation.roster || !operation.chairman) return null;
  const { result } = operation;
  return {
    uri: `ui://cortex/council/${operation.id}`,
    html: buildCouncilUiHtml({
      operationId: operation.id,
      question: operation.question,
      roster: operation.roster,
      chairman: operation.chairman,
      answers: result.stage1.map((item) => ({ memberId: item.memberId, response: item.response })),
      critiques: result.stage2.map((item) => ({ memberId: item.memberId, provider: item.provider, model: item.model, ranking: item.ranking })),
      labelToMemberId: result.metadata.labelToMemberId,
      aggregateRankings: result.metadata.aggregateRankings,
    }),
  };
}

export function cancelCouncil(authority: CortexToolAuthority, args: CortexToolArguments) {
  const operation = owned(authority, args.operationId);
  if (!terminal(operation.state)) {
    operation.state = 'cancelled'; operation.controller.abort(); operation.phase = 'Cancelling'; operation.code = 'council_cancelled';
    operation.updatedAt = new Date().toISOString(); persist();
  }
  return { operation: publicOperation(operation) };
}
