import { NextResponse } from 'next/server';
import { resolveCodexScopedLease } from '@/lib/codex-session-leases';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };

/**
 * Loopback-only bridge for Cortex MCP children inside a Codex session process
 * (lib/codex-session-leases.ts). A child sends its scoped lease plus the
 * calling thread and provider turn from the Codex `_meta`, and gets back the
 * running Cortex turn and only its own scope's per-turn credentials.
 */
export async function POST(req: Request) {
  if (!isLocalRequest(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers });
  const parsed = await req.json().catch(() => ({}));
  const body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  const resolved = resolveCodexScopedLease({
    lease: typeof body.lease === 'string' ? body.lease : '',
    threadId: typeof body.threadId === 'string' ? body.threadId : '',
    providerTurnId: typeof body.providerTurnId === 'string' ? body.providerTurnId : '',
  });
  if (!resolved) {
    return NextResponse.json({ code: 'codex_lease_inactive', error: 'This tool needs an active Cortex turn.' }, { status: 403, headers });
  }
  return NextResponse.json({ turnId: resolved.turnId, credentials: resolved.credentials }, { headers });
}

function isLocalRequest(req: Request): boolean {
  const host = new URL(req.url).hostname;
  return host === 'localhost' || host === '::1' || host === '[::1]' || host.startsWith('127.');
}
