import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import {
  ChatLockError,
  chatLockKeyMaterial,
  chatLockRecoveryDescriptor,
  createChatLock,
  deleteEncryptedChatLock,
  listChatLockStatus,
  lockAllChatsNow,
  lockChatNow,
  removeChatLock,
  recoverChatLock,
  unlockChatLock,
} from '@/lib/chat-lock/service';
import type { ChatLockPrivateWrapper } from '@/lib/chat-lock/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MAX_BODY_BYTES = 64 * 1024;

function authorized(request: Request): boolean {
  const expected = process.env.ELECTRON_CHAT_LOCK_TOKEN || '';
  const supplied = request.headers.get('x-cortex-chat-lock-token') || '';
  if (!expected || expected.length !== supplied.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(supplied));
}

function errorResponse(error: unknown) {
  const row = error && typeof error === 'object' ? error as { status?: unknown; code?: unknown } : null;
  const status = error instanceof ChatLockError ? error.status : typeof row?.status === 'number' ? row.status : 500;
  const code = error instanceof ChatLockError ? error.code : typeof row?.code === 'string' ? row.code : 'chat_lock_failed';
  return NextResponse.json({ error: error instanceof Error ? error.message : 'Chat lock operation failed.', code }, { status });
}

function validLockId(value: unknown): value is string { return typeof value === 'string' && /^[a-f0-9]{32}$/.test(value); }

export async function GET(request: Request) {
  if (!authorized(request)) return new NextResponse(null, { status: 403 });
  const lockId = new URL(request.url).searchParams.get('lockId');
  try {
    return NextResponse.json(lockId && validLockId(lockId) ? chatLockKeyMaterial(lockId) : { locks: listChatLockStatus() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  if (!authorized(request)) return new NextResponse(null, { status: 403 });
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY_BYTES) return new NextResponse(null, { status: 413 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.action !== 'string') return NextResponse.json({ error: 'Invalid chat lock request.' }, { status: 400 });
  try {
    if (body.action === 'create') {
      const provider = normalizeEngineKind(typeof body.provider === 'string' ? body.provider : null);
      const scope = body.scope === 'project' ? 'project' : body.scope === 'session' ? 'session' : null;
      if (!provider || !scope || typeof body.slug !== 'string' || !body.slug || typeof body.publicKeyPem !== 'string'
        || !body.privateWrapper || typeof body.privateWrapper !== 'object') throw new ChatLockError('chat_lock_invalid', 400, 'Invalid chat lock target.');
      const lock = await createChatLock({
        scope, provider, slug: body.slug, ...(typeof body.sessionId === 'string' ? { sessionId: body.sessionId } : {}),
        publicKeyPem: body.publicKeyPem, privateWrapper: body.privateWrapper as ChatLockPrivateWrapper,
        touchIdEnabled: body.touchIdEnabled === true,
        autoLockMinutes: typeof body.autoLockMinutes === 'number' ? body.autoLockMinutes : 15,
      });
      return NextResponse.json({ lock }, { status: 201 });
    }
    if (body.action === 'unlock' && validLockId(body.lockId) && typeof body.dek === 'string') {
      const lock = await unlockChatLock(body.lockId, body.dek);
      return NextResponse.json({ lock, recovery: chatLockRecoveryDescriptor(body.lockId) });
    }
    if (body.action === 'recover' && validLockId(body.lockId)) return NextResponse.json({ lock: await recoverChatLock(body.lockId, body.recovery) });
    if (body.action === 'lock' && validLockId(body.lockId)) return NextResponse.json({ lock: await lockChatNow(body.lockId) });
    if (body.action === 'lock-all') return NextResponse.json({ locks: await lockAllChatsNow() });
    if (body.action === 'remove' && validLockId(body.lockId)) { removeChatLock(body.lockId); return NextResponse.json({ ok: true }); }
    if (body.action === 'delete' && validLockId(body.lockId) && body.confirm === 'delete-encrypted-chat') { deleteEncryptedChatLock(body.lockId); return NextResponse.json({ ok: true }); }
    throw new ChatLockError('chat_lock_invalid', 400, 'Unsupported chat lock action.');
  } catch (error) { return errorResponse(error); }
}
