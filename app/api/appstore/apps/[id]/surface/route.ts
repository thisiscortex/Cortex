import { ensureManagedService } from '@/lib/appstore/runtime-manager';
import { readAppInstallState } from '@/lib/appstore/state';
import { isLoopbackHttp } from '@/lib/appstore/loopback-url';
import { guard, json } from '../_shared';
import { appOpenErrorMessage } from '@/lib/appstore/surface-open-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const checked = await guard(id);
  if (checked.failed) return checked.response;
  let surfaceName: unknown;
  try {
    surfaceName = (await req.json()).surface;
  } catch {
    return json({ error: 'The request body is not valid JSON.', code: 'invalid_json' }, 400);
  }
  if (surfaceName !== 'window' && surfaceName !== 'settings') {
    return json({ error: 'Unknown app surface.', code: 'unknown_surface' }, 400);
  }

  const manifest = checked.app.manifest;
  const surface = manifest.surfaces[surfaceName];
  if (!surface) return json({ error: 'This app does not provide that surface.', code: 'surface_unavailable' }, 404);
  if (surfaceName === 'window' && 'launchPath' in surface) {
    return json({ error: 'This app opens its own window; start it through /launch.', code: 'surface_launch_only' }, 409);
  }
  if (surfaceName === 'window' && surface && 'route' in surface) {
    return json({
      appId: id,
      title: surface.title,
      url: new URL(surface.route, req.url).toString(),
      permissions: manifest.permissions,
      version: manifest.version,
    });
  }

  const managed = surface as { title: string; service: string; entry?: string; openPath?: string };
  const service = manifest.run.managed?.services.find((entry) => entry.id === managed.service);
  const state = readAppInstallState(id);
  const port = state.ports[managed.service];
  if (!service || !port) {
    return json({ error: 'The app surface backend is not installed. Update or repair the app.', code: 'surface_backend_missing' }, 409);
  }
  try {
    await ensureManagedService(manifest, service);
    let url: string;
    let sessionUrl: string | undefined;
    if (surfaceName === 'settings') {
      url = `http://127.0.0.1:${port}/${managed.entry!.replace(/^\/+/, '')}`;
      // An app whose window signs in through its open path may require that
      // same session on its settings page.
      const main = manifest.surfaces.window as { service?: string; openPath?: string } | undefined;
      if (main?.openPath && main.service === managed.service) {
        sessionUrl = await fetch(`http://127.0.0.1:${port}${main.openPath}`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000) })
          .then((response) => (response.ok ? response.json() : null))
          .then((body: { openUrl?: unknown } | null) => (typeof body?.openUrl === 'string' && isLoopbackHttp(body.openUrl)
            && new URL(body.openUrl).origin === new URL(url).origin ? body.openUrl : undefined))
          .catch(() => undefined);
      }
    } else {
      const endpoint = `http://127.0.0.1:${port}${managed.openPath}`;
      const response = await fetch(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000) });
      const body = await response.json().catch(() => ({})) as { openUrl?: unknown; error?: unknown; code?: unknown };
      if (!response.ok || typeof body.openUrl !== 'string') {
        throw Object.assign(new Error(appOpenErrorMessage(body)), { code: 'surface_open_failed' });
      }
      if (!isLoopbackHttp(body.openUrl)) {
        return json({ error: 'The app returned a non-loopback URL.', code: 'unsafe_open_url' }, 502);
      }
      url = body.openUrl;
    }
    if (!isLoopbackHttp(url)) {
      return json({ error: 'The app surface is not a loopback HTTP URL.', code: 'unsafe_surface_url' }, 502);
    }
    return json({ appId: id, title: managed.title, url, sessionUrl, permissions: manifest.permissions, version: manifest.version });
  } catch (error) {
    return json({
      error: error instanceof Error ? error.message : 'The app surface could not start.',
      code: (error as { code?: string }).code ?? 'surface_backend_unavailable',
    }, 503);
  }
}
