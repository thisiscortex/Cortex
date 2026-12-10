import path from 'path';
import { NextResponse } from 'next/server';
import { requestApproval } from '@/lib/approval-registry';
import { commandApprovalSignature } from '@/lib/approval-signature';
import { approveIosSimulatorBuildCapability } from '@/lib/ios-simulator/capability';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,512}$/;
const TURN_PATTERN = /^[A-Za-z0-9._:-]{1,512}$/;

function isLocalRequest(request: Request): boolean {
  const host = new URL(request.url).hostname;
  return host === 'localhost' || host === '::1' || host === '[::1]' || host.startsWith('127.');
}

export async function POST(request: Request) {
  if (!isLocalRequest(request)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const token = typeof body?.token === 'string' ? body.token : '';
  const turnId = typeof body?.turnId === 'string' ? body.turnId : '';
  const cwd = typeof body?.cwd === 'string' && path.isAbsolute(body.cwd) && body.cwd.length <= 4096 ? body.cwd : '';
  if (!TOKEN_PATTERN.test(token) || !TURN_PATTERN.test(turnId) || !cwd) {
    return NextResponse.json({ error: 'Invalid simulator build approval request.' }, { status: 400 });
  }
  const command = 'xcodebuild (Cortex iOS Simulator build, install and launch)';
  const decision = await requestApproval(turnId, {
    kind: 'command',
    title: 'Build and run the iOS app',
    command,
    cwd,
    reason: 'Cortex will build this session workspace, then install and launch its app only on the attached iOS Simulator.',
    signature: commandApprovalSignature(cwd, command),
    source: 'provider-command',
  }, { signal: request.signal });
  if (decision !== 'allow' && decision !== 'allow_always') {
    return NextResponse.json({ decision: 'deny' }, { status: 403 });
  }
  if (!await approveIosSimulatorBuildCapability(token, turnId, cwd)) {
    return NextResponse.json({ error: 'The simulator capability expired before approval completed.' }, { status: 409 });
  }
  return NextResponse.json({ decision });
}
