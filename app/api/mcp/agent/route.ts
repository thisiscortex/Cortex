import { NextResponse } from 'next/server';
import { handoffWindowForTurn, requestMandatoryApproval } from '@/lib/approval-registry';
import { internalBrowserCapabilitySessionId } from '@/lib/internal-browser-capability';
import {
  MCP_AGENT_SUPPORTED_PROVIDERS,
  MCP_AGENT_TOOL_NAMES,
  McpAgentToolError,
  cancelPendingMcpChange,
  claimPendingMcpChangeForCard,
  claimPendingMcpChangeForChat,
  createMcpChangeSummary,
  mcpAgentBackend,
  mcpAvailabilityNote,
  parseMcpAgentArguments,
  preparePendingMcpChange,
  redactMcpCliError,
  redactMcpServer,
  type McpPendingChange,
  type PendingMcpChange,
} from '@/lib/mcp-agent-management';
import { activeTurnSnapshot, controllableTurnIdForSession } from '@/lib/turn-control-registry';
import { realtimeCallSessionId } from '@/lib/cortex-turn-authority';
import { isMuseMcpSession } from '@/lib/native-agent-mcp';
import type { EngineKind } from '@/lib/engines/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };
const MAX_BODY_BYTES = 8 * 1024;

async function readEnvelope(request: Request): Promise<{ tool: string; args: unknown }> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
    throw new McpAgentToolError('invalid_content_type', 'Content-Type must be application/json.', 415);
  }
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) {
    throw new McpAgentToolError('request_too_large', 'Request is too large.', 413);
  }
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw new McpAgentToolError('invalid_json', 'Invalid JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new McpAgentToolError('invalid_arguments', 'Body must be an object.');
  }
  const { tool, arguments: args, ...extra } = body as Record<string, unknown>;
  if (Object.keys(extra).length || typeof tool !== 'string' || !MCP_AGENT_TOOL_NAMES.has(tool as any)) {
    throw new McpAgentToolError('invalid_arguments', 'Unknown MCP management tool or envelope field.');
  }
  return { tool, args: args ?? {} };
}

function failure(error: McpAgentToolError): Response {
  return NextResponse.json(
    { ok: false, code: error.code, message: error.message },
    { status: error.status, headers },
  );
}

function assertSupported(provider: EngineKind): void {
  if (!MCP_AGENT_SUPPORTED_PROVIDERS.has(provider)) {
    throw new McpAgentToolError(
      'unsupported_provider',
      'Agent MCP management is supported for Claude, Codex, Antigravity and Meta/Muse chats only.',
      422,
    );
  }
}

function secretValues(pending: PendingMcpChange): string[] {
  return pending.change.op === 'add' ? Object.values(pending.change.input.env ?? {}) : [];
}

async function refreshed(provider: PendingMcpChange['provider'], runtime?: 'muse') {
  return (await mcpAgentBackend().list(provider, { refresh: true, runtime })).map(redactMcpServer);
}

function assertTurnStillOwnsSession(turnId: string, sessionId: string): void {
  const current = activeTurnSnapshot(turnId);
  if (!current || current.stopRequested || current.sessionId !== sessionId) {
    throw new McpAgentToolError('turn_ended', 'The active turn ended before the MCP change could run.', 409);
  }
}

async function applyPending(pending: PendingMcpChange, turnId: string) {
  assertTurnStillOwnsSession(turnId, pending.sessionId);
  try {
    if (pending.change.op === 'add') mcpAgentBackend().add(pending.provider, pending.change.input, pending.runtime);
    else mcpAgentBackend().remove(pending.provider, pending.change.name, pending.runtime);
  } catch (error) {
    const redacted = redactMcpCliError(error, secretValues(pending));
    throw new McpAgentToolError('mcp_change_failed', redacted.message, 400);
  }
  const servers = await refreshed(pending.provider, pending.runtime);
  const changedName = pending.change.op === 'add' ? pending.change.input.name : pending.change.name;
  const needsAuth = servers.some((server) => server.name === changedName && server.status === 'needs_auth');
  const note = [
    mcpAvailabilityNote(pending.provider, pending.runtime),
    ...(needsAuth ? ['This server still needs sign-in. Finish authentication from the /mcp modal.'] : []),
  ].join(' ');
  return { ok: true, servers, note };
}

function confirmationRequired(pending: PendingMcpChange, summary: ReturnType<typeof createMcpChangeSummary>): McpAgentToolError & { payload?: unknown } {
  const error = new McpAgentToolError(
    'confirmation_required',
    'A user reply is required before this MCP change can run.',
    409,
  ) as McpAgentToolError & { payload?: unknown };
  error.payload = { pendingId: pending.id, summary, expiresAt: pending.expiresAt };
  return error;
}

function pendingFailure(error: McpAgentToolError & { payload?: unknown }): Response {
  const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {};
  return NextResponse.json(
    { ok: false, code: error.code, message: error.message, ...payload },
    { status: error.status, headers },
  );
}

