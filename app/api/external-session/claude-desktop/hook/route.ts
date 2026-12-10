import { NextResponse } from 'next/server';
import { hookStatus, installHook, uninstallHook } from '../../../../../electron/claude-desktop-hook-installer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function guard(request: Request, mutation: boolean) {
  const url = new URL(request.url);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return false;
  // Settings toggles come from this app's own page; scripts and other sites are refused.
  return !mutation || request.headers.get('sec-fetch-site') === 'same-origin';
}
const view = () => ({ supported: process.platform !== 'win32', ...hookStatus() });
const headers = { 'Cache-Control': 'no-store' };

export async function GET(request: Request) {
  if (!guard(request, false)) return NextResponse.json({ error: 'denied' }, { status: 403, headers });
  return NextResponse.json(view(), { headers });
}

export async function POST(request: Request) {
  if (!guard(request, true)) return NextResponse.json({ error: 'denied' }, { status: 403, headers });
  if (process.platform === 'win32') return NextResponse.json({ error: 'unsupported' }, { status: 400, headers });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'invalid_request' }, { status: 400, headers }); }
  const enabled = (body as { enabled?: unknown } | null)?.enabled;
  if (typeof enabled !== 'boolean') return NextResponse.json({ error: 'invalid_request' }, { status: 400, headers });
  try {
    if (enabled) installHook(); else uninstallHook();
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'failed', ...view() }, { status: 500, headers });
  }
  return NextResponse.json(view(), { headers });
}
