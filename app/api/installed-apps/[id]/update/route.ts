import { requireInstalledAppsHost } from '@/lib/installed-apps/native-auth';
import { installedAppJson, installedAppRouteError } from '@/lib/installed-apps/route';
import { updateArtifactApp } from '@/lib/installed-apps/service';
import { inspectInstalledAppSource } from '@/lib/installed-apps/service';
import { readInstalledApp } from '@/lib/installed-apps/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try {
    const { id } = await context.params;
    return installedAppJson({ app: updateArtifactApp(id) });
  } catch (error) { return installedAppRouteError(error); }
}

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try {
    const { id } = await context.params;
    const app = readInstalledApp(id);
    if (!app) return installedAppJson({ error: 'That installed app was not found.', code: 'installed_app_not_found' }, 404);
    const inspected = inspectInstalledAppSource(app.source);
    return installedAppJson({ updateAvailable: inspected.snapshot.hash !== app.sourceHash, currentHash: app.snapshotHash, sourceHash: inspected.snapshot.hash });
  } catch (error) { return installedAppRouteError(error); }
}
