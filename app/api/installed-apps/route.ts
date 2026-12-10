import { requireInstalledAppsHost } from '@/lib/installed-apps/native-auth';
import { installedAppBody, installedAppJson, installedAppRouteError } from '@/lib/installed-apps/route';
import { installArtifactAsApp } from '@/lib/installed-apps/service';
import { listInstalledApps } from '@/lib/installed-apps/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try { return installedAppJson({ apps: listInstalledApps() }); } catch (error) { return installedAppRouteError(error); }
}

export async function POST(req: Request) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try {
    const body = await installedAppBody(req);
    return installedAppJson({ app: installArtifactAsApp(body as never) }, 201);
  } catch (error) { return installedAppRouteError(error); }
}
