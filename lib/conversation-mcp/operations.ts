import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { requestMandatoryApproval } from '../approval-registry';
import { reportServerError } from '../observability/server';
import { sanitizeConversationToolValue } from '../session-export';
import { beginFeatureRecord, featureStage, finishFeatureRecord } from '../self-debug/feature-store';
import type { FeatureRecord } from '../self-debug/features';
import { conversationRoute, queryRoute } from './backend';
import { ConversationMcpError, type Arguments, type ConversationAuthority } from './contract';
import { createConversationSession } from './create';

interface Operation {
  id: string; tool: string; owner: string; requestId: string; fingerprint: string; lock: string;
  state: 'awaiting_approval' | 'running' | 'succeeded' | 'failed' | 'unknown';
  createdAt: string; updatedAt: string; result?: unknown; code?: string; error?: string;
  diagnosticContext?: FeatureRecord;
}
const operations = new Map<string, Operation>();
const MAX_OPERATIONS = 128;
const RETENTION_MS = 60 * 60_000;
const APPROVAL_TITLES: Record<string, string> = {
  fork_create: 'Prepare this conversation fork?', conversation_import: 'Import this web conversation into a local project?',
  merge_create: 'Stage child conversation turns for the parent?', merge_discard: 'Discard this pending conversation merge?', session_create: 'Create a new session and send this message?',
};
const terminal = (operation: Operation) => operation.state === 'succeeded' || operation.state === 'failed';
const publicOperation = ({ owner, requestId, fingerprint, lock, diagnosticContext, ...value }: Operation) => ({ ...value,
  ...(['failed', 'unknown'].includes(value.state) && diagnosticContext ? { diagnosticContext } : {}) });
const fingerprint = (value: unknown): string => {
  const canonical = (item: any): any => Array.isArray(item) ? item.map(canonical) : item && typeof item === 'object'
    ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, canonical(item[key])])) : item;
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
};

async function perform(origin: string, tool: string, args: Arguments) {
  if (tool === 'session_create') return createConversationSession(args);
  if (tool === 'fork_create') {
    const { clientRequestId, ...body } = args;
    const receipt = await conversationRoute(origin, '/api/session-forks', { ...body, clientRequestId });
    if (typeof receipt.forkId !== 'string') throw new ConversationMcpError('outcome_unknown', 'No canonical fork id was returned.', 502);
    const state = await conversationRoute(origin, `/api/session-forks/${encodeURIComponent(receipt.forkId)}`).catch(() => { throw new ConversationMcpError('outcome_unknown', 'The fork was dispatched but readback is unavailable.', 503); });
    if (state.forkId !== receipt.forkId || !['ready_draft', 'adopted', 'reconciliation_required'].includes(state.state)
      || state.source?.provider !== args.sourceProvider || state.source?.slug !== args.sourceSlug || state.source?.sessionId !== args.sourceSessionId) throw new ConversationMcpError('outcome_unknown', 'The fork readback did not match the requested source.', 502);
    return { ...receipt, state: state.state, message: 'The fork draft is prepared. No child turn was started by this tool.' };
  }
  if (tool === 'conversation_import') {
    const { clientRequestId, ...body } = args;
    const receipt = await conversationRoute(origin, '/api/conversation-projects/import', body);
    if (typeof receipt.projectPath !== 'string' || !path.isAbsolute(receipt.projectPath) || !receipt.archive?.completeness || !receipt.report
      || receipt.archive.source?.provider !== args.source || receipt.archive.source?.conversationId !== args.conversationId) throw new ConversationMcpError('outcome_unknown', 'The import receipt did not match the requested source.', 502);
    if (args.targetDirectory && path.resolve(receipt.projectPath) !== path.resolve(args.targetDirectory)
      || args.parentDirectory && path.dirname(path.resolve(receipt.projectPath)) !== path.resolve(args.parentDirectory)) throw new ConversationMcpError('outcome_unknown', 'The imported directory did not match the requested destination.', 502);
    return receipt;
  }
  if (tool === 'merge_create') {
    const receipt = await conversationRoute(origin, `/api/session-forks/${encodeURIComponent(args.forkId)}/merge`, {});
    if (typeof receipt.mergeId !== 'string' || !receipt.parent?.provider || !receipt.parent?.sessionId || !Number.isSafeInteger(receipt.turnCount)) throw new ConversationMcpError('outcome_unknown', 'No canonical merge receipt was returned.', 502);
    const data = await conversationRoute(origin, queryRoute('/api/session-merges', { provider: receipt.parent.provider, sessionId: receipt.parent.sessionId })).catch(() => { throw new ConversationMcpError('outcome_unknown', 'The staged merge readback is unavailable.', 503); });
    const pending = data.merges?.some((entry: any) => entry.mergeId === receipt.mergeId && entry.forkId === args.forkId);
    const consumed = data.history?.some((entry: any) => entry.mergeId === receipt.mergeId);
    if (!pending && !consumed) throw new ConversationMcpError('outcome_unknown', 'The merge did not match pending or consumed readback.', 502);
    return { ...receipt, state: pending ? 'pending' : 'consumed', message: pending
      ? 'Staged for the next parent turn; not yet consumed. No Git operation was performed.'
      : 'The parent has already consumed this staged merge. No Git operation was performed.' };
  }
  const route = queryRoute('/api/session-merges', { provider: args.provider, sessionId: args.conversationId, forkId: args.forkId });
  await conversationRoute(origin, route, undefined, 'DELETE');
  const readback = await conversationRoute(origin, queryRoute('/api/session-merges', { provider: args.provider, sessionId: args.conversationId })).catch(() => { throw new ConversationMcpError('outcome_unknown', 'The discard readback is unavailable.', 503); });
  if (!Array.isArray(readback.merges) || readback.merges.some((entry: any) => entry.forkId === args.forkId)) throw new ConversationMcpError('outcome_unknown', 'The pending merge is still present or unreadable.', 502);
  return { discarded: true, forkId: args.forkId, message: 'No pending merge remains. Consumed history and project files are unchanged.' };
}

