import path from 'path';
import { isExpectedServiceOrigin, isLoopbackHttp } from '@/lib/appstore/loopback-url';
import { json, guard } from '@/lib/appstore/route-guard';
import { ensureManagedService } from '@/lib/appstore/runtime-manager';
import { readAppInstallState } from '@/lib/appstore/state';
import { filePreviewHandlerFor, filePreviewSurfaceOf } from '@/lib/file-preview/discovery';
import { FilePreviewPathError, resolveFilePreviewTarget } from '@/lib/file-preview/path';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Mint a URL for one document, or refuse.
 *
 * The renderer sends only `{ path }`. Core — not the click — decides which app
 * serves it, by looking the extension up in installed state at the moment of
 * the click. That keeps the mapping in exactly one module and means a transcript
 * rendered before an uninstall cannot open a window into an app that is gone.
 *
 * Namespaced `/api/file-preview/*` rather than under `apps/[id]/`, because the
 * feature is "Cortex opens a document" and the serving app is a detail core
 * resolves — the same argument as `/api/response-styles/settings`.
 *
 * Nothing here creates a window. Every failure below returns before the app is
 * contacted or the caller is given a URL, so a refused path leaves no window
 * behind and — for a forbidden path — is never forwarded to the app at all.
 */

/**
 * Ten seconds, not the 30 the surface route allows (and matching
 * `launch/route.ts`). This handler's job is to ANSWER with a URL, not to
 * render: the document streams into the window afterwards, on the app's own
 * origin. A handler that needs longer than this to name a URL is wedged.
 */
const OPEN_TIMEOUT_MS = 10_000;

export async function POST(req: Request) {
  let rawPath: unknown;
  try {
    rawPath = (await req.json()).path;
  } catch {
    return json({ error: 'The request body is not valid JSON.', code: 'invalid_json' }, 400);
  }
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return json({ error: 'A file preview needs a file path.', code: 'file_preview_path_required' }, 400);
  }

  const extension = path.extname(rawPath).toLowerCase();
  const handler = extension ? filePreviewHandlerFor(extension) : null;
  if (!handler) {
    return json({ error: 'No installed app can preview this file type.', code: 'file_preview_unavailable' }, 404);
  }

  const checked = await guard(handler.appId);
  if (checked.failed) return checked.response;

  const resolvedSurface = filePreviewSurfaceOf(handler.appId);
  if (!resolvedSurface) {
    return json({ error: 'No installed app can preview this file type.', code: 'file_preview_unavailable' }, 404);
  }
  const { manifest, surface } = resolvedSurface;

  let canonical: string;
  try {
    // Checked against THIS app's declared extensions, not the global map.
    canonical = resolveFilePreviewTarget(rawPath, surface.extensions);
  } catch (error) {
    if (error instanceof FilePreviewPathError) {
      const status = error.code === 'file_preview_not_found' ? 404 : 403;
      return json({ error: error.message, code: error.code }, status);
    }
    return json({ error: 'That file could not be opened.', code: 'file_preview_path_forbidden' }, 403);
  }

  const service = manifest.run.managed?.services.find((entry) => entry.id === surface.service);
  const port = readAppInstallState(handler.appId).ports[surface.service];
  if (!service || port === undefined) {
    return json(
      { error: 'The preview backend is not installed. Update or repair the app.', code: 'file_preview_backend_missing' },
      409,
    );
  }

  try {
    await ensureManagedService(manifest, service);
    let response: Response;
    try {
      response = await fetch(`http://127.0.0.1:${port}${surface.openPath}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // The CANONICAL path, never the caller's string.
        body: JSON.stringify({ path: canonical }),
        redirect: 'error',
        signal: AbortSignal.timeout(OPEN_TIMEOUT_MS),
      });
    } catch (error) {
      if ((error as Error)?.name === 'TimeoutError' || (error as Error)?.name === 'AbortError') {
        return json({ error: 'The preview app did not answer in time.', code: 'file_preview_timeout' }, 503);
      }
      throw error;
    }
    const body = await response.json().catch(() => ({})) as { openUrl?: unknown; error?: unknown };
    if (!response.ok || typeof body.openUrl !== 'string') {
      throw Object.assign(
        new Error(typeof body.error === 'string' ? body.error : 'The app did not return an open URL.'),
        { code: 'file_preview_open_failed' },
      );
    }
    if (!isLoopbackHttp(body.openUrl)) {
      return json({ error: 'The app returned a non-loopback URL.', code: 'unsafe_open_url' }, 502);
    }
    // The URL becomes a window's origin, and that window's navigation lock is
    // pinned to it — so it must be the port Cortex recorded for this service,
    // not merely some loopback port.
    if (!isExpectedServiceOrigin(body.openUrl, port)) {
      return json({ error: 'The app returned a URL outside its own service.', code: 'unsafe_preview_origin' }, 502);
    }
    return json({
      appId: handler.appId,
      title: surface.title,
      url: body.openUrl,
      path: canonical,
      permissions: manifest.permissions,
      version: manifest.version,
    });
  } catch (error) {
    return json({
      error: error instanceof Error ? error.message : 'The preview backend could not start.',
      code: (error as { code?: string }).code ?? 'file_preview_backend_unavailable',
    }, 503);
  }
}
