import { NextResponse } from 'next/server';
import { handleDesktopHook } from '@/lib/external-session/desktop-permission-hook';
import { equalDesktopBearer } from '../../../../../electron/claude-desktop-bridge-policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MAX_BODY = 64 * 1024;

/**
 * Claude Code hook endpoint for Claude Desktop sessions. Callers are the local hook
 * script with the per-run token. Any problem answers 204 so Desktop's own card
 * stays authoritative.
 */
export async function POST(request: Request) {
  const url = new URL(request.url);
  const token = process.env.ELECTRON_CLAUDE_DESKTOP_HOOK_TOKEN;
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || request.headers.get('origin')
    || !/^[a-f0-9]{64}$/.test(token || '')
    || !equalDesktopBearer(request.headers.get('authorization')?.replace(/^Bearer /, '') || '', token!)) {
    return new NextResponse(null, { status: 403 });
  }
  let payload: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return new NextResponse(null, { status: 413 });
    payload = JSON.parse(text);
  } catch { return new NextResponse(null, { status: 400 }); }
  const outcome = await handleDesktopHook(payload, { signal: request.signal });
  return outcome.status === 200
    ? NextResponse.json(outcome.body, { headers: { 'Cache-Control': 'no-store' } })
    : new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}
