import { builderInstalled } from '@/lib/builder/guard';
import { keepUninstalledMiniApp } from '@/lib/builder/mini-apps';
import { requireInstalledAppsHost } from '@/lib/installed-apps/native-auth';
import { revokeInstalledAppAgUiGateway } from '@/lib/installed-apps/ag-ui-gateway';
import { installedAppJson, installedAppRouteError } from '@/lib/installed-apps/route';
import { uninstallArtifactApp } from '@/lib/installed-apps/service';
import { readInstalledApp } from '@/lib/installed-apps/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  const { id } = await context.params;
  const app = readInstalledApp(id);
  return app ? installedAppJson({ app }) : installedAppJson({ error: 'That installed app was not found.', code: 'installed_app_not_found' }, 404);
}

export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try {
    const { id } = await context.params;
    const app = uninstallArtifactApp(id);
    revokeInstalledAppAgUiGateway(id);
    // The app is gone either way; failing to keep its project listed is not a failed uninstall.
    try { if (builderInstalled()) keepUninstalledMiniApp(app); }
    catch (error) { console.error(JSON.stringify({ event: 'builder.mini_app.keep_uninstalled_failed', id, error: error instanceof Error ? error.message : String(error) })); }
    return installedAppJson({ app });
  } catch (error) { return installedAppRouteError(error); }
}
