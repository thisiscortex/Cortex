import { normalizeAppLaunchStatus } from '@/lib/appstore/launch-status';
import type { LaunchWindowSurface } from '@/lib/appstore/manifest';
import { ensureManagedService } from '@/lib/appstore/runtime-manager';
import { readAppInstallState } from '@/lib/appstore/state';
import { guard, json } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Open for a launch window surface (API 1.7): the app has its own native
 * window, so Cortex opens none. POST asks the app's service to start or focus
 * the app; GET polls the same path until it reports `ready` or `failed`. The
 * store card renders each answer as progress and log lines.
 *
 * The service answers quickly and keeps the slow part (a cold start) behind
 * the poll, so no request here waits on it.
 */
const SERVICE_TIMEOUT_MS = 10_000;

async function forward(idParam: string, method: 'GET' | 'POST') {
  const checked = await guard(idParam);
  if (checked.failed) return checked.response;
  const manifest = checked.app.manifest;
  const surface = manifest.surfaces.window;
  if (!surface || !('launchPath' in surface)) {
    return json({ error: 'This app does not launch from the store card.', code: 'launch_unavailable' }, 404);
  }
  const launch = surface as LaunchWindowSurface;
  const service = manifest.run.managed?.services.find((entry) => entry.id === launch.service);
  const port = readAppInstallState(manifest.id).ports[launch.service];
  if (!service || !port) {
    return json({ error: 'The app launch backend is not installed. Update or repair the app.', code: 'launch_backend_missing' }, 409);
  }
  try {
    // Only POST may (re)start the service; a poll against a stopped service
    // reports that rather than silently starting it again.
    if (method === 'POST') await ensureManagedService(manifest, service);
    const response = await fetch(`http://127.0.0.1:${port}${launch.launchPath}`, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS),
    });
    const status = normalizeAppLaunchStatus(await response.json().catch(() => null));
    if (!status) {
      return json({ error: `${launch.title} returned an unreadable launch status.`, code: 'launch_status_invalid' }, 502);
    }
    return json(status, response.ok ? 200 : 502);
  } catch (error) {
    return json({
      error: error instanceof Error ? error.message : `${launch.title} could not start.`,
      code: (error as { code?: string }).code ?? 'launch_backend_unavailable',
    }, 503);
  }
}

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return forward((await params).id, 'POST');
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return forward((await params).id, 'GET');
}
