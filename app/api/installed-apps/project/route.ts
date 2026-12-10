import { requireInstalledAppsHost } from '@/lib/installed-apps/native-auth';
import { installedAppBody, installedAppJson, installedAppRouteError } from '@/lib/installed-apps/route';
import { installedAppInspectionPayload } from '@/lib/installed-apps/inspection-payload';
import { resolveMiniAppProjectAssociation } from '@/lib/installed-apps/project-associations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try {
    const resolved = resolveMiniAppProjectAssociation(await installedAppBody(req) as never);
    return installedAppJson(resolved ? {
      project: {
        path: resolved.association.path,
        source: resolved.association.source,
        inspection: installedAppInspectionPayload(resolved.inspected),
      },
    } : { project: null });
  } catch (error) { return installedAppRouteError(error); }
}
