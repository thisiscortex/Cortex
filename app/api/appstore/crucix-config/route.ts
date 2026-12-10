import { NextResponse } from 'next/server';
import { getCrucixConfigView, saveCrucixConfig } from '@/lib/crucix-config';
import {
  crucixHasData,
  crucixHealth,
  crucixLogTail,
  ensureCrucixRunning,
  getCrucixServiceStatus,
  startCrucixService,
  stopCrucixService,
  waitForCrucixData,
} from '@/lib/crucix-runtime';
import { requireActiveAppStoreSubscription } from '@/lib/appstore-subscription';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// `start` waits for the port to bind AND for the first sweep to land, because
// the dashboard renders a stale baked-in snapshot until real data exists.
export const maxDuration = 120;

async function snapshot() {
  const service = getCrucixServiceStatus();
  const health = service.supervisorRunning ? await crucixHealth() : null;
  return {
    config: getCrucixConfigView(),
    service,
    health,
    // False until /api/data actually serves a sweep. Until then the dashboard
    // would show upstream's April 2026 demo snapshot instead of live data.
    hasData: service.supervisorRunning ? await crucixHasData() : false,
    // Crucix serves its own dashboard at the root of its local port. Loopback
    // only — Cortex never exposes it beyond 127.0.0.1.
    openUrl: `${service.baseUrl}/`,
  };
}

export async function GET() {
  return NextResponse.json(await snapshot());
}

export async function PUT(req: Request) {
  try {
    const body = await req.json();
    const config = saveCrucixConfig({ values: body?.values, clear: body?.clear });
    // A saved key only takes effect on the next boot: upstream reads `.env` once
    // at import time. Tell the client rather than silently doing nothing.
    const service = getCrucixServiceStatus();
    return NextResponse.json({
      config,
      service,
      restartRequired: service.supervisorRunning,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not save configuration' },
      { status: 400 },
    );
  }
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const action = body?.action;

  try {
    if (action === 'start') {
      await requireActiveAppStoreSubscription();
      const ready = await ensureCrucixRunning();
      if (!ready) {
        return NextResponse.json(
          {
            error: 'Crucix did not start. Check its log for the reason.',
            log: crucixLogTail(),
            service: getCrucixServiceStatus(),
          },
          { status: 503 },
        );
      }
      // Hold until the first sweep lands so the caller does not open the
      // dashboard onto upstream's baked-in April 2026 snapshot. Returns after
      // the timeout regardless — the page self-corrects on the next SSE update,
      // and a slow sweep should not read as a failed start.
      await waitForCrucixData();
      return NextResponse.json({ ok: true, ...(await snapshot()) });
    }

    if (action === 'stop') {
      await stopCrucixService();
      return NextResponse.json({ ok: true, ...(await snapshot()) });
    }

    if (action === 'restart') {
      await stopCrucixService();
      startCrucixService();
      const ready = await ensureCrucixRunning();
      if (!ready) {
        return NextResponse.json(
          { error: 'Crucix did not come back up. Check its log for the reason.', log: crucixLogTail() },
          { status: 503 },
        );
      }
      await waitForCrucixData();
      return NextResponse.json({ ok: true, ...(await snapshot()) });
    }

    if (action === 'log') {
      return NextResponse.json({ ok: true, log: crucixLogTail(Number(body?.lines) || 40) });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (error) {
    const coded = error as Error & { code?: string };
    return NextResponse.json(
      { error: coded.message || `Could not ${action} Crucix`, ...(coded.code ? { code: coded.code } : {}) },
      { status: coded.code === 'subscription_required' ? 402 : coded.code === 'subscription_unavailable' ? 503 : 500 },
    );
  }
}
