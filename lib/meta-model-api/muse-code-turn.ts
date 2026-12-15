import path from 'node:path';
import { MspError } from '@muse-code/sdk';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { cortexMcpSpawnSpec } from '@/lib/cortex-mcp';
import { CORTEX_CONTEXT_MCP_NAME, cortexContextGuideOnlyMcpSpawnSpec } from '@/lib/cortex-context-mcp';
import { computerControlSessionMcpSpec } from '@/lib/computer-control';
import { markMuseMcpSession } from '@/lib/native-agent-mcp';
import { cwdToSlug } from '@/lib/sessions';
import { interruptErrorFromSignal } from '@/lib/interrupt-registry';
import { stripBrowserMemory } from '@/lib/browser-memory';
import type { ApprovalRequest, RunTurnInput, RunTurnResult } from '@/lib/engines/types';
import { reviewedMuseModels, withDeadline, withMuseCodeHost } from './muse-code-host';
import { appendMuseCodeProjection, createMuseCodeProjection } from './muse-code-projection';
import { museToolName, parseMuseToolArgs as parseToolArgs } from './muse-code-items';
import { createMuseSubagentTracker, museActivityToSubagent, MUSE_UUID } from './muse-code-subagent-events';
import { claimMuseProjection, rebuildMuseProjectionFile } from './muse-code-rebuild';
import { createMuseItemCompletionQueue } from './muse-code-item-order';
import { resumedMuseTurnEnded } from './muse-code-history';
import { createMuseTurnLifecycle } from './muse-code-turn-lifecycle';

const UNADMITTED_ERRORS = new Set(['invalidParams', 'commandRejected', 'overloaded', 'backpressured', 'sessionNotFound', 'sessionNotLoaded', 'sessionInUse', 'capabilityRequired', 'inputTooLarge']);

function approvalMode(input: RunTurnInput): 'allowAll' | 'onRequest' | 'denyUnmatched' {
  if (input.permissionMode === 'plan') return 'denyUnmatched';
  if (input.permissionMode === 'full' || input.permissionMode === 'approve-all' || !input.onApproval) return 'allowAll';
  return 'onRequest';
}

function approvalRequest(input: any, cwd: string): ApprovalRequest {
  const subject = input.subject || {};
  const command = typeof subject.command === 'string' ? subject.command : undefined;
  const name = typeof input.toolName === 'string' ? input.toolName : typeof input.tool === 'string' ? input.tool : 'Muse Code tool';
  return {
    kind: subject.kind === 'shell' ? 'command' : subject.kind === 'fileAccess' ? 'file' : 'tool',
    title: name,
    ...(command ? { command } : {}),
    cwd,
    reason: typeof subject.target === 'string' ? subject.target : undefined,
    signature: `muse-code:${input.approvalId}:${input.currentRequirementId?.sourceIndex ?? 0}`,
    source: subject.kind === 'shell' ? 'provider-command' : subject.kind === 'fileAccess' ? 'provider-file' : 'provider-permission',
  };
}

// A loaded Muse runtime rejects a different construction-time MCP override.
// Keep its existing session MCPs. A new pooled connection needs fresh one-use
// handoffs when it loads this session.
const managementHost = globalThis as typeof globalThis & { __cortexMuseManagementConnections?: WeakMap<object, Set<string>> };
const managementConnections = managementHost.__cortexMuseManagementConnections ??= new WeakMap<object, Set<string>>();

