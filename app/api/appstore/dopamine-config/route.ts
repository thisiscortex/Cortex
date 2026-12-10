import { NextResponse } from 'next/server';
import {
  DOPAMINE_PUBLIC_ADDRESS_REQUIRED,
  getDopamineMonitorOpenUrl,
  getDopamineReadiness,
  getDopamineConfigView,
  openTradingViewDesktopInstaller,
  saveDopamineConfig,
  startDopamineService,
  startDopamineMonitor,
  startTradingViewDesktopDownload,
  stopDopamineService,
  stopDopamineMonitor,
} from '@/lib/dopamine-config';
import { requireActiveAppStoreSubscription } from '@/lib/appstore-subscription';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ config: getDopamineConfigView(), readiness: getDopamineReadiness() });
}

export async function PUT(req: Request) {
  try {
    const body = await req.json();
    return NextResponse.json({ config: saveDopamineConfig(body), readiness: getDopamineReadiness() });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not save configuration' }, { status: 400 });
  }
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  try {
    if (body?.action === 'start' || body?.action === 'open') {
      await requireActiveAppStoreSubscription();
    }
    if (body?.action === 'start') return NextResponse.json(startDopamineMonitor());
    if (body?.action === 'stop') return NextResponse.json({ monitor: stopDopamineMonitor() });
    if (body?.action === 'start-service') return NextResponse.json({ service: startDopamineService() });
    if (body?.action === 'stop-service') return NextResponse.json({ service: stopDopamineService() });
    if (body?.action === 'open') return NextResponse.json({ openUrl: getDopamineMonitorOpenUrl() });
    if (body?.action === 'download-tradingview') {
      return NextResponse.json({ download: startTradingViewDesktopDownload() });
    }
    if (body?.action === 'open-tradingview-installer') {
      return NextResponse.json({ installer: await openTradingViewDesktopInstaller() });
    }
    return NextResponse.json({
      error: 'action must be start, stop, start-service, stop-service, open, download-tradingview, or open-tradingview-installer',
    }, { status: 400 });
  } catch (error) {
    const coded = error as Error & { code?: string };
    return NextResponse.json(
      { error: coded.message || 'Dopamine action failed', ...(coded.code ? { code: coded.code } : {}) },
      {
        status: coded.code === 'subscription_required' ? 402
          : coded.code === 'subscription_unavailable' ? 503
            : coded.code === DOPAMINE_PUBLIC_ADDRESS_REQUIRED ? 409
              : 400,
      },
    );
  }
}
