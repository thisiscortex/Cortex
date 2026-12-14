import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { sweetWalletDashboardRendererToken } from '@/lib/sweet-wallet-dashboard/config';
import {
  clearStoredAlchemyKey,
  readStoredAlchemyKey,
  saveStoredAlchemyKey,
  storedAlchemyKeySource,
  storedAlchemyMissingNetworks,
} from '@/lib/sweet-wallet-dashboard/alchemy-key';
import { callAlchemyBridge, type AlchemyConnectionState } from '@/lib/sweet-wallet-dashboard/electron-bridge';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const RENDERER_COOKIE = 'cortex_sweet_dashboard_renderer';
const HEADERS = { 'cache-control': 'no-store' };

function authorized(request: NextRequest): boolean {
  const actual = request.cookies.get(RENDERER_COOKIE)?.value || '';
  const expected = sweetWalletDashboardRendererToken();
  if (!actual || actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

/** State only: whether a key exists and where it came from, never its value. */
function localState(): Pick<AlchemyConnectionState, 'connected' | 'source' | 'missingNetworks'> {
  const connected = !!readStoredAlchemyKey();
  const source = connected ? storedAlchemyKeySource() : null;
  const missingNetworks = connected ? storedAlchemyMissingNetworks() : [];
  return { connected, ...(source ? { source } : {}), ...(missingNetworks.length ? { missingNetworks } : {}) };
}

function forbidden() {
  return NextResponse.json({ ok: false, error: 'Forbidden.' }, { status: 403, headers: HEADERS });
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) return forbidden();
  // The desktop owns the sign-in window; without it only the stored state is known.
  const flow = await callAlchemyBridge('status').catch(() => null);
  return NextResponse.json({ ok: true, alchemy: { ...(flow ?? { phase: 'idle' }), ...localState() } }, { headers: HEADERS });
}

/** `{ action: 'start' | 'cancel' | 'recheck' }` runs the sign-in or re-probes the key's networks; `{ apiKey }` is the manual fallback. */
export async function POST(request: NextRequest) {
  if (!authorized(request)) return forbidden();
  try {
    const body = await request.json() as { action?: unknown; apiKey?: unknown };
    if (typeof body?.apiKey === 'string') {
      saveStoredAlchemyKey(body.apiKey, 'manual');
      await callAlchemyBridge('cancel').catch(() => undefined);
      // Probe which managed networks the pasted key covers (desktop only).
      await callAlchemyBridge('recheck').catch(() => undefined);
      return NextResponse.json({ ok: true, alchemy: { phase: 'ready', ...localState() } }, { headers: HEADERS });
    }
    if (body?.action === 'start' || body?.action === 'cancel' || body?.action === 'recheck') {
      const flow = await callAlchemyBridge(body.action);
      return NextResponse.json({ ok: true, alchemy: { ...flow, ...localState() } }, { headers: HEADERS });
    }
    return NextResponse.json({ ok: false, error: 'Unsupported request.' }, { status: 400, headers: HEADERS });
  } catch (error) {
    return NextResponse.json({
      ok: false,
      error: error instanceof Error ? error.message : 'Could not connect Alchemy.',
    }, { status: 400, headers: HEADERS });
  }
}

export async function DELETE(request: NextRequest) {
  if (!authorized(request)) return forbidden();
  clearStoredAlchemyKey();
  await callAlchemyBridge('disconnect').catch(() => undefined);
  return NextResponse.json({ ok: true, alchemy: { phase: 'idle', connected: false } }, { headers: HEADERS });
}
