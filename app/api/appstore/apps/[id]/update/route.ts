import { DOPAMINE_HYPERLIQUID_PRODUCT_ID } from '@/lib/appstore';
import { getDopamineInstallRecord, getDopamineOpStatus } from '@/lib/dopamine-installer';
import { checkCallbotUpdate } from '@/lib/callbot-updates';
import { appFolderSizeSnapshot } from '@/lib/appstore/app-size';
import { legacyInstallSizeSnapshot } from '@/lib/appstore/legacy-install-size';
import { AppStoreRegistryError, checkRegistryUpdate } from '@/lib/appstore/registry';
import { enginePackageFor } from '@/lib/appstore/package-source';
import { appPaths } from '@/lib/appstore/paths';
import { readAppInstallState } from '@/lib/appstore/state';
import { json } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Whether a newer version of an installed app exists.
 *
 * Split from `status` on purpose. Status answers from disk and is polled while
 * an operation runs; this one may reach the network, and must not be dragged
 * into that loop. Without `?check=1` it stays on disk too, which is what the
 * card renders on every paint.
 *
 * Deliberately NOT behind `guard`: resolving the package would reach the
 * registry for anything not already installed, which is the opposite of what a
 * cheap, poll-safe read should do. A product with no registry entry simply
 * reports no available version, rather than 404-ing a card that renders fine.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(req.url);
  const force = url.searchParams.get('check') === '1';
  const sizePoll = url.searchParams.get('sizePoll') === '1';
  const sizeMode = { mode: sizePoll ? 'poll' : 'background-refresh' } as const;
  try {
    if (id === 'callbot' && !enginePackageFor(id).handled) {
      try {
        const update = await checkCallbotUpdate(force);
        const size = update.installed ? await legacyInstallSizeSnapshot(id, sizeMode) : null;
        return json({ ...update, sizeBytes: size?.sizeBytes ?? null, sizeRefreshing: size?.refreshing ?? false });
      }
      catch (error) {
        return json({ error: error instanceof Error ? error.message : 'Could not check CallBot updates', code: 'callbot_update_unavailable' }, 503);
      }
    }
    if (id === DOPAMINE_HYPERLIQUID_PRODUCT_ID) {
      const receipt = getDopamineInstallRecord();
      const update = await checkRegistryUpdate(id, {
        force,
        installed: { version: receipt.version, settled: receipt.installed && getDopamineOpStatus().state !== 'running' },
      });
      const size = await legacyInstallSizeSnapshot(id, sizeMode);
      return json({ ...update, installed: receipt.installed, sizeBytes: size?.sizeBytes ?? null, sizeRefreshing: size?.refreshing ?? false });
    }
    const update = await checkRegistryUpdate(id, { force });
    // Retain a version during recovery, but treat only a settled receipt as
    // installed. That prevents a failed or interrupted operation from exposing
    // actions which need a runnable package.
    const installState = readAppInstallState(id);
    const installed = installState.status === 'installed';
    // A pre-manifest product has no receipt, but its own install folders still
    // have a size worth showing. `installed` stays receipt-only either way.
    const size = installed
      ? await appFolderSizeSnapshot(id, appPaths(id).root, installState.updatedAt, sizeMode)
      : await legacyInstallSizeSnapshot(id, sizeMode) ?? { sizeBytes: null, refreshing: false };
    const resolved = enginePackageFor(id);
    // `launch` (API 1.7) tells the card that Open starts a native app and
    // reports progress on the card, instead of opening a Cortex window.
    const window = resolved.handled && !('error' in resolved) ? resolved.app.manifest.surfaces.window : null;
    const surfaces = resolved.handled && !('error' in resolved)
      ? {
        window: window !== null,
        launch: window !== null && 'launchPath' in window,
        settings: resolved.app.manifest.surfaces.settings !== false,
      }
      : { window: false, launch: false, settings: false };
    // Development only: an app whose package comes from a local checkout
    // (CORTEX_APPSTORE_ENGINE=1 + CORTEX_APP_SOURCE_<ID>) is installable even
    // while its public listing is still `coming_soon`.
    const localSource = resolved.handled && !('error' in resolved) && resolved.app.trust === 'local-checkout';
    return json({ ...update, installed, sizeBytes: size.sizeBytes, sizeRefreshing: size.refreshing, surfaces, localSource });
  } catch (error) {
    if (error instanceof AppStoreRegistryError) {
      // A failed update check is never fatal: the app stays installed and
      // usable, so the card says "could not check" rather than breaking.
      return json(
        { error: error.message, code: error.code },
        error.code === 'invalid_app_id' ? 400 : error.unavailable ? 503 : 502,
      );
    }
    throw error;
  }
}
