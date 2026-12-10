import { NextResponse } from 'next/server';
import { requestApproval } from '@/lib/approval-registry';
import { approvalFromClaudeTool } from '@/lib/approval-from-claude-tool';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!isLocalRequest(req)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const turnId = typeof body.turnId === 'string' ? body.turnId : '';
  const toolName = typeof body.toolName === 'string' ? body.toolName : '';
  const toolInput = body.toolInput && typeof body.toolInput === 'object' ? body.toolInput : {};
  const cwd = typeof body.cwd === 'string' ? body.cwd : undefined;

  if (!turnId || !toolName) {
    return NextResponse.json({ error: 'Invalid approval request' }, { status: 400 });
  }

  const decision = await requestApproval(turnId, approvalFromClaudeTool(toolName, toolInput, cwd, new URL(req.url).origin), { signal: req.signal });
  return NextResponse.json({ decision });
}

function isLocalRequest(req: Request): boolean {
  const host = new URL(req.url).hostname;
  return host === 'localhost' || host === '::1' || host === '[::1]' || host.startsWith('127.');
}
