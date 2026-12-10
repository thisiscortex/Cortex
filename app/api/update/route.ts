import { NextResponse } from 'next/server';
import buildVersion from '@/version.json';
import { checkForUpdate, getUpdateStatus, startUpdate } from '@/lib/app-updater';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET  → (`?status=1`: only the op status) installed-vs-latest version check plus the current update op status.
 * POST → start the self-update or an explicit local-voice repair. Both re-run
 * the installer asset published with the latest compatible public release. Only the
 * explicit repair provisions local STT/Pocket before Cortex relaunches.
 *
 * The installed tag comes from the bundled version.json, the same source the
 * About screen uses (empty in local dev → updateAvailable is never claimed).
 */
export async function GET(req: Request) {
  // `?status=1` is the cheap, network-free poll used by the background popup to
  // notice an update started from another window (the About page).
  if (new URL(req.url).searchParams.get('status') === '1') {
    return NextResponse.json({ status: getUpdateStatus() });
  }
  const check = await checkForUpdate(buildVersion.tag || '');
  return NextResponse.json({ ...check, status: getUpdateStatus() });
}

export async function POST(req: Request) {
  let action: unknown;
  try {
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Update body must be an object' }, { status: 400 });
    }
    action = (body as { action?: unknown }).action;
  } catch {
    // The normal update action has historically sent no request body.
  }
  if (action !== undefined && action !== 'repair-local-voice') {
    return NextResponse.json({ error: 'Unsupported update action' }, { status: 400 });
  }
  const result = await startUpdate({ repairLocalVoice: action === 'repair-local-voice' });
  if (!result.ok) {
    return NextResponse.json({ error: result.error || 'Update failed to start' }, { status: 500 });
  }
  return NextResponse.json(getUpdateStatus());
}
