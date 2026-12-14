import { DOPAMINE_HYPERLIQUID_PRODUCT_ID } from '@/lib/appstore';
import { installApp, uninstallApp } from '@/lib/appstore/engine';
import { getEngineBindings } from '@/lib/appstore/engine/bindings';
import { getOperation, startOperation } from '@/lib/appstore/engine/operations';
import { PackageSourceError, resolveInstallPackage } from '@/lib/appstore/package-source';
import { logInstallRejection } from '@/lib/install-log';
import { guard, json } from '../_shared';
import { unsupportedOnThisMacReason } from '@/lib/platform-support';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ACTIONS = new Set(['install', 'uninstall', 'update']);

/**
 * Start an install or an uninstall, and answer immediately.
 *
 * A first install is mostly an image build, so holding the request open for it
 * would be a timeout waiting to happen. The client polls `../status`, which is
 * the same shape the existing product routes already use.
 */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const action = await req.clone().json().then((body) => body?.action, () => undefined);
  let response: Response;
  try { response = await startInstallAction(req, id); } catch (error) {
    logInstallRejection(id, action, 500, { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
  if (!response.ok) logInstallRejection(id, action, response.status, await response.clone().json().catch(() => null));
  return response;
}

async function startInstallAction(req: Request, id: string): Promise<Response> {
  if (id === DOPAMINE_HYPERLIQUID_PRODUCT_ID) {
    return json({ error: 'Use the Dopamine Trading App Store lifecycle.', code: 'host_lifecycle_required' }, 403);
  }
  if (id === 'ai-trader') return json({ error: 'Use the native AI Trader lifecycle.', code: 'native_lifecycle_required' }, 403);
  let action = 'install';
  try {
    const body = await req.text();
    if (body.trim()) {
      const parsed = JSON.parse(body) as { action?: unknown };
      if (parsed.action !== undefined) action = String(parsed.action);
    }
  } catch {
    return json({ error: 'The request body is not valid JSON.', code: 'invalid_json' }, 400);
  }
  if (!ACTIONS.has(action)) {
    return json({ error: `Unknown action "${action}".`, code: 'unknown_action' }, 400);
  }
  const unsupported = unsupportedOnThisMacReason(id);
  if (action !== 'uninstall' && unsupported) return json({ error: unsupported, code: 'unsupported_platform' }, 422);
  const checked = await guard(id);
  if (checked.failed) return checked.response;

  // An UPDATE must re-resolve, and must do it forced.
  //
  // `guard` hands back what is on disk, which is right for install and
  // uninstall and exactly wrong here: reinstalling the installed package would
  // report success for changing nothing. Forced, because the release-track
  // freshness window would otherwise answer with the version being replaced.
  let target = checked.app;
  if (action === 'update') {
    try {
      target = await resolveInstallPackage(id, { force: true });
    } catch (error) {
      if (error instanceof PackageSourceError) {
        return json({ error: error.message, code: error.code }, 502);
      }
      throw error;
    }
    if (target.manifest.version === checked.app.manifest.version) {
      return json(
        { error: `${id} is already at ${target.manifest.version}.`, code: 'already_current', version: target.manifest.version },
        409,
      );
    }
  }

  const { manifest, packageDir, trust, archiveSha256, repository } = target;
  const bindings = getEngineBindings();

  // An update IS an install: the engine replaces `current/` wholesale and
  // leaves data/ and runtime/ alone, which is what updating means here.
  const engineAction = action === 'uninstall' ? 'uninstall' : 'install';
  const started = startOperation(id, engineAction, (report) => (
    engineAction === 'install'
      ? installApp({
        manifest,
        packageDir,
        bindings,
        provenance: { trust, archiveSha256, repository },
        onProgress: report,
      })
      : uninstallApp(manifest, bindings, report)
  ));

  if (!started.started) {
    return json(
      { error: 'Another operation for this app is already running.', code: 'operation_in_progress', operation: getOperation(id) },
      409,
    );
  }
  return json({ ok: true, id, action, operation: started.status }, 202);
}
