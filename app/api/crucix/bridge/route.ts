import { NextResponse } from 'next/server';
import {
  getCrucixBridgeStatus,
  injectCrucixSweep,
  setCrucixEventHandler,
  startCrucixBridge,
  stopCrucixBridge,
} from '@/lib/crucix-bridge';
import {
  dispatchCrucixEvents,
  getCrucixDispatcherStatus,
  setCrucixAppBaseUrl,
} from '@/lib/crucix-dispatcher';
import { loadCrucixSubscriptions } from '@/lib/crucix-subscriptions';
import { crucixInstalled } from '@/lib/crucix-installer';
import { crucixUrl } from '@/lib/crucix-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Control surface for the Crucix event bridge. The bridge lives in this server
// process (see lib/crucix-bridge.ts for why), so Electron starts it by calling
// this route on launch rather than owning it directly.

/**
 * Wiring the handler here keeps lib/crucix-bridge.ts unaware of dispatch, and is
 * also where the dispatcher learns this server's own origin — turns are posted
 * back into /api/session/..., and that address must be observed, never guessed.
 */
function ensureHandlerRegistered(req: Request) {
  setCrucixAppBaseUrl(new URL(req.url).origin);
  setCrucixEventHandler(dispatchCrucixEvents);
}

function snapshot() {
  return {
    bridge: getCrucixBridgeStatus(),
    dispatcher: getCrucixDispatcherStatus(),
    installed: crucixInstalled(),
    subscriptions: loadCrucixSubscriptions().length,
    enabledSubscriptions: loadCrucixSubscriptions().filter((s) => s.enabled).length,
  };
}

export async function GET() {
  return NextResponse.json(snapshot());
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const action = body?.action;

  try {
    if (action === 'start') {
      // Starting with no enabled subscription would hold a socket open and
      // sweep for nobody, so treat that as a no-op rather than silently
      // consuming a connection.
      const enabled = loadCrucixSubscriptions().filter((s) => s.enabled).length;
      if (enabled === 0) {
        return NextResponse.json({ ok: true, skipped: 'no enabled subscriptions', ...snapshot() });
      }
      ensureHandlerRegistered(req);
      await startCrucixBridge();
      return NextResponse.json({ ok: true, ...snapshot() });
    }

    if (action === 'stop') {
      stopCrucixBridge();
      return NextResponse.json({ ok: true, ...snapshot() });
    }

    if (action === 'test-fire') {
      // Traverses the identical normalize -> edge-trigger -> fence -> dispatch
      // path as a real sweep, so wiring can be validated without waiting 15
      // minutes for the next one.
      ensureHandlerRegistered(req);
      // Ensure the existing ticker is captured as a baseline before adding the
      // synthetic item, including upgrades from the old delta-only state.
      try {
        const current = await fetch(crucixUrl('/api/data'), {
          signal: AbortSignal.timeout(10_000),
          headers: { Accept: 'application/json' },
        });
        if (current.ok) await injectCrucixSweep(await current.json());
      } catch {}

      const now = new Date(Date.now() + 1_000).toISOString();
      await injectCrucixSweep({
        meta: { timestamp: now },
        newsFeed: [{
          headline: 'Cortex Live News test item',
          source: 'Cortex',
          type: 'test',
          timestamp: now,
          urgent: true,
          url: `https://cortex.local/crucix-test/${Date.now()}`,
        }],
        delta: {
          timestamp: now,
          previous: new Date(Date.now() - 900_000).toISOString(),
          signals: {
            escalated: [],
            deescalated: [],
            new: [{
              key: `cortex_test:${Date.now()}`,
              reason: 'Test signal fired from Cortex to validate the Crucix wiring.',
              severity: typeof body.severity === 'string' ? body.severity : 'critical',
            }],
            unchanged: [],
          },
          summary: { totalChanges: 1, criticalChanges: 1, direction: 'mixed', signalBreakdown: {} },
        },
      });
      return NextResponse.json({ ok: true, ...snapshot() });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : `Could not ${action} the Crucix bridge` },
      { status: 500 },
    );
  }
}
