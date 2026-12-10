import { NextResponse } from 'next/server';
import { requestMandatoryApproval } from '@/lib/approval-registry';
import { assertSafeAppId } from '@/lib/appstore/fs';
import { HOST_TOKEN_HEADER, currentHostGrant, tokenMatches } from '@/lib/appstore/host-bridge/auth';
import { isCodexAppApprovalReference, resolveCodexAppApprovalReference } from '@/lib/codex-session-leases';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_ARGUMENT_CHARS = 8_000;
const TOOL = /^[A-Za-z0-9_.:-]{1,160}$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{16,100}$/;
const TURN_ID = /^[A-Za-z0-9._:-]{1,512}$/;

/**
 * An installed app asks the user through the in-chat permission card of the
 * turn it is running in. It needs the `approvals:request` permission and proves
 * it with the per-launch host token it was spawned with, so a page or another
 * process cannot raise a card in the name of an app.
 *
 * The request is always mandatory: it ignores Full/approve-all mode and never
 * remembers an "always allow", because an app uses this for changes the user
 * must look at each time. Denial, a missing turn or an error all answer deny.
 */
export async function POST(req: Request) {
  if (!isLocalRequest(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const appId = typeof body.appId === 'string' ? body.appId : '';
  try { assertSafeAppId(appId, 'app id'); } catch { return NextResponse.json({ error: 'Invalid approval request' }, { status: 400 }); }

  const grant = currentHostGrant(appId);
  const supplied = req.headers.get(HOST_TOKEN_HEADER) ?? '';
  if (!grant || !tokenMatches(grant.token, supplied)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  if (!grant.permissions.includes('approvals:request')) {
    return NextResponse.json({ error: 'This app did not declare approvals:request.', code: 'permission_denied' }, { status: 403 });
  }

  const turnId = typeof body.turnId === 'string' ? body.turnId : '';
  const tool = typeof body.tool === 'string' ? body.tool : '';
  const requestId = typeof body.requestId === 'string' ? body.requestId : '';
  const args = body.arguments;
  if (!TURN_ID.test(turnId) || !TOOL.test(tool) || !REQUEST_ID.test(requestId) || !args || typeof args !== 'object' || Array.isArray(args)) {
    return NextResponse.json({ error: 'Invalid approval request' }, { status: 400 });
  }
  const rendered = JSON.stringify(args, null, 2);
  // What the user approves must be the whole operation, never a truncation.
  if (rendered.length > MAX_ARGUMENT_CHARS) {
    return NextResponse.json({ error: `Arguments exceed ${MAX_ARGUMENT_CHARS} characters.`, code: 'arguments_too_large' }, { status: 413 });
  }

  // An app MCP inside a Codex session process holds a lease reference that
  // stands for whichever turn is running on its thread now. With none running
  // it is denied, exactly as a finished turn's id always was.
  const approvalTurnId = isCodexAppApprovalReference(turnId) ? resolveCodexAppApprovalReference(turnId) : turnId;
  if (!approvalTurnId) return NextResponse.json({ decision: 'deny', requestId });
  const decision = await requestMandatoryApproval(approvalTurnId, {
    kind: 'tool',
    title: `${appId}: ${tool}`,
    command: rendered,
    reason: `The ${appId} app asks to make this change. Nothing runs unless you allow it.`,
    signature: `app:${appId}:${requestId}`,
    source: 'provider-mcp',
  }, { signal: req.signal });
  return NextResponse.json({ decision, requestId });
}

function isLocalRequest(req: Request): boolean {
  const host = new URL(req.url).hostname;
  return host === 'localhost' || host === '::1' || host === '[::1]' || host.startsWith('127.');
}