export function startConversationOperation(authority: ConversationAuthority, tool: string, args: Arguments) {
  if (!authority.isActive()) throw new ConversationMcpError('turn_ended', 'The authorizing turn ended.', 403);
  for (const operation of operations.values()) if (terminal(operation) && Date.now() - Date.parse(operation.updatedAt) > RETENTION_MS) operations.delete(operation.id);
  const hash = fingerprint({ tool, args });
  const previous = [...operations.values()].find((operation) => operation.owner === authority.sessionId && operation.requestId === args.clientRequestId);
  if (previous) {
    if (previous.fingerprint !== hash) throw new ConversationMcpError('idempotency_conflict', 'This request id already belongs to different arguments.', 409);
    return { operation: publicOperation(previous), reused: true };
  }
  const lock = tool === 'conversation_import' ? `import:${path.resolve(args.targetDirectory || args.parentDirectory)}`
    : tool === 'session_create' ? `create:${args.clientRequestId}`
    : tool === 'fork_create' ? `fork:${args.sourceProvider}:${args.sourceSessionId}:${args.targetProvider}` : `merge:${args.forkId}`;
  if ([...operations.values()].some((operation) => operation.lock === lock && !terminal(operation))) throw new ConversationMcpError('operation_in_progress', 'This target already has a pending or unknown operation. Inspect its receipt first.', 409);
  if (operations.size >= MAX_OPERATIONS) throw new ConversationMcpError('operations_full', 'The host operation receipt limit is reached. Completed receipts expire after one hour.', 503);
  const operation: Operation = { id: randomUUID(), owner: authority.sessionId, requestId: args.clientRequestId, fingerprint: hash, lock, tool, state: 'awaiting_approval', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  if (tool === 'fork_create') {
    operation.diagnosticContext = beginFeatureRecord({ feature: 'session-operation', operationId: operation.id,
      provider: args.sourceProvider, slug: args.sourceSlug, sessionId: args.sourceSessionId }, 'session-fork');
    featureStage(operation.diagnosticContext, 'approval_requested', { provider: args.sourceProvider, targetProvider: args.targetProvider, mode: 'fork' });
  }
  operations.set(operation.id, operation);
  void (async () => {
    try {
      const decision = await requestMandatoryApproval(authority.turnId, {
        kind: 'tool', title: APPROVAL_TITLES[tool], command: `cortex.${tool}`, reason: 'Run the existing Cortex conversation workflow for these exact source and destination arguments.',
        body: JSON.stringify(args, null, 2), signature: `conversation:${operation.id}`, source: 'provider-mcp',
      });
      if (decision !== 'allow') throw new ConversationMcpError('approval_denied', 'Not approved.', 403);
      if (!authority.isActive()) throw new ConversationMcpError('turn_ended', 'The authorizing turn ended before dispatch.', 403);
      operation.state = 'running'; operation.updatedAt = new Date().toISOString();
      if (operation.diagnosticContext) featureStage(operation.diagnosticContext, 'source_resolved', {
        provider: args.sourceProvider, targetProvider: args.targetProvider });
      operation.result = sanitizeConversationToolValue(await perform(authority.origin, tool, args));
      operation.state = 'succeeded';
      if (operation.diagnosticContext) {
        featureStage(operation.diagnosticContext, 'archive_prepared', { provider: args.sourceProvider, targetProvider: args.targetProvider });
        finishFeatureRecord(operation.diagnosticContext, 'succeeded');
      }
    } catch (error) {
      operation.code = error instanceof ConversationMcpError ? error.code : 'operation_failed';
      operation.error = error instanceof ConversationMcpError ? error.message : 'The conversation operation failed.';
      operation.state = operation.code === 'outcome_unknown' ? 'unknown' : 'failed';
      if (operation.diagnosticContext) {
        finishFeatureRecord(operation.diagnosticContext, operation.state, { code: operation.code });
        if (['outcome_unknown', 'operation_failed', 'fork_prepare_failed', 'fork_source_unavailable'].includes(operation.code)) {
          reportServerError(error, { operation: 'request', route: '/api/conversation-mcp', method: 'POST',
            provider: args.sourceProvider, code: operation.code, category: 'operational' });
        }
      }
    } finally { operation.updatedAt = new Date().toISOString(); }
  })();
  return { operation: publicOperation(operation), message: 'Queued for exact approval. Poll conversation_operation_status; only succeeded confirms the documented result.' };
}

export async function readConversationOperation(authority: ConversationAuthority, args: Arguments) {
  const operation = operations.get(args.operationId);
  if (!operation || operation.owner !== authority.sessionId) throw new ConversationMcpError('operation_unavailable', 'This session has no receipt for that operation. Host restart/expiry loses receipts; this is not success.', 404);
  const initial = `${operation.state}:${operation.updatedAt}`;
  const deadline = Date.now() + (args.waitMs ?? 0);
  while (!terminal(operation) && operation.state !== 'unknown' && `${operation.state}:${operation.updatedAt}` === initial && Date.now() < deadline && authority.isActive()) await new Promise((resolve) => setTimeout(resolve, Math.min(100, deadline - Date.now())));
  return { operation: publicOperation(operation) };
}
