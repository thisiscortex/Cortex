import { randomUUID } from 'node:crypto';
import { requestMandatoryApproval } from '@/lib/approval-registry';
import {
  cancelCliUpdate,
  CliUpdateRequestError,
  getCliUpdateOperation,
  getInstalledCliInfo,
  startCliUpdate,
  type CliUpdateAction,
  type CliUpdateProvider,
} from '@/lib/cli-update-manager';
import { reportServerError } from '@/lib/observability/server';
import { beginFeatureRecord, featureStage, finishFeatureRecord } from '@/lib/self-debug/feature-store';
import { operationStage, type FeatureRecord } from '@/lib/self-debug/features';
import { CortexToolError, type CortexToolArguments } from './contract';
import type { EngineKind } from '@/lib/engines/types';

// `provider` is the asking chat turn's provider when the host still tracks that turn.
export interface CortexToolAuthority { sessionId: string; turnId: string; isActive: () => boolean; provider?: EngineKind }
type State = 'awaiting_approval' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'unknown';
interface Operation {
  id: string; owner: string; provider: CliUpdateProvider; action: CliUpdateAction; state: State;
  progress: number; phase: string; createdAt: string; updatedAt: string; cliOperationId?: string;
  code?: string; error?: string; diagnosticContext: FeatureRecord;
}
type Store = { operations: Map<string, Operation> };
declare global { var __cortexToolCliUpdateStore: Store | undefined; }
const store = globalThis.__cortexToolCliUpdateStore ??= { operations: new Map() };
const MAX_OPERATIONS = 64;
const terminal = (state: State) => ['succeeded', 'failed', 'cancelled', 'unknown'].includes(state);
const publicOperation = ({ owner: _owner, cliOperationId: _cliOperationId, diagnosticContext, ...operation }: Operation) => ({
  ...operation,
  ...(['failed', 'unknown'].includes(operation.state) ? { diagnosticContext } : {}),
});

function prune() {
  const cutoff = Date.now() - 60 * 60_000;
  for (const [id, operation] of store.operations) {
    if (terminal(operation.state) && Date.parse(operation.updatedAt) < cutoff) store.operations.delete(id);
  }
}

function ownedOperation(authority: CortexToolAuthority, id: unknown): Operation {
  const operation = typeof id === 'string' ? store.operations.get(id) : null;
  if (!operation || operation.owner !== authority.sessionId) {
    throw new CortexToolError('operation_unavailable', 'This session has no receipt for that CLI update. Host restart or expiry is not success.', 404);
  }
  return operation;
}

