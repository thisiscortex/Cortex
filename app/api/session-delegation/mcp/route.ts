import { NextResponse } from 'next/server';
import { internalBrowserCapabilitySessionId } from '@/lib/internal-browser-capability';
import { activeTurnSnapshot } from '@/lib/turn-control-registry';
import { approvalTurnPermissionMode, requestApproval, requestMandatoryApproval } from '@/lib/approval-registry';
import { resolveSessionDirectory } from '@/lib/engines/session-directory';
import { getEngine, normalizeEngineKind } from '@/lib/engines';
import {
  cancelDelegation, readDelegation, SessionDelegationError, startDelegation, waitDelegation,
  type SessionDelegationAuthority,
} from '@/lib/session-delegation/service';
import type { DelegationTaskInput } from '@/lib/session-delegation/types';
import { DELEGATION_LIMITS as LIMITS } from '@/lib/session-delegation/limits';
import { delegatedChild } from '@/lib/session-delegation/children';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };
const TOOLS = ['session_delegate_start', 'session_delegate_wait', 'session_delegate_read', 'session_delegate_cancel'] as const;

async function boundedBody(request: Request): Promise<unknown> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
    throw new SessionDelegationError('invalid_content_type', 'Content-Type must be application/json.', 415);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new SessionDelegationError('invalid_request', 'A JSON body is required.');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > LIMITS.maxRequestBytes) { await reader.cancel(); throw new SessionDelegationError('request_too_large', 'Delegation request is too large.', 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new SessionDelegationError('invalid_json', 'Invalid JSON.'); }
}
function exactObject(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SessionDelegationError('invalid_arguments', 'Arguments must be an object.');
  const result = value as Record<string, unknown>;
  if (Object.keys(result).some((key) => !fields.includes(key))) throw new SessionDelegationError('invalid_arguments', 'Unexpected delegation argument.');
  return result;
}

function parseTasks(value: unknown): DelegationTaskInput[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > LIMITS.maxTasksPerBatch) throw new SessionDelegationError('invalid_arguments', `tasks must contain 1 to ${LIMITS.maxTasksPerBatch} items.`);
  const ids = new Set<string>();
  return value.map((raw) => {
    const item = exactObject(raw, ['id', 'provider', 'prompt', 'access']);
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const provider = normalizeEngineKind(typeof item.provider === 'string' ? item.provider : null);
    const prompt = typeof item.prompt === 'string' ? item.prompt.trim() : '';
    const access = item.access === undefined ? 'read' : item.access;
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(id) || ids.has(id)) throw new SessionDelegationError('invalid_arguments', 'Task ids must be unique safe names of at most 64 characters.');
    if (!provider) throw new SessionDelegationError('invalid_arguments', 'Each task requires a local provider. Use antigravity for the local Gemini-backed provider.');
    if (!prompt || prompt.length > LIMITS.maxPromptChars) throw new SessionDelegationError('invalid_arguments', `Each task prompt must contain 1–${LIMITS.maxPromptChars.toLocaleString('en-US')} characters.`);
    if (access !== 'read' && access !== 'write') throw new SessionDelegationError('invalid_arguments', 'Task access must be read or write.');
    ids.add(id); return { id, provider, prompt, access };
  });
}

function validateEnvelope(body: unknown): { tool: typeof TOOLS[number]; args: Record<string, unknown> } {
  const envelope = exactObject(body, ['tool', 'arguments']);
  if (typeof envelope.tool !== 'string' || !(TOOLS as readonly string[]).includes(envelope.tool)) throw new SessionDelegationError('invalid_arguments', 'Unknown delegation tool.');
  const tool = envelope.tool as typeof TOOLS[number];
  const fields = tool === 'session_delegate_start' ? ['clientRequestId', 'tasks']
    : tool === 'session_delegate_wait' ? ['batchId', 'waitMs']
      : tool === 'session_delegate_cancel' || tool === 'session_delegate_read' ? ['batchId', 'taskId'] : ['batchId'];
  return { tool, args: exactObject(envelope.arguments, fields) };
}

function stringArg(args: Record<string, unknown>, name: string): string {
  if (typeof args[name] !== 'string' || !String(args[name]).trim()) throw new SessionDelegationError('invalid_arguments', `${name} is required.`);
  return String(args[name]).trim();
}