export async function runMuseCodeTurn(input: RunTurnInput, existingProjection: string | null): Promise<RunTurnResult> {
  const cwd = path.resolve(input.cwd || process.cwd());
  const visiblePrompt = stripBrowserMemory(input.prompt);
  if (input.signal?.aborted) throw interruptErrorFromSignal(input.signal);
  // Muse Code owns its credential and agent loop. Never pass Cortex's API key,
  // proxy capability, or a user-supplied executable into this process.
  let releaseDeferred = false;
  const releaseExisting = existingProjection ? claimMuseProjection(existingProjection) : () => {};
  try {
  const hostProfile = input.messengerPolicy
    ? input.messengerPolicy.scope === 'contact' ? 'messenger-contact' : 'messenger-company'
    : 'interactive';
  return await withMuseCodeHost(cwd, async (host) => {
    const selectedModel = input.model || undefined;
    const catalog = await withDeadline(host.connection.request('model/list', {}), 15_000);
    const availableModels = reviewedMuseModels(catalog.models);
    if (!availableModels.length) {
      throw Object.assign(new Error('Sign in to Muse Code with your Meta Account, then try again.'), {
        status: 409, code: 'muse_login_required',
      });
    }
    if (selectedModel && !availableModels.some((model) => model.id === selectedModel)) {
      throw Object.assign(new Error('Choose a Muse Code model available to this account.'), { status: 409, code: 'meta_model_unavailable' });
    }
    const stamp = Date.now().toString(16).padStart(12, '0');
    const random = randomUUID().replaceAll('-', '');
    const intendedSessionId = input.sessionId || `${stamp.slice(0,8)}-${stamp.slice(8)}-7${random.slice(13,16)}-a${random.slice(17,20)}-${random.slice(20)}`;
    let boundSessions = managementConnections.get(host.connection);
    if (!boundSessions) { boundSessions = new Set(); managementConnections.set(host.connection, boundSessions); }
    const shouldBindSessionMcps = !boundSessions.has(intendedSessionId);
    const management = shouldBindSessionMcps && input.cortexContext && input.approvalTurnId ? cortexMcpSpawnSpec({
      ...input.cortexContext, sessionId: intendedSessionId, approvalTurnId: input.approvalTurnId, mcpManagementOnly: true,
    }) : null;
    // Guide-only reader so the capability index in stable guidance resolves to
    // a real tool. It exposes list_capabilities/read_capability only — no
    // memory mutation, no question routing, no action authority.
    const guideOnlyContext = shouldBindSessionMcps && input.cortexContext && input.approvalTurnId
      ? cortexContextGuideOnlyMcpSpawnSpec(input.cortexContext)
      : null;
    const computerIdentity = shouldBindSessionMcps && input.computerControl && input.sessionIdentity ? {
      provider: 'meta' as const,
      slug: input.sessionIdentity.slug,
      sessionId: intendedSessionId,
    } : null;
    const computer = computerIdentity ? computerControlSessionMcpSpec(
      intendedSessionId,
      computerIdentity,
      { enableCuaMutation: input.computerControlCuaMutation },
    ) : null;
    const mcpServers = {
      ...(management ? { cortex_mcp_management: {
        transport: 'stdio' as const, command: management.nodeBin, args: management.args, env: management.env,
      } } : {}),
      ...(guideOnlyContext ? { [CORTEX_CONTEXT_MCP_NAME]: {
        transport: 'stdio' as const, command: guideOnlyContext.nodeBin, args: [guideOnlyContext.serverPath], env: guideOnlyContext.env,
      } } : {}),
      ...(computer ? { computer_control: {
        transport: 'stdio' as const, command: computer.nodeBin, args: computer.args, env: computer.env,
      } } : {}),
    };
    const config = Object.keys(mcpServers).length ? { mcpServers } : undefined;
    const session = input.sessionId
      // Metadata only: Cortex renders its own projection, so paging Muse's
      // history back over stdio on every turn is pure overhead.
      ? await withDeadline(host.connection.command('session/resume', { sessionId: input.sessionId, excludeItems: true, ...(config ? { config } : {}) }, { maxAttempts: 1 }), 30_000)
      : await withDeadline(host.connection.command('session/start', {
        workspaceRoot: cwd,
        sessionId: intendedSessionId,
        ...(config ? { config } : {}),
        providerId: 'meta',
        approvalMode: approvalMode(input),
        ...(selectedModel ? { modelId: selectedModel } : {}),
      }, { maxAttempts: 1 }), 30_000);
    const sessionInfo = session.session as { sessionId?: unknown; workspaceRoot?: unknown; modelId?: unknown; status?: unknown; activeTurnId?: unknown } | undefined;
    const sessionId = sessionInfo?.sessionId;
    if (typeof sessionId !== 'string' || !MUSE_UUID.test(sessionId)) throw new Error('Muse Code did not return a session id.');
    if (config && sessionId !== intendedSessionId) throw new Error('Muse session MCP identity mismatch.');
    if (config) boundSessions.add(sessionId);
    markMuseMcpSession(sessionId);
    if (input.sessionId && (typeof sessionInfo?.workspaceRoot !== 'string'
      || canonicalDirectory(sessionInfo.workspaceRoot) !== canonicalDirectory(cwd))) {
      throw Object.assign(new Error('This Muse Code session belongs to another working directory.'), { status: 409, code: 'muse_workspace_mismatch' });
    }
    if (input.sessionId && (sessionInfo?.status === 'running' || (typeof sessionInfo?.activeTurnId === 'string' && sessionInfo.activeTurnId))
      && !await resumedMuseTurnEnded(host.connection, sessionId, sessionInfo.activeTurnId)) {
      throw Object.assign(new Error('This Muse Code session already has an active turn.'), { status: 409, code: 'muse_session_busy' });
    }
    if (input.sessionId && selectedModel && selectedModel !== sessionInfo?.modelId) {
      await withDeadline(host.connection.command('session/setModel', {
        sessionId, model: { modelId: selectedModel },
      }, { maxAttempts: 1 }), 15_000);
    }
    const effectiveModel = selectedModel || (typeof sessionInfo?.modelId === 'string' ? sessionInfo.modelId : undefined);
    const projection = existingProjection || createMuseCodeProjection(sessionId, cwd);
    const releaseProjection = existingProjection ? () => {} : claimMuseProjection(projection);
    try {
    const lifecycle = createMuseTurnLifecycle(host);
    let projectedContent = false;
    let gapObserved = false;
    let acceptingEvents = true;
    const subagentActivity = createMuseSubagentTracker();
    const projectSubagent = (item: any) => {
      const activity = subagentActivity(item);
      if (!activity) return;
      writeResponseItem({ item: activity });
      input.onEvent?.({ type: 'subagent', agent: museActivityToSubagent(activity, item.recordedAt || new Date().toISOString()) });
    };
    const removeEmptyProjection = () => {
      if (!existingProjection && !projectedContent) {
        try { fs.unlinkSync(projection); } catch { /* Muse's own log remains authoritative. */ }
      }
    };
    input.control?.onSessionIdentified?.(sessionId);
    input.control?.onSessionResumable?.(sessionId);

    let providerTurnId = '';
    let reply = '';
    let terminal: any = null;
    let projectedTurnId = '';
    const finishProjection = (completed: boolean) => {
      if (!projectedTurnId) return;
      appendMuseCodeProjection(projection, 'event_msg', {
        type: completed ? 'task_complete' : 'turn_aborted', turn_id: projectedTurnId,
      });
      projectedTurnId = '';
    };
    let approvalFailure: Error | null = null;
    let streamFailure: Error | null = null;
    const itemKinds = new Map<string, string>();
    const itemText = new Map<string, string>();
    let resolveTerminal: ((value: any) => void) | undefined;
    const done = new Promise<any>((resolve) => { resolveTerminal = resolve; });
    const pendingApprovals = new Set<Promise<unknown>>();
    const decidedApprovalStages = new Set<string>();
    const approvalPrompts = new Map<string, AbortController>();
    const resolvedApprovals = new Set<string>();
    const withdrawPrompts = () => {
      for (const prompt of approvalPrompts.values()) prompt.abort();
      approvalPrompts.clear();
    };
    let replyCommitted = false;
    let pendingAgentText: string | null = null;
    let pendingAgentIdentity: { turn_id?: string; item_id?: string } = {};
    const afterAgent: Array<Record<string, unknown>> = [];
    const writeResponseItem = (payload: Record<string, unknown>) => {
      if (pendingAgentText !== null) afterAgent.push(payload);
      else appendMuseCodeProjection(projection, 'response_item', payload);
    };
    const flushAgentMessage = (phase: 'commentary' | 'final_answer') => {
      if (pendingAgentText === null) return;
      const text = pendingAgentText;
      pendingAgentText = null;
      if (phase === 'final_answer') reply = text;
      appendMuseCodeProjection(projection, 'response_item', {
        type: 'message', role: 'assistant', phase, model: effectiveModel, ...pendingAgentIdentity,
        content: [{ type: 'output_text', text }],
      });
      for (const payload of afterAgent.splice(0)) appendMuseCodeProjection(projection, 'response_item', payload);
    };
    const projectionItems = createMuseItemCompletionQueue((item) => {
      // Only the turn's last agent message is its answer; hold each one until
      // a later agent message proves it was commentary. Trailing work stays
      // ordered, but must not demote the last answer or erase the done reply.
      // Reminder children report after the answer and are not agent work.
      if (item.kind === 'userMessage') flushAgentMessage('final_answer');
      if (item.kind === 'userMessage') {
        projectedContent = true;
        writeResponseItem({
          type: 'message', role: 'user', content: [{ type: 'input_text', text: item.steered ? stripBrowserMemory(item.displayText ?? item.text ?? '') : (item.displayText !== undefined ? stripBrowserMemory(item.displayText) : visiblePrompt) }],
        });
      } else if (item.kind === 'agentMessage') {
        projectedContent = true;
        replyCommitted = true;
        const finalText = typeof item.text === 'string' ? item.text : '';
        flushAgentMessage('commentary');
        pendingAgentText = finalText;
        pendingAgentIdentity = { turn_id: typeof item.turnId === 'string' ? item.turnId : providerTurnId, item_id: item.itemId };
      } else if (item.kind === 'reasoning') {
        const summary = Array.isArray(item.summary) ? item.summary.filter((part: unknown) => typeof part === 'string').join('\n\n') : '';
        const text = (summary || (typeof item.text === 'string' ? item.text : '') || itemText.get(item.itemId) || '').trim();
        if (text) writeResponseItem({ type: 'reasoning', summary: [{ type: 'summary_text', text }] });
      } else if (item.kind === 'toolCall') {
        writeResponseItem({
          type: 'function_call', name: museToolName(item), call_id: item.callId || item.itemId,
          arguments: typeof item.args === 'string' ? item.args : JSON.stringify(item.args || {}),
          turn_id: item.turnId || providerTurnId, item_id: item.itemId,
        });
      }
      if (item.kind === 'toolCall' || item.kind === 'subagent') projectSubagent(item);
    });
    let reviewAnnounced = false;
    const handleApproval = (params: any) => {
      if (resolvedApprovals.has(params.approvalId)) return;
      const stageKey = `${params.approvalId}:${params.currentRequirementId?.sourceIndex ?? 0}`;
      if (decidedApprovalStages.has(stageKey)) return;
      decidedApprovalStages.add(stageKey);
      // An updated requirement replaces only this approval's previous card.
      approvalPrompts.get(params.approvalId)?.abort();
      const prompt = new AbortController();
      approvalPrompts.set(params.approvalId, prompt);
      const task = (async () => {
        let decision;
        try {
          decision = input.onApproval
            ? await input.onApproval(approvalRequest(params, cwd), { signal: prompt.signal }) : 'deny';
        } finally {
          if (approvalPrompts.get(params.approvalId) === prompt) approvalPrompts.delete(params.approvalId);
        }
        // The registry returns deny on withdrawal. Never submit that synthetic decision.
        if (prompt.signal.aborted || !acceptingEvents || input.signal?.aborted) return;
        const choices = Array.isArray(params.availableChoices) ? params.availableChoices : [];
        const choice = decision === 'allow_always'
          ? choices.find((value: any) => value.decision === 'approvedForSession' && value.scope === 'session')
            || choices.find((value: any) => value.decision === 'approved' && value.scope === 'once')
          : decision === 'allow'
            ? choices.find((value: any) => value.decision === 'approved' && value.scope === 'once')
            : choices.find((value: any) => value.decision === 'denied' || value.decision === 'abort');
        if (!choice) throw new Error('Muse Code did not offer the requested approval choice.');
        try {
          await withDeadline(host.connection.command('approval/decide', {
            sessionId,
            approvalId: params.approvalId,
            requirementId: params.currentRequirementId,
            choiceId: choice.choiceId,
            feedback: null,
          }, { maxAttempts: 1 }), 15_000);
        } catch (error) {
          // Muse's own reviewer can resolve an approval before Cortex answers.
          // A one-time grant suffices for this action even when the user
          // requested a session grant. Never retry to widen the recorded scope.
          if (!(error instanceof MspError)) throw error;
          const resolution = error.data.resolution;
          if (error.kind !== 'approvalAlreadyResolved'
            || typeof params.approvalId !== 'string' || !params.approvalId
            || error.data.approvalId !== params.approvalId
            || (error.data.sessionId !== undefined && error.data.sessionId !== sessionId)
            || (choice.decision !== 'approved' && choice.decision !== 'approvedForSession')
            || !resolution || typeof resolution !== 'object'
            || !('decision' in resolution)
            || (resolution.decision !== choice.decision && resolution.decision !== 'approved')) throw error;
        }
      })().catch((error) => {
        if (prompt.signal.aborted || !acceptingEvents) return;
        approvalFailure = error instanceof Error ? error : new Error('Muse Code approval failed.');
        if (providerTurnId) {
          void host.connection.command('turn/interrupt', { sessionId, turnId: providerTurnId }, { maxAttempts: 1 }).catch(() => undefined);
        }
        resolveTerminal?.({ terminal: 'failed', error: { kind: 'approvalError' } });
      });
      pendingApprovals.add(task);
      void task.finally(() => pendingApprovals.delete(task)).catch(() => undefined);
    };
    const unlisten = host.listen(sessionId, {
      async onServerRequest(request) {
        if (request.method !== 'approval/request') throw new Error(`Unsupported Muse Code request: ${request.method}`);
        // Presentation receipt only. The decision is the separate, idempotent
        // approval/decide command after Cortex's approval UI answers.
        return {};
      },
      onNotification(notification) {
      try {
      const params: any = notification.params;
      if (!params) return;
      if (notification.method === 'turn/completed') {
        if (providerTurnId && params.turnId !== providerTurnId) return;
        lifecycle.terminalObserved();
        terminal = params;
        if (!acceptingEvents) finishProjection(params.terminal === 'completed');
      }
      if (!acceptingEvents) {
        if (notification.method === 'turn/started' && typeof params.turnId === 'string') {
          providerTurnId = params.turnId;
          void host.connection.command('turn/interrupt', { sessionId, turnId: providerTurnId }, { maxAttempts: 1 }).catch(() => undefined);
        }
        return;
      }
      if (notification.method === 'view/gap') { gapObserved = true; return; }
      if (notification.method === 'approval/resolved') {
        if (params.sessionId === sessionId && params.turnId === providerTurnId
          && typeof params.approvalId === 'string' && params.approvalId) {
          resolvedApprovals.add(params.approvalId);
          approvalPrompts.get(params.approvalId)?.abort();
        }
        return;
      }
      if (notification.method === 'approval/requested' || notification.method === 'approval/updated') {
        handleApproval(params);
        return;
      }
      if (notification.method === 'turn/started') {
        providerTurnId = params.turnId;
        appendMuseCodeProjection(projection, 'event_msg', { type: 'task_started', turn_id: params.turnId, model: effectiveModel });
        projectedTurnId = params.turnId;
      } else if (notification.method === 'item/started') {
        const item = params.item;
        if (!item?.itemId) return;
        itemKinds.set(item.itemId, item.kind);
        projectionItems.started(item);
        if (item.kind === 'subagent') projectSubagent(item);
        if (item.kind === 'agentMessage') input.onEvent?.({ type: 'message' });
        if (item.kind === 'toolCall') {
          input.onEvent?.({ type: 'tool', name: museToolName(item), id: item.itemId,
            input: parseToolArgs(item.args) });
        }
        // Muse's blocking goal/verify reminders review the reply before the
        // turn ends. The reply is already visible; say why the turn continues.
        if (item.kind === 'reminderChild' && replyCommitted && !reviewAnnounced) {
          reviewAnnounced = true;
          input.onEvent?.({ type: 'tool', name: 'Muse Code is checking its work', id: item.itemId });
        }
      } else if (notification.method === 'item/updated') {
        if (params.item?.kind === 'subagent') projectSubagent(params.item);
      } else if (notification.method === 'item/delta') {
        const kind = itemKinds.get(params.itemId);
        if (kind === 'agentMessage' && (!params.field || params.field === 'text') && typeof params.delta === 'string') {
          itemText.set(params.itemId, (itemText.get(params.itemId) || '') + params.delta);
          input.onDelta?.(params.delta);
        } else if (kind === 'reasoning' && typeof params.delta === 'string') {
          itemText.set(params.itemId, (itemText.get(params.itemId) || '') + params.delta);
          input.onEvent?.({ type: 'thinking', text: params.delta, blockId: params.itemId });
        }
      } else if (notification.method === 'item/completed') {
        const item = params.item;
        if (!item) return;
        // Complete streamed text immediately; only durable projection waits for
        // earlier in-flight items, so a late tool cannot move below the answer.
        if (item.kind === 'agentMessage') {
          replyCommitted = true;
          const finalText = typeof item.text === 'string' ? item.text : '';
          const streamed = itemText.get(item.itemId) || '';
          if (finalText.startsWith(streamed) && finalText.length > streamed.length) input.onDelta?.(finalText.slice(streamed.length));
        }
        projectionItems.completed(item.kind === 'reasoning' && !item.text
          ? { ...item, text: itemText.get(item.itemId) || '' } : item);
        itemKinds.delete(item.itemId);
        itemText.delete(item.itemId);
      } else if (notification.method === 'session/contextUsage') {
        // The shape Cortex's context meter already reads from Codex rollouts.
        if (Number.isFinite(params.usedTokens)) {
          appendMuseCodeProjection(projection, 'event_msg', { type: 'token_count', info: {
            last_token_usage: { total_tokens: params.usedTokens },
            ...(Number.isFinite(params.windowTokens) ? { model_context_window: params.windowTokens } : {}),
          } });
        }
      } else if (notification.method === 'turn/completed') {
        if (projectionItems.incomplete) gapObserved = true;
        flushAgentMessage('final_answer');
        finishProjection(params.terminal === 'completed');
        resolveTerminal?.(params);
      }
      } catch (error) {
        streamFailure = error instanceof Error ? error : new Error('Muse Code stream handling failed.');
        resolveTerminal?.({ terminal: 'failed', error: { kind: 'projectionError' } });
      }
      },
    });

    const recover = async (error: unknown) => {
      acceptingEvents = false;
      if (!lifecycle.isSettled) {
        try { await withDeadline(host.connection.command('turn/interrupt', { sessionId, ...(providerTurnId ? { turnId: providerTurnId } : {}) }, { maxAttempts: 1 }), 3_000); } catch { /* A host exit settles independently. */ }
      }
      await lifecycle.waitSettled(1_000);
      const repair = async () => {
        unlisten();
        // Host exit may have no terminal notification. Close the projected turn
        // before a fallible history read, only after the lease has settled.
        try { finishProjection(terminal?.terminal === 'completed'); } catch { /* Retry via full repair below. */ }
        try { await rebuildMuseProjectionFile(projection, { ownsWriter: true, knownStopped: true }); }
        catch (recoveryError) {
          if (error && typeof error === 'object') Object.assign(error, { projectionRecoveryFailed: true, projectionRecoveryError: recoveryError instanceof Error ? recoveryError.message : 'Muse projection repair failed.' });
        }
      };
      if (lifecycle.isSettled) await repair();
      else {
        // Interrupt ACK is only admission. Retain this exact host, listener and
        // writer guard until the real terminal event; other workspaces proceed.
        releaseDeferred = true;
        if (error && typeof error === 'object') Object.assign(error, { projectionRecoveryPending: true });
        lifecycle.deferCleanup(async () => { try { await repair(); } finally { releaseProjection(); releaseExisting(); } });
      }
    };

    try {
      const submitted = await withDeadline(host.connection.command('turn/start', {
        sessionId,
        displayText: visiblePrompt,
        input: [{ type: 'text', text: input.systemPrompt
          ? `${input.systemPrompt}\n\n${input.prompt}` : input.prompt }],
        ...(input.reasoning ? { reasoningEffort: input.reasoning } : {}),
      }, { maxAttempts: 1 }), 30_000);
      if (typeof submitted.turnId !== 'string' || !submitted.turnId) throw new Error('Muse Code did not return a turn id.');
      if (submitted.disposition !== 'started' && submitted.disposition !== 'queued') {
        throw Object.assign(new Error('Muse Code did not start a separate turn.'), { status: 409, code: 'muse_turn_not_started' });
      }
      providerTurnId = submitted.turnId;
    } catch (error) {
      if (((error instanceof MspError && UNADMITTED_ERRORS.has(error.kind)) || (error as any)?.code === 'muse_turn_not_started') && !projectedContent && !providerTurnId) {
        lifecycle.terminalObserved();
        acceptingEvents = false;
        unlisten();
        removeEmptyProjection();
      } else await recover(error);
      throw error;
    }
    const target = {
      threadId: sessionId,
      providerTurnId,
      steer: async ({ message }: { clientMessageId: string; message: string }) => {
        await host.connection.command('turn/steer', {
          sessionId, expectedTurnId: providerTurnId, input: [{ type: 'text', text: message }],
        }, { maxAttempts: 1 });
      },
    };
    input.control?.onNativeSteerReady?.(target);
    let abortTimer: ReturnType<typeof setTimeout> | undefined;
    const interrupt = () => {
      void host.connection.command('turn/interrupt', { sessionId, turnId: providerTurnId }, { maxAttempts: 1 }).catch(() => undefined);
      abortTimer ??= setTimeout(() => resolveTerminal?.({ terminal: 'cancelled' }), 15_000);
    };
    input.signal?.addEventListener('abort', interrupt, { once: true });
    if (input.signal?.aborted) interrupt();
    try {
      // A live tool or approval can outlast any wall-clock budget. Stop and host exit still settle this wait.
      await Promise.race([
        done,
        host.exited.then(() => { throw Object.assign(new Error('Muse Code exited before completing the turn.'), { status: 503, code: 'muse_host_exited' }); }),
      ]);
      // A stopped turn must not wait indefinitely for an unanswered UI approval.
      withdrawPrompts();
      if (terminal?.terminal === 'completed' && !input.signal?.aborted) await withDeadline(Promise.allSettled(pendingApprovals), 15_000);
      if (approvalFailure) throw approvalFailure;
      if (streamFailure) throw streamFailure;
      if (input.signal?.aborted || terminal?.terminal === 'cancelled') throw interruptErrorFromSignal(input.signal);
      if (terminal?.terminal !== 'completed') {
        throw Object.assign(new Error('Muse Code could not finish this turn. Check the Muse Code login or usage limit.'), {
          status: 502,
          code: terminal?.error?.kind === 'authRequired' ? 'muse_login_required' : 'muse_turn_failed',
        });
      }
      if (gapObserved) {
        acceptingEvents = false;
        unlisten();
        await rebuildMuseProjectionFile(projection, { ownsWriter: true });
      }
      return { slug: cwdToSlug(cwd), sessionId, reply, model: effectiveModel };
    } catch (error) {
      if (!terminal || gapObserved || streamFailure || projectedTurnId) await recover(error);
      if (releaseDeferred && input.signal?.aborted) throw Object.assign(new Error('Muse Code has not confirmed Stop yet. This session remains busy while it finishes stopping.'), { status: 503, code: 'muse_stop_unconfirmed', projectionRecoveryPending: true });
      throw error;
    } finally {
      acceptingEvents = false;
      withdrawPrompts();
      if (!releaseDeferred) unlisten();
      input.signal?.removeEventListener('abort', interrupt);
      if (abortTimer) clearTimeout(abortTimer);
      input.control?.onNativeSteerClosed?.(target);
    }
    } finally { if (!releaseDeferred) releaseProjection(); }
  }, hostProfile);
  } finally { if (!releaseDeferred) releaseExisting(); }
}

function canonicalDirectory(value: string): string | null {
  try { return fs.realpathSync(value); } catch { return null; }
}