export async function startProviderCliUpdate(authority: CortexToolAuthority, args: CortexToolArguments) {
  if (!authority.isActive()) throw new CortexToolError('turn_ended', 'The authorizing turn ended.', 403);
  prune();
  const provider = args.provider as CliUpdateProvider;
  const action = args.action as CliUpdateAction;
  if ([...store.operations.values()].some((item) => !terminal(item.state))) {
    throw new CortexToolError('operation_in_progress', 'Another provider CLI update is awaiting approval or running.', 409);
  }
  if (store.operations.size >= MAX_OPERATIONS) throw new CortexToolError('operations_full', 'The CLI update receipt limit is reached. Completed receipts expire after one hour.', 503);
  const operationId = randomUUID();
  const operation: Operation = {
    id: operationId, owner: authority.sessionId, provider, action, state: 'awaiting_approval', progress: 0,
    phase: 'Awaiting approval', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    diagnosticContext: beginFeatureRecord({ feature: 'cli-update', operationId, provider }, 'cli-update'),
  };
  featureStage(operation.diagnosticContext, 'approval_requested', { provider, operationId: operation.id });
  store.operations.set(operation.id, operation);

  void (async () => {
    try {
      const info = await getInstalledCliInfo(provider);
      const decision = await requestMandatoryApproval(authority.turnId, {
        kind: 'tool',
        title: `${action === 'install' ? 'Install' : 'Update'} ${info.label}?`,
        command: `cortex.provider_cli_update ${provider} ${action}`,
        reason: 'Cortex will run the fixed vendor updater and verify the resolved executable afterward.',
        body: `Provider: ${info.label} (${provider})\nAction: ${action}\nCurrent: ${info.currentVersion || (info.installed ? 'unknown' : 'not installed')}\nLatest checked: ${info.latestVersion || 'unknown'}\nOwnership: ${info.provenance}`,
        signature: `provider-cli-update:${operation.id}`,
        source: 'provider-mcp',
      });
      if (operation.state === 'cancelled') return;
      if (decision !== 'allow') throw new CortexToolError('approval_denied', 'Not approved.', 403);
      if (!authority.isActive()) throw new CortexToolError('turn_ended', 'The authorizing turn ended before dispatch.', 403);
      const started = await startCliUpdate(provider, action);
      operation.cliOperationId = started.id;
      operation.state = 'running';
      operation.phase = started.phase;
      operation.progress = started.progress;
      operation.updatedAt = new Date().toISOString();
      featureStage(operation.diagnosticContext, operationStage(started.phase), { provider, operationId: operation.id, progress: started.progress, status: started.state });
      for (;;) {
        const current = getCliUpdateOperation(started.id);
        if (!current) {
          operation.state = 'unknown'; operation.code = 'cli_update_outcome_unknown';
          operation.error = 'The CLI update receipt disappeared before executable readback.'; break;
        }
        operation.phase = current.phase; operation.progress = current.progress; operation.updatedAt = new Date().toISOString();
        featureStage(operation.diagnosticContext, operationStage(current.phase), { provider, operationId: operation.id, progress: current.progress, status: current.state });
        if (current.state === 'success') { operation.state = 'succeeded'; break; }
        if (current.state === 'error') { operation.state = 'failed'; operation.code = 'cli_update_failed'; operation.error = 'The provider CLI updater failed executable readback.'; break; }
        if (current.state === 'cancelled') { operation.state = 'cancelled'; operation.code = 'cli_update_cancelled'; operation.error = 'The provider CLI update was cancelled.'; break; }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      finishFeatureRecord(operation.diagnosticContext, operation.state, { provider, operationId: operation.id, progress: operation.progress, code: operation.code || 'ok' });
      if (operation.state === 'failed' || operation.state === 'unknown') {
        reportServerError(new Error(operation.error), { operation: 'request', route: '/api/cortex-tools', method: 'POST', provider, code: operation.code, category: 'operational' });
      }
    } catch (error) {
      if (operation.state === 'cancelled') return;
      operation.code = error instanceof CliUpdateRequestError ? error.code : error instanceof CortexToolError ? error.code : 'cli_update_failed';
      operation.error = error instanceof CliUpdateRequestError || error instanceof CortexToolError ? error.message : 'The provider CLI update failed.';
      operation.state = 'failed';
      finishFeatureRecord(operation.diagnosticContext, 'failed', { provider, operationId: operation.id, code: operation.code });
      if (!(error instanceof CliUpdateRequestError) && operation.code !== 'approval_denied' && operation.code !== 'turn_ended') {
        reportServerError(error, { operation: 'request', route: '/api/cortex-tools', method: 'POST', provider, code: operation.code, category: 'operational' });
      }
    } finally { operation.updatedAt = new Date().toISOString(); }
  })();
  return { operation: publicOperation(operation), message: 'Queued for exact user approval. Poll provider_cli_operation_status; only succeeded confirms executable readback.' };
}

export async function readProviderCliOperation(authority: CortexToolAuthority, args: CortexToolArguments) {
  const operation = ownedOperation(authority, args.operationId);
  const initial = `${operation.state}:${operation.updatedAt}`;
  const deadline = Date.now() + Number(args.waitMs || 0);
  while (!terminal(operation.state) && `${operation.state}:${operation.updatedAt}` === initial && Date.now() < deadline && authority.isActive()) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(100, deadline - Date.now())));
  }
  return { operation: publicOperation(operation) };
}

export function cancelProviderCliUpdate(authority: CortexToolAuthority, args: CortexToolArguments) {
  const operation = ownedOperation(authority, args.operationId);
  if (!terminal(operation.state)) {
    if (operation.cliOperationId) cancelCliUpdate(operation.cliOperationId);
    operation.state = 'cancelled'; operation.phase = 'Cancelled'; operation.code = 'cli_update_cancelled';
    operation.error = 'The provider CLI update was cancelled.'; operation.updatedAt = new Date().toISOString();
    finishFeatureRecord(operation.diagnosticContext, 'cancelled', { provider: operation.provider, operationId: operation.id, code: operation.code });
  }
  return { operation: publicOperation(operation) };
}