export async function POST(request: Request) {
  try {
    const origin = new URL(request.url).origin;
    const turnId = request.headers.get('X-Cortex-Turn-Id') || '';
    const capability = request.headers.get('X-Cortex-Capability') || '';
    const ownerSessionId = internalBrowserCapabilitySessionId(capability, origin);
    const child = delegatedChild(turnId);
    let authority: SessionDelegationAuthority;
    if (child) {
      // A subagent delegating further: it is identified by its own turn id, and
      // its approvals appear on the parent turn that owns the whole tree.
      if (!ownerSessionId || ownerSessionId !== child.turnId || !child.isActive() || child.origin !== origin) {
        throw new SessionDelegationError('delegation_capability_invalid', 'Delegation requires an active delegated subagent turn.', 403);
      }
      authority = {
        sessionId: child.turnId, turnId: child.turnId, origin, cwd: child.cwd, permissionMode: child.permissionMode,
        depth: child.depth, rootTurnId: child.rootTurnId, isActive: child.isActive,
        approve: async (approval, signal) => {
          const decision = approval.signature.startsWith('session-delegation:')
            ? await requestMandatoryApproval(child.turnId, approval, { signal })
            : await requestApproval(child.turnId, approval, { signal });
          return decision === 'allow' || decision === 'allow_always' ? 'allow' : 'deny';
        },
      };
    } else {
      const snapshot = turnId ? activeTurnSnapshot(turnId) : null;
      if (!ownerSessionId || !snapshot || snapshot.stopRequested || !snapshot.resumable || !snapshot.slug || !snapshot.sessionId
        || ownerSessionId !== snapshot.sessionId) {
        throw new SessionDelegationError('delegation_capability_invalid', 'Delegation requires an active resumable typed Cortex session.', 403);
      }
      const resolved = resolveSessionDirectory(snapshot.provider, snapshot.slug, snapshot.sessionId);
      const cwd = resolved.cwd || getEngine(snapshot.provider).getProjectDirectory?.(snapshot.slug) || null;
      if (!cwd) throw new SessionDelegationError('delegation_cwd_unavailable', 'The parent session working directory is unavailable.', 409);
      const mode = approvalTurnPermissionMode(turnId);
      if (!mode) throw new SessionDelegationError('delegation_capability_invalid', 'The parent approval turn is unavailable.', 403);
      authority = {
        sessionId: ownerSessionId, turnId, origin, cwd, permissionMode: mode,
        isActive: () => {
          const current = activeTurnSnapshot(turnId);
          return !!current && !current.stopRequested && current.sessionId === snapshot.sessionId;
        },
        approve: async (approval, signal) => {
          const decision = approval.signature.startsWith('session-delegation:')
            ? await requestMandatoryApproval(turnId, approval, { signal })
            : await requestApproval(turnId, approval, { signal });
          return decision === 'allow' || decision === 'allow_always' ? 'allow' : 'deny';
        },
      };
    }
    const { tool, args } = validateEnvelope(await boundedBody(request));
    let result: unknown;
    if (tool === 'session_delegate_start') {
      const clientRequestId = stringArg(args, 'clientRequestId');
      if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,255}$/.test(clientRequestId)) throw new SessionDelegationError('invalid_arguments', 'clientRequestId is invalid.');
      result = startDelegation(authority, clientRequestId, parseTasks(args.tasks));
    } else if (tool === 'session_delegate_wait') {
      const waitMs = args.waitMs === undefined ? 25_000 : Number(args.waitMs);
      if (!Number.isSafeInteger(waitMs) || waitMs < 0 || waitMs > 25_000) throw new SessionDelegationError('invalid_arguments', 'waitMs must be 0–25000.');
      result = await waitDelegation(authority, stringArg(args, 'batchId'), waitMs);
    } else if (tool === 'session_delegate_read') {
      result = readDelegation(authority, stringArg(args, 'batchId'), args.taskId === undefined ? undefined : stringArg(args, 'taskId'));
    } else {
      result = cancelDelegation(authority, stringArg(args, 'batchId'), args.taskId === undefined ? undefined : stringArg(args, 'taskId'));
    }
    const payload = { ok: true, ...result as Record<string, unknown> };
    if (Buffer.byteLength(JSON.stringify(payload)) > LIMITS.maxResponseBytes) throw new SessionDelegationError('response_too_large', 'Delegation response exceeds the MCP response budget. Read tasks one at a time with taskId.', 413);
    return NextResponse.json(payload, { headers });
  } catch (error) {
    return NextResponse.json({ ok: false,
      code: error instanceof SessionDelegationError ? error.code : 'delegation_tool_failed',
      error: error instanceof SessionDelegationError ? error.message : 'The delegation request failed.' },
    { status: error instanceof SessionDelegationError ? error.status : 500, headers });
  }
}
