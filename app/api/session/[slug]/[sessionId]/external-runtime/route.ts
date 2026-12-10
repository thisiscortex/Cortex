import { NextResponse } from 'next/server';
import { conditionalJsonResponse } from '@/lib/http/conditional-json';
import { hasActiveTurnForSession } from '@/lib/turn-control-registry';
import { openClaudeDesktopSession } from '@/lib/claude-desktop';
import { claudeDesktopRuntime } from '@/lib/external-session/claude-desktop-runtime';
import { DesktopControlError } from '@/lib/external-session/claude-desktop-host';
import type { DesktopAction } from '@/lib/external-session/types';
import { equalDesktopBearer } from '../../../../../../electron/claude-desktop-bridge-policy';
import { chatLockForTarget, readChatLockConversation } from '@/lib/chat-lock/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ slug: string; sessionId: string }> };
const ACTIONS = new Set(['connect', 'disconnect', 'open_desktop', 'stop', 'allow', 'deny', 'allow_always']);
function validateRequest(request: Request, mutation = false) {
  const url = new URL(request.url);
  if (url.searchParams.get('provider') !== 'claude') throw new DesktopControlError('unsupported_provider', 400);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new DesktopControlError('denied', 403);
  if (mutation && (request.headers.get('origin') && request.headers.get('origin') !== url.origin
    || request.headers.get('sec-fetch-site') && request.headers.get('sec-fetch-site') !== 'same-origin')) throw new DesktopControlError('denied', 403);
}
function errorResponse(error: unknown) {
  return NextResponse.json({ error: error instanceof DesktopControlError ? error.code : 'desktop_bridge_unavailable' },
    { status: error instanceof DesktopControlError ? error.status : 503, headers: { 'Cache-Control': 'no-store' } });
}
async function readBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new DesktopControlError('invalid_request', 400);
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 2048) { await reader.cancel(); throw new DesktopControlError('invalid_request', 400); }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { throw new DesktopControlError('invalid_request', 400); }
  finally { reader.releaseLock(); }
}
export async function GET(request: Request, context: Context) {
  try {
    validateRequest(request);
    const { slug, sessionId } = await context.params;
    if (chatLockForTarget({ provider: 'claude', slug, sessionId })) readChatLockConversation({ provider: 'claude', slug, sessionId });
    if (hasActiveTurnForSession('claude', sessionId)) return conditionalJsonResponse(request, { available: false, runtime: null });
    return conditionalJsonResponse(request, await claudeDesktopRuntime().read(slug, sessionId));
  } catch (error) { return errorResponse(error); }
}
export async function POST(request: Request, context: Context) {
  try {
    validateRequest(request, true);
    const { slug, sessionId } = await context.params;
    if (chatLockForTarget({ provider: 'claude', slug, sessionId })) readChatLockConversation({ provider: 'claude', slug, sessionId });
    if (hasActiveTurnForSession('claude', sessionId)) throw new DesktopControlError('cortex_turn_active');
    const value = await readBody(request);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DesktopControlError('invalid_request', 400);
    const body = value as Record<string, unknown>;
    if (Object.keys(body).some(key => !['action', 'controlId'].includes(key)) || typeof body.action !== 'string'
      || !ACTIONS.has(body.action) || body.controlId !== undefined && (typeof body.controlId !== 'string' || body.controlId.length > 100)) throw new DesktopControlError('invalid_request', 400);
    if (!['connect', 'disconnect'].includes(body.action)) {
      const token = process.env.ELECTRON_CLAUDE_DESKTOP_HOST_TOKEN;
      if (!/^[a-f0-9]{64}$/.test(token || '') || !equalDesktopBearer(request.headers.get('authorization')?.replace(/^Bearer /, '') || '', token)) {
        throw new DesktopControlError('denied', 403);
      }
    }
    const manager = claudeDesktopRuntime();
    let result;
    if (body.action === 'connect') result = await manager.connect(slug, sessionId);
    else if (body.action === 'disconnect') result = manager.disconnect(slug, sessionId);
    else if (body.action === 'open_desktop') {
      const identity = manager.session(slug, sessionId);
      if (!identity) throw new DesktopControlError('desktop_session_unavailable', 404);
      await openClaudeDesktopSession(identity.desktopSessionId); result = { opened: true };
    } else result = await manager.act(slug, sessionId, body.action as DesktopAction, typeof body.controlId === 'string' ? body.controlId : '');
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return errorResponse(error); }
}