export async function POST(request: Request) {
  try {
    const origin = new URL(request.url).origin;
    let turnId = request.headers.get('X-Cortex-Turn-Id') || '';
    const capability = request.headers.get('X-Cortex-Capability') || '';
    const ownerSessionId = internalBrowserCapabilitySessionId(capability, origin);
    if (request.headers.get('X-Cortex-Muse-Management') === '1') {
      if (!ownerSessionId || !isMuseMcpSession(ownerSessionId)) throw new McpAgentToolError('mcp_capability_invalid', 'Muse management requires a Muse-owned session.', 403);
      turnId = controllableTurnIdForSession('meta', ownerSessionId) || '';
    }
    const { tool, args: rawArgs } = await readEnvelope(request);
    // A voice executor names its call's approval id, not its turn; listing may find the turn by the call's session.
    // Voice executor turns are registered without a project slug.
    const voiceSessionId = tool === 'mcp_list' && ownerSessionId ? realtimeCallSessionId(turnId, ownerSessionId) : null;
    if (voiceSessionId) {
      turnId = [...MCP_AGENT_SUPPORTED_PROVIDERS]
        .map((kind) => controllableTurnIdForSession(kind, voiceSessionId)).find(Boolean) || '';
    }
    const snapshot = turnId ? activeTurnSnapshot(turnId) : null;
    if (!ownerSessionId || !snapshot || snapshot.stopRequested || (!voiceSessionId && !snapshot.slug) || !snapshot.sessionId
      || (voiceSessionId || ownerSessionId) !== snapshot.sessionId) {
      throw new McpAgentToolError(
        'mcp_capability_invalid',
        'MCP management requires an active typed Cortex session turn.',
        403,
      );
    }
    const { provider, sessionId } = snapshot;
    const runtime = provider === 'meta' && isMuseMcpSession(sessionId) ? 'muse' as const : undefined;
    assertSupported(provider);
    const args = parseMcpAgentArguments(tool, rawArgs) as any;

    if (tool === 'mcp_list') {
      const servers = await mcpAgentBackend().list(provider, { refresh: args.refresh === true, runtime });
      return NextResponse.json({ ok: true, provider, servers: servers.map(redactMcpServer) }, { headers });
    }

    if (tool === 'mcp_cancel') {
      if (!cancelPendingMcpChange(args.pendingId, sessionId, provider)) {
        throw new McpAgentToolError('pending_not_found', 'The pending MCP change was not found for this session.', 404);
      }
      return NextResponse.json({ ok: true, cancelled: true }, { headers });
    }

    if (tool === 'mcp_confirm') {
      const pending = claimPendingMcpChangeForChat({
        pendingId: args.pendingId,
        sessionId,
        provider,
        turnStartedAt: snapshot.startedAt,
        initiatedByUser: snapshot.initiatedByUser,
      });
      return NextResponse.json(await applyPending(pending, turnId), { headers });
    }

    const existing = await mcpAgentBackend().list(provider, { refresh: true, runtime });
    let change: McpPendingChange;
    if (tool === 'mcp_add') {
      if (['cortex', 'cortex_mcp_management'].includes(args.name.toLowerCase())) throw new McpAgentToolError('protected_server', 'This MCP name is reserved for Cortex.', 409);
      if ((provider === 'antigravity' || runtime === 'muse') && args.transport === 'http' && Object.keys(args.env || {}).length) throw new McpAgentToolError('invalid_arguments', 'Native HTTP MCP entries do not accept process environment variables.', 422);
      if (existing.some((server) => server.name === args.name)) {
        throw new McpAgentToolError('server_exists', `An MCP server named "${args.name}" already exists.`, 409);
      }
      change = { op: 'add', input: args };
    } else {
      if (['cortex', 'cortex_mcp_management'].includes(args.name.toLowerCase())) {
        throw new McpAgentToolError('protected_server', 'The Cortex MCP cannot remove itself.', 409);
      }
      const target = existing.find((server) => server.name === args.name);
      if (!target) throw new McpAgentToolError('server_not_found', `MCP server "${args.name}" was not found.`, 404);
      if (target.managedBy === 'claude.ai') {
        throw new McpAgentToolError(
          'server_managed_elsewhere',
          `MCP server "${args.name}" is managed by claude.ai and must be changed there.`,
          409,
        );
      }
      if (!target.removable) {
        const owner = target.pluginId ? ` Use plugin ${target.pluginId} instead.` : '';
        throw new McpAgentToolError('server_not_removable', `MCP server "${args.name}" is not directly removable.${owner}`, 409);
      }
      change = { op: 'remove', name: args.name };
    }

    const pending = preparePendingMcpChange({ provider, sessionId, change, runtime });
    const summary = createMcpChangeSummary(provider, change, runtime);
    if (!handoffWindowForTurn(turnId)) throw confirmationRequired(pending, summary);

    const body = summary.env.length
      ? ['Environment:', ...summary.env.map(({ key, value }) => `• ${key}: ${value}`)].join('\n')
      : undefined;
    const decision = await requestMandatoryApproval(turnId, {
      kind: 'tool',
      title: summary.title,
      command: summary.target,
      reason: summary.scope,
      body,
      signature: `mcp:${provider}:${change.op}:${change.op === 'add' ? change.input.name : change.name}:${pending.hash}`,
      source: 'provider-mcp',
      availableDecisions: ['allow', 'deny', 'reply_in_chat'],
    }, { signal: request.signal });
    if (decision === 'reply_in_chat') throw confirmationRequired(pending, summary);
    if (decision !== 'allow') {
      cancelPendingMcpChange(pending.id, sessionId, provider);
      throw new McpAgentToolError('approval_denied', 'The user declined. No MCP configuration changed.', 403);
    }
    const claimed = claimPendingMcpChangeForCard(pending.id, sessionId, provider);
    return NextResponse.json(await applyPending(claimed, turnId), { headers });
  } catch (error) {
    if (error instanceof McpAgentToolError) {
      return 'payload' in error ? pendingFailure(error as McpAgentToolError & { payload?: unknown }) : failure(error);
    }
    return NextResponse.json(
      { ok: false, code: 'mcp_tool_failed', message: 'The MCP management request failed.' },
      { status: 500, headers },
    );
  }
}
