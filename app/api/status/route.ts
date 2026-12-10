import { NextResponse } from 'next/server';
import { loadSettings } from '@/lib/settings';
import { readAppInstallState } from '@/lib/appstore/state';
import { reconcileInstalledProductsWithEvidence } from '@/lib/appstore/legacy-install-evidence';
import { installedSessionAppMcpAvailable } from '@/lib/appstore/engine/mcp';
import { CAPFORGE_PRODUCT_ID } from '@/lib/appstore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The version each installed, registry-tracked app is running, read from its
 * on-disk install state (a plain file read — no network, no registry lookup).
 *
 * Bundled here so the App Store card can show "Installed 1.2.3" the instant
 * it renders. Without this, the card had to wait on its own per-app fetch to
 * `/api/appstore/apps/[id]/update` after the drawer opened — a visible delay
 * before the version chip appeared, even though the app was installed the
 * whole time. This route is already fetched once at app boot, well before
 * anyone opens the Store, so the answer is normally sitting in state already.
 */
function installedVersions(installedProducts: Record<string, boolean>): Record<string, string> {
  const versions: Record<string, string> = {};
  for (const [id, installed] of Object.entries(installedProducts)) {
    if (!installed) continue;
    try {
      const version = readAppInstallState(id).version;
      if (version) versions[id] = version;
    } catch {
      // An id that fails the safety check has nothing to report here; the
      // per-app update check still runs independently and skips it too.
    }
  }
  return versions;
}

export async function GET() {
  const stored = loadSettings();
  const installedProducts = reconcileInstalledProductsWithEvidence(stored.installedProducts);
  const settings = { ...stored, installedProducts };
  return NextResponse.json({
    settings,
    installedVersions: installedVersions(installedProducts),
    capforgeAvailable: installedSessionAppMcpAvailable(CAPFORGE_PRODUCT_ID),
  });
}
