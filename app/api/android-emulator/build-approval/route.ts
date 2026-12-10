import path from 'path';
import { NextResponse } from 'next/server';
import { requestApproval } from '@/lib/approval-registry';
import { commandApprovalSignature } from '@/lib/approval-signature';
import { approveAndroidEmulatorBuildCapability } from '@/lib/android-emulator/capability';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const TOKEN = /^[A-Za-z0-9_-]{32,512}$/;
const TURN = /^[A-Za-z0-9._:-]{1,512}$/;

export async function POST(request: Request) {
  const host = new URL(request.url).hostname;
  if (!(host === 'localhost' || host === '::1' || host === '[::1]' || host.startsWith('127.'))) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const token = typeof body?.token === 'string' ? body.token : '';
  const turnId = typeof body?.turnId === 'string' ? body.turnId : '';
  const cwd = typeof body?.cwd === 'string' && path.isAbsolute(body.cwd) && body.cwd.length <= 4096 ? body.cwd : '';
  if (!TOKEN.test(token) || !TURN.test(turnId) || !cwd) return NextResponse.json({ error: 'Invalid Android build approval request.' }, { status: 400 });
  const command = 'GradleWrapperMain (Cortex Android Emulator build, install and launch)';
  const decision = await requestApproval(turnId, {
    kind: 'command', title: 'Build and run the Android app', command, cwd,
    reason: 'Cortex will build this session workspace, then install and launch its debug APK only on the attached Android emulator.',
    signature: commandApprovalSignature(cwd, command), source: 'provider-command',
  }, { signal: request.signal });
  if (!['allow', 'allow_always'].includes(decision)) return NextResponse.json({ decision: 'deny' }, { status: 403 });
  if (!await approveAndroidEmulatorBuildCapability(token, turnId, cwd)) return NextResponse.json({ error: 'The Android emulator capability expired before approval completed.' }, { status: 409 });
  return NextResponse.json({ decision });
}
