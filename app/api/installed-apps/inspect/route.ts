import { requireInstalledAppsHost } from '@/lib/installed-apps/native-auth';
import { installedAppBody, installedAppJson, installedAppRouteError } from '@/lib/installed-apps/route';
import { inspectInstalledAppSource } from '@/lib/installed-apps/service';
import { installedAppInspectionPayload } from '@/lib/installed-apps/inspection-payload';
import { rememberMiniAppProjectAssociation } from '@/lib/installed-apps/project-associations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try {
    const inspected = inspectInstalledAppSource(await installedAppBody(req) as never);
    rememberMiniAppProjectAssociation({
      projectRoot: inspected.sessionCwd,
      path: inspected.source.path,
      source: inspected.source,
    });
    return installedAppJson(installedAppInspectionPayload(inspected));
  } catch (error) { return installedAppRouteError(error); }
}
