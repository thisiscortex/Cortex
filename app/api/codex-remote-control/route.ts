import { NextResponse } from 'next/server';
import {
  cancelCodexRemoteControlPairing,
  getCodexRemoteControlStatus,
  readCodexRemoteControlPairing,
  revokeCodexRemoteControlClient,
  setCodexRemoteControlEnabled,
  startCodexRemoteControlPairing,
} from '@/lib/codex-remote-control/manager';
import type { CodexRemoteControlStatus } from '@/lib/codex-remote-control/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function snapshot(status?: CodexRemoteControlStatus) {
  return {
    status: status ?? await getCodexRemoteControlStatus(),
    pairing: await readCodexRemoteControlPairing(),
  };
}

function errorResponse(error: unknown, status = 502) {
  return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status });
}

export async function GET() {
  return NextResponse.json(await snapshot());
}

/**
 * Actions:
 *  - `enable` with `enabled: boolean` (persisted in the daemon's own settings);
 *  - `pair` starts a pairing offer; `cancel_pairing` forgets it;
 *  - `revoke` with `clientId` removes a paired device.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const action = typeof body?.action === 'string' ? body.action : '';

  if (action === 'enable') {
    if (typeof body?.enabled !== 'boolean') return NextResponse.json({ error: 'enabled must be a boolean' }, { status: 400 });
    return NextResponse.json(await snapshot(await setCodexRemoteControlEnabled(body.enabled)));
  }

  if (action === 'pair') {
    const status = await getCodexRemoteControlStatus();
    if (status.phase !== 'connected') {
      return NextResponse.json({ error: 'Remote Control is not connected yet.' }, { status: 409 });
    }
    try {
      await startCodexRemoteControlPairing();
    } catch (error) {
      return errorResponse(error);
    }
    return NextResponse.json(await snapshot(status));
  }

  if (action === 'cancel_pairing') {
    cancelCodexRemoteControlPairing();
    return NextResponse.json(await snapshot());
  }

  if (action === 'revoke') {
    const clientId = typeof body?.clientId === 'string' ? body.clientId.trim() : '';
    if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });
    const status = await getCodexRemoteControlStatus();
    if (!status.environmentId || !status.clients.some((client) => client.clientId === clientId)) {
      return NextResponse.json({ error: 'No such paired device' }, { status: 404 });
    }
    try {
      await revokeCodexRemoteControlClient(status.environmentId, clientId);
    } catch (error) {
      return errorResponse(error);
    }
    return NextResponse.json(await snapshot());
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
